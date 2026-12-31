import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins/email-otp";
import { PRODUCT_NAME } from "../shared/brand";
import { translate, type Locale } from "../shared/i18n";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import * as schema from "./db/schema";
import { recordUserApprovedSafe } from "./funnel";
import { normalizeInviteCode } from "./orgs";
import { broadcast } from "./realtime";
import { initialUserFields, joinInvitedGroup } from "./registration";
import type { Bindings } from "./types";

// `__Host-` 接頭辞は Secure・Path=/・Domain 無しを強制するため、兄弟サブドメインが
// `Domain=example.com` で仕込んだ cookie とは別物になり、上書きされない。
// http の開発環境だけは接頭辞を使えないので旧名にフォールバックする。
const INVITE_COOKIE = "__Host-oclabo_group_invite";
const DEV_INVITE_COOKIE = "oclabo_group_invite";

// better-auth は送信コールバックの例外をログに留めるため、HTTP 経路へだけ伝搬する。
// Request オブジェクトをキーにすることで、同時リクエスト同士の失敗を混ぜない。
const otpSendFailures = new WeakMap<Request, unknown>();

function cookieValue(headers: Headers | undefined, name: string): string | null {
  const raw = headers?.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1));
    } catch {
      return "";
    }
  }
  return null;
}

/** 新規登録画面が付けるグループ招待コードの cookie。壊れた値は無いものとして扱う。 */
function inviteCodeFrom(headers: Headers | undefined, secure: boolean): string | null {
  const value = cookieValue(headers, INVITE_COOKIE) ?? (secure ? null : cookieValue(headers, DEV_INVITE_COOKIE));
  return value ? normalizeInviteCode(value) || null : null;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

function isLoopbackDevelopment(url: string | undefined): boolean {
  try {
    const parsed = new URL(url ?? "");
    return parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

/** ログイン・メールアドレス変更用ワンタイムコード (OTP) を送る。OTP の dev ログは loopback の http だけに限定する。 */
async function sendOtpEmail(
  env: Bindings,
  to: string,
  code: string,
  type: "sign-in" | "email-verification" | "forget-password" | "change-email" = "sign-in",
  locale: Locale = "ja",
) {
  if (!env.RESEND_API_KEY) {
    if (!isLoopbackDevelopment(env.BETTER_AUTH_URL)) throw new Error("otp_email_not_configured");
    console.log(JSON.stringify({ event: "verification_otp_dev", to, code, type }));
    return;
  }
  if (!env.EMAIL_FROM) {
    // 未設定時は Resend の既定ドメインになる。本人のメールアドレスにしか届かず、
    // 本番運用ではまず失敗するため、誤設定をログで目立たせる。
    console.error(JSON.stringify({ event: "otp_email_from_missing" }));
  }

  const isChangeEmail = type === "change-email";
  const lead = translate(locale, isChangeEmail ? "email.otp.changeLead" : "email.otp.loginLead");
  const body = [
    `<p>${lead}</p>`,
    `<p style="font-size: 28px; font-weight: 700; letter-spacing: 0.2em;">${escapeHtml(code)}</p>`,
    `<p>${translate(locale, "email.otp.disregard")}</p>`,
  ];

  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM ?? `${PRODUCT_NAME} <onboarding@resend.dev>`,
        to,
        subject: translate(locale, isChangeEmail ? "email.otp.changeSubject" : "email.otp.loginSubject", {
          product: PRODUCT_NAME,
        }),
        html: body.join(""),
      }),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "otp_email_error", message: String(error) }));
    throw new Error("otp_email_send_failed", { cause: error });
  }

  if (!res.ok) {
    console.error(JSON.stringify({
      event: "otp_email_failed",
      status: res.status,
      body: await res.text(),
    }));
    throw new Error("otp_email_send_failed");
  }
}

function build(env: Bindings) {
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase();
  return betterAuth({
    appName: PRODUCT_NAME,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins: [
      env.BETTER_AUTH_URL,
      "https://oyster.branchead.com",
      "https://oclabo.branchead.workers.dev",
    ].filter(Boolean),
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env.DB), { provider: "sqlite", schema }),
    // 認証はメール OTP (ワンタイムコード) のみ。パスワードもソーシャルログインも廃止。
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        // 6 桁の OTP を無塩 SHA-256 で保存すると D1 読み取りからオフライン復元できる。
        // BETTER_AUTH_SECRET で暗号化し、保存域だけを読んでも OTP を復元できないようにする。
        storeOTP: "encrypted",
        // 誤照合 3 回で OTP を無効化する (better-auth 既定値を明示)。
        allowedAttempts: 3,
        // マイ設定からのメールアドレス変更。現在と新しい両方のアドレスを確認し、
        // 盗まれたセッションだけでは恒久的な乗っ取りへ昇格できないようにする。
        changeEmail: { enabled: true, verifyCurrentEmail: true },
        sendVerificationOTP: async ({ email, otp, type }, ctx) => {
          try {
            // 保存済みの言語設定を使う。未登録のメール (初回) は ja。
            const [row] = await getDb(env.DB)
              .select({ locale: schema.user.locale })
              .from(schema.user)
              .where(eq(schema.user.email, email))
              .limit(1);
            await sendOtpEmail(env, email, otp, type, row?.locale === "en" ? "en" : "ja");
          } catch (error) {
            if (ctx?.request) otpSendFailures.set(ctx.request, error);
            throw error;
          }
        },
      }),
    ],
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      // セッションクッキーの属性をコードに明示する。Secure は baseURL が https のときだけ
      // 付ける (http のローカル開発では Secure cookie をブラウザが拒否してログインできないため)。
      // useSecureCookies は better-auth の既定値 (baseURL が https なら true) と同じ値を明示している。
      useSecureCookies: env.BETTER_AUTH_URL?.startsWith("https://") ?? false,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: env.BETTER_AUTH_URL?.startsWith("https://") ?? false,
        path: "/",
      },
      ipAddress: {
        // Cloudflare Workers では `cf-connecting-ip` がクライアント IP。
        // 既定の `x-forwarded-for` だけだと本番で IP を解決できず、レート制限が
        // 「全ユーザー共通の単一バケット」になり、OTP 送信 5 回/5 分を全員で
        // 奪い合ってしまう (実質ログイン不能)。IP ごとのバケットに分ける。
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },
    rateLimit: {
      enabled: true,
      // Workers の isolate 内 Map では分散攻撃時に上限を共有できない。
      // migrations/0043_auth_rate_limits.sql の D1 表を全 isolate で共有する。
      storage: "database",
      window: 60,
      max: 120,
      customRules: {
        "/email-otp/send-verification-otp": { window: 300, max: 5 },
        // OTP 照合の総当たり。allowedAttempts=3 が主防御だが、IP 単位でも絞る。
        "/sign-in/email-otp": { window: 300, max: 10 },
        "/email-otp/verify-email": { window: 300, max: 10 },
        "/email-otp/request-email-change": { window: 300, max: 5 },
        "/email-otp/change-email": { window: 300, max: 10 },
      },
    },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "guest", input: false },
        status: { type: "string", required: false, defaultValue: "pending", input: false },
        aiEnabled: { type: "boolean", required: false, defaultValue: true, input: false },
        aiFeaturesEnabled: { type: "boolean", required: false, defaultValue: false, input: false },
        digestFrequency: {
          type: "string",
          required: false,
          defaultValue: "off",
          input: false,
        },
        digestHour: { type: "number", required: false, defaultValue: 9, input: false },
        digestWeekday: { type: "number", required: false, defaultValue: 1, input: false },
        locale: { type: "string", required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            return {
              data: {
                ...user,
                // 名前はメールのローカル部 (OTP ログインでは name が空で来る場合がある)
                name: user.name || user.email.split("@")[0] || user.email,
                ...initialUserFields(user.email, ownerEmail),
              },
            };
          },
          after: async (created, context) => {
            // 招待コードは新規登録画面 (/signup) だけが cookie に載せる。
            // コードが無ければグループ未所属のまま /home から始める。
            const code = inviteCodeFrom(
              context?.headers,
              env.BETTER_AUTH_URL?.startsWith("https://") ?? false,
            );
            if (!code) return;

            const db = getDb(env.DB);
            const joined = await joinInvitedGroup(db, created.id, code).catch((error) => {
              console.error(
                JSON.stringify({
                  event: "invite_join_failed",
                  userId: created.id,
                  message: String(error),
                }),
              );
              return null;
            });
            // 検証から作成までの間にコードが失効した場合は未所属のままにする。
            if (!joined) return;
            await recordAudit(
              db,
              created.id,
              "create",
              "groupMember",
              `${joined.group.id}:${created.id}`,
              null,
              joined.membership,
            );
            await broadcast(env, { entity: "permission", id: joined.group.id, action: "update", groupId: joined.group.id });
          },
        },
      },
    },
  });
}

type Auth = ReturnType<typeof build>;

// env はアイソレートごとに固定なので、D1 バインディングをキーに使い回す。
const cache = new WeakMap<D1Database, Auth>();

export function getAuth(env: Bindings): Auth {
  const cached = cache.get(env.DB);
  if (cached) return cached;
  const auth = build(env);
  cache.set(env.DB, auth);
  return auth;
}

/** better-auth の HTTP 応答へ、メールで握り潰された送信失敗だけを 502 として返す。 */
export async function handleAuthRequest(env: Bindings, request: Request): Promise<Response> {
  const response = await getAuth(env).handler(request);
  const failed = otpSendFailures.has(request);
  otpSendFailures.delete(request);
  if (failed && response.status < 400) {
    return new Response(JSON.stringify({ error: "otp_email_send_failed" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }
  return response;
}

/**
 * Password-less guest sign-in. Provisions (once) a `guest@example.com` account
 * with role `guest`, then signs in through the email-otp plugin with a
 * server-side OTP so the client gets a normal session cookie.
 */
export async function signInGuest(env: Bindings): Promise<Response> {
  const auth = getAuth(env);
  const email = (env.GUEST_EMAIL ?? "guest@example.com").trim().toLowerCase();
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase();
  // 同一アドレスなら匿名 guest 経路が owner セッションを発行してしまう。設定ミスは fail closed。
  if (ownerEmail && email === ownerEmail) throw new Error("guest_owner_email_conflict");

  const ctx = await auth.$context;
  let found = await ctx.internalAdapter.findUserByEmail(email);
  if (!found) {
    await ctx.internalAdapter.createUser(
      {
        email,
        name: "guest",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      { method: "anonymous" },
    );
    found = await ctx.internalAdapter.findUserByEmail(email);
  }
  if (!found) throw new Error("guest_user_create_failed");
  const guestUser = found.user as unknown as { emailVerified: boolean; status: string };
  if (!guestUser.emailVerified || guestUser.status !== "active") {
    throw new Error("guest_user_unavailable");
  }

  const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  return auth.api.signInEmailOTP({ body: { email, otp }, asResponse: true });
}
