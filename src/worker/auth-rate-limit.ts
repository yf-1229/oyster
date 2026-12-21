import { sql } from "drizzle-orm";
import type { AppDb } from "./db/client";

export type AuthRateLimitResult = {
  allowed: boolean;
  retryAfter: number;
  count: number;
};

/**
 * D1 の 1 statement で検査と加算を行う固定キーのレート制限。
 * 上限超過後は count を max + 1 で止め、lastRequest を伸ばさない。
 * したがって攻撃を続けても窓が延びず、窓の経過後は 1 から再開する。
 */
export async function consumeAuthRateLimit(
  db: AppDb,
  key: string,
  windowSeconds: number,
  max: number,
  now = Date.now(),
): Promise<AuthRateLimitResult> {
  if (!Number.isInteger(windowSeconds) || windowSeconds <= 0) throw new Error("invalid_rate_limit_window");
  if (!Number.isInteger(max) || max <= 0) throw new Error("invalid_rate_limit_max");
  const cutoff = now - windowSeconds * 1000;
  const rows = await db.all<{ count: number; lastRequest: number }>(sql`
    INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest")
    VALUES (${key}, ${key}, 1, ${now})
    ON CONFLICT("key") DO UPDATE SET
      "count" = CASE
        WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN 1
        WHEN "rateLimit"."count" <= ${max} THEN "rateLimit"."count" + 1
        ELSE "rateLimit"."count"
      END,
      "lastRequest" = CASE
        WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN ${now}
        WHEN "rateLimit"."count" < ${max} THEN ${now}
        ELSE "rateLimit"."lastRequest"
      END
    RETURNING "count", "lastRequest"
  `);
  const row = rows[0];
  if (!row) throw new Error("rate_limit_write_failed");
  return {
    allowed: row.count <= max,
    retryAfter: Math.max(0, Math.ceil((row.lastRequest + windowSeconds * 1000 - now) / 1000)),
    count: row.count,
  };
}
