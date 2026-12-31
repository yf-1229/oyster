import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { SessionUser } from "../shared/tasks";
import { getAuth } from "./auth";
import { getDb } from "./db/client";
import { user, userApiTokens } from "./db/schema";
import { memberOrgIds } from "./groups";
import { hashApiToken, isApiTokenFormat } from "./tokens";
import type { App } from "./types";

type RawUser = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "guest";
  status: "pending" | "active" | "suspended";
  emailVerified: boolean;
  aiEnabled?: boolean;
  aiFeaturesEnabled?: boolean;
  digestFrequency?: "off" | "daily" | "weekly";
  digestHour?: number;
  digestWeekday?: number;
  locale?: "ja" | "en" | null;
};

/**
 * セッションのユーザーをアプリ用に整える。組織という単位は UI / API に出さないため、
 * グループの参加状態だけを別途 (requireUser の手前で) 解決する。
 */
export async function buildSessionUser(
  env: App["Bindings"],
  raw: RawUser,
): Promise<SessionUser> {
  const guestEmail = (env.GUEST_EMAIL ?? "guest@example.com").trim().toLowerCase();
  return {
    id: raw.id,
    email: raw.email,
    name: raw.name,
    role: raw.role === "owner" ? "owner" : "guest",
    status: raw.status,
    emailVerified: raw.emailVerified,
    aiEnabled: raw.aiEnabled ?? true,
    aiFeaturesEnabled: raw.aiFeaturesEnabled ?? false,
    digestFrequency: raw.digestFrequency,
    digestHour: raw.digestHour,
    digestWeekday: raw.digestWeekday,
    locale: raw.locale ?? null,
    preview: raw.email.trim().toLowerCase() === guestEmail,
  };
}

/** セッションを読み、ユーザーとテナント境界 (orgIds) を context に載せる。 */
async function resolveCurrent(env: App["Bindings"], headers: Headers) {
  const session = await getAuth(env).api.getSession({ headers });
  if (!session) return null;
  const db = getDb(env.DB);
  const current = await buildSessionUser(env, session.user as unknown as RawUser);
  return { user: current, orgIds: await memberOrgIds(db, current) };
}

/** ログイン済みなら誰でも。未確認メールや承認待ちでも /me を返せる。 */
export const requireSession = createMiddleware<App>(async (c, next) => {
  const current = await resolveCurrent(c.env, c.req.raw.headers);
  if (!current) return c.json({ error: "unauthorized" }, 401);
  c.set("user", current.user);
  c.set("orgIds", current.orgIds);
  await next();
});

/** アカウントとして使える状態 (メール確認済み・停止されていない)。 */
export const requireAccount = createMiddleware<App>(async (c, next) => {
  const current = await resolveCurrent(c.env, c.req.raw.headers);
  if (!current) return c.json({ error: "unauthorized" }, 401);
  if (!current.user.emailVerified) return c.json({ error: "email_unverified" }, 403);
  if (current.user.status === "suspended") return c.json({ error: "suspended" }, 403);
  if (current.user.preview) return c.json({ error: "forbidden" }, 403);
  c.set("user", current.user);
  c.set("orgIds", current.orgIds);
  await next();
});

/**
 * 登録済みでアプリを使えるユーザー。グループ未所属でも /home の API は通す
 * (グループを作る / 招待コードで参加するため)。
 */
export const requireUser = createMiddleware<App>(async (c, next) => {
  const current = await resolveCurrent(c.env, c.req.raw.headers);
  if (!current) return c.json({ error: "unauthorized" }, 401);
  if (!current.user.emailVerified) return c.json({ error: "email_unverified" }, 403);
  if (current.user.status === "suspended") return c.json({ error: "suspended" }, 403);
  if (current.user.status !== "active") return c.json({ error: "pending" }, 403);
  if (current.user.preview) return c.json({ error: "forbidden" }, 403);
  c.set("user", current.user);
  c.set("orgIds", current.orgIds);
  await next();
});

export const requireOwner = createMiddleware<App>(async (c, next) => {
  if (c.get("user").role !== "owner") return c.json({ error: "forbidden" }, 403);
  await next();
});

/**
 * 外部 LLM 操作 API 用の Bearer トークン認証。セッションと異なりクッキーを
 * 使わないため CSRF の対象外で、requireUser と同一のアカウント状態チェックを課す。
 */
export const requireApiToken = createMiddleware<App>(async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // クエリのトークンは受け付けない。URL はアクセスログ・ブラウザ履歴・
  // Referer に残りうるため、認証は Authorization ヘッダーのみとする。
  // ヘッダーを設定できないクライアント (iCal 購読など) は、専用の
  // 読み取り専用・失効可能なフィードトークン (パス形式) を使うこと。
  if (!isApiTokenFormat(token)) return c.json({ error: "unauthorized" }, 401);

  const db = getDb(c.env.DB);
  const hash = await hashApiToken(token);
  const [row] = await db
    .select()
    .from(userApiTokens)
    .where(eq(userApiTokens.tokenHash, hash))
    .limit(1);
  if (!row) return c.json({ error: "unauthorized" }, 401);

  const [account] = await db.select().from(user).where(eq(user.id, row.userId)).limit(1);
  if (!account || !account.emailVerified) return c.json({ error: "forbidden" }, 403);
  if (account.status !== "active") return c.json({ error: "suspended" }, 403);

  const current = await buildSessionUser(c.env, account);
  if (current.preview) return c.json({ error: "forbidden" }, 403);

  // last_used_at の更新は頻発させない (1 分以内はスキップ)。
  const lastUsed = row.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - lastUsed > 60_000) {
    await db
      .update(userApiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(userApiTokens.id, row.id));
  }

  c.set("user", current);
  c.set("orgIds", await memberOrgIds(db, current));
  await next();
});
