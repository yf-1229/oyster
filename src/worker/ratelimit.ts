import type { Context } from "hono";
import type { App } from "./types";

/**
 * アップロード系 POST のレート制限。ローカルでは cf-connecting-ip が無く
 * "unknown" にまとまるが、ゲスト認証の制限と同じ挙動なので許容する。
 */
export async function uploadRateLimited(c: Context<App>): Promise<boolean> {
  const key = `upload:${c.req.header("cf-connecting-ip") ?? "unknown"}`;
  const { success } = await c.env.UPLOAD_RATE_LIMIT.limit({ key });
  return !success;
}

/**
 * 招待コードでの参加要求のレート制限。ユーザー単位 (未ログインは IP) で
 * ゲスト認証と同じ GUEST_RATE_LIMIT の名前空間を別キーで使う。
 */
export async function joinRateLimited(c: Context<App>): Promise<boolean> {
  const me = c.get("user");
  const key = me ? `join:${me.id}` : `join:${c.req.header("cf-connecting-ip") ?? "unknown"}`;
  const { success } = await c.env.GUEST_RATE_LIMIT.limit({ key });
  return !success;
}
