import { and, eq, ne } from "drizzle-orm";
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
import { initialUserFields, joinInvitedOrg, resolveSignupFields } from "./registration";
import type { Bindings } from "./types";

const INVITE_COOKIE = "oclabo_invite";

/** サインアップ画面が付ける招待コードの cookie。壊れた値は無いものとして扱う。 */
function inviteCodeFrom(headers: Headers | undefined): string | null {
  const raw = headers?.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== INVITE_COOKIE) continue;
    try {
      return normalizeInviteCode(decodeURIComponent(part.slice(separator + 1))) || null;
    } catch {
      return null;
    }
  }
  return null;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

/** ログイン・メールアドレス変更用ワンタイムコード (OTP) を送る。RESEND_API_KEY が無いときは dev ログに出す。 */
async function sendOtpEmail(
  env: Bindings,
  to: string,
  code: string,
  type: "sign-in" | "email-verification" | "forget-password" | "change-email" = "sign-in",
  locale: Locale = "ja",
) {
  if (!env.RESEND_API_KEY) {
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

  try {
    const res = await fetch("https://api.resend.com/emails", {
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

    if (!res.ok) {
      console.error(JSON.stringify({
        event: "otp_email_failed",
        status: res.status,
        body: await res.text(),
      }));
    }
  } catch (error) {
    console.error(JSON.stringify({ event: "otp_email_error", message: String(error) }));
  }
  // 送信に失敗したことを握り潰さない。クライアントにはエラーが返り、
  // ログには otp_email_failed / otp_email_error が残る。
  throw new Error("otp_email_send_failed");
}

function build(env: Bindings) {
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase();
  const guestEmail = (env.GUEST_EMAIL ?? "guest@example.com").trim().toLowerCase();
  return betterAuth({
    appName: PRODUCT_NAME,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins: [
      env.BETTER_AUTH_URL,
      "https://oyster.branchead.com",
      "https://oclabo.branchead.workers.dev",
      // 旧ドメインの 301 を設定するまでの移行期間だけ許可する。設定後に削除。
      "https://oclabo.branchead.com",
    ].filter(Boolean),
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env.DB), { provider: "sqlite", schema }),
    // メール認証は OTP (ワンタイムコード) のみ。パスワードは廃止。
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        storeOTP: "hashed",
        // 誤照合 3 回で OTP を無効化する (better-auth 既定値を明示)。
        allowedAttempts: 3,
        // マイ設定からのメールアドレス変更。新しいアドレスに OTP を送り、
        // 認証してはじめて user.email を書き換える。
        changeEmail: { enabled: true },
        sendVerificationOTP: async ({ email, otp, type }) => {
          // 保存済みの言語設定を使う。未登録のメール (初回) は ja。
          const [row] = await getDb(env.DB)
            .select({ locale: schema.user.locale })
            .from(schema.user)
            .where(eq(schema.user.email, email))
            .limit(1);
          await sendOtpEmail(env, email, otp, type, row?.locale === "en" ? "en" : "ja");
        },
      }),
    ],
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              disableDefaultScope: true,
              scope: ["openid", "email"],
              mapProfileToUser: (profile) => ({ name: profile.email.split("@")[0] }),
            },
          }
        : undefined,
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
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
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/social": { window: 60, max: 10 },
        "/email-otp/send-verification-otp": { window: 300, max: 5 },
        // OTP 照合の総当たり。allowedAttempts=3 が主防御だが、IP 単位でも絞る。
        "/sign-in/email-otp": { window: 300, max: 10 },
        "/email-otp/request-email-change": { window: 300, max: 5 },
        "/email-otp/change-email": { window: 300, max: 10 },
      },
    },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "guest", input: false },
        status: { type: "string", required: false, defaultValue: "pending", input: false },
        aiEnabled: { type: "boolean", required: false, defaultValue: true, input: false },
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
          before: async (user, context) => {
            const db = getDb(env.DB);
            return {
              data: {
                ...user,
                // 名前はメールのローカル部 (OTP ログインでは name が空で来る場合がある)
                name: user.name || user.email.split("@")[0] || user.email,
                ...(await resolveSignupFields(
                  db,
                  user.email,
                  inviteCodeFrom(context?.headers),
                  ownerEmail,
                  guestEmail,
                )),
              },
            };
          },
          after: async (created, context) => {
            // オーナー・共有ゲストの特例は従来どおり (招待コードで自動参加させない)。
            if (initialUserFields(created.email, ownerEmail, guestEmail).status === "active") return;
            const code = inviteCodeFrom(context?.headers);
            if (!code) return;

            const db = getDb(env.DB);
            try {
              const joined = await joinInvitedOrg(db, created.id, code);
              if (!joined) {
                // 検証から作成までの間にコードが失効した。承認待ちへ戻す。
                await db
                  .update(schema.user)
                  .set({ status: "pending", updatedAt: new Date() })
                  .where(eq(schema.user.id, created.id));
                return;
              }
              await recordAudit(
                db,
                created.id,
                "create",
                "organizationMember",
                `${joined.org.id}:${created.id}`,
                null,
                joined.membership,
              );
              await recordUserApprovedSafe(db, created.id, joined.org.id);
              await broadcast(env, { entity: "permission", id: joined.org.id, action: "update" });
            } catch (error) {
              // 参加行を作れなかったアカウントを active のまま放置しない。
              console.error(
                JSON.stringify({
                  event: "invite_join_failed",
                  userId: created.id,
                  message: String(error),
                }),
              );
              await db
                .update(schema.user)
                .set({ status: "pending", updatedAt: new Date() })
                .where(eq(schema.user.id, created.id));
            }
          },
        },
      },
      account: {
        create: {
          after: async (created) => {
            // Google 連携は 1 ユーザー 1 アカウント。新しい Google アカウントを
            // リンクしたときは古い行を削除して差し替え、旧アカウントでの
            // ログイン出来ないようにする。
            if (created.providerId !== "google") return;
            await getDb(env.DB)
              .delete(schema.account)
              .where(
                and(
                  eq(schema.account.userId, created.userId),
                  eq(schema.account.providerId, "google"),
                  ne(schema.account.id, created.id),
                ),
              );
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

/**
 * Password-less guest sign-in. Provisions (once) a `guest@example.com` account
 * with role `guest`, then signs in through the email-otp plugin with a
 * server-side OTP so the client gets a normal session cookie.
 */
export async function signInGuest(env: Bindings): Promise<Response> {
  const auth = getAuth(env);
  const email = (env.GUEST_EMAIL ?? "guest@example.com").trim().toLowerCase();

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

  const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  return auth.api.signInEmailOTP({ body: { email, otp }, asResponse: true });
}
