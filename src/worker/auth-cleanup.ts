import { lt } from "drizzle-orm";
import type { AppDb } from "./db/client";
import { rateLimit, session, verification } from "./db/schema";

/** 期限切れの認証行を定期的に削除し、接続メタデータを無期限に残さない。 */
export async function cleanupAuthRows(db: AppDb, now = Date.now()): Promise<void> {
  const expiredAt = new Date(now);
  // 現在の最長窓は 5 分。日次で十分な猶予を残してカウンタだけを落とす。
  const rateLimitCutoff = now - 24 * 60 * 60 * 1000;
  await db.batch([
    db.delete(session).where(lt(session.expiresAt, expiredAt)),
    db.delete(verification).where(lt(verification.expiresAt, expiredAt)),
    db.delete(rateLimit).where(lt(rateLimit.lastRequest, rateLimitCutoff)),
  ]);
}
