import type { AppDb } from "./db/client";
import { consumeWeightedRateLimit, type RateLimitResult } from "./cost-limits";

export type AuthRateLimitResult = RateLimitResult;

/**
 * D1 の 1 statement で検査と加算を行う固定キーのレート制限 (重み 1)。
 * 上限超過後は count を max + 1 で止め、lastRequest を伸ばさない。
 * したがって攻撃を続けても窓が延びず、窓の経過後は 1 から再開する。
 * 実体は cost-limits.ts の重み付き版に amount=1 で委譲している。
 */
export async function consumeAuthRateLimit(
  db: AppDb,
  key: string,
  windowSeconds: number,
  max: number,
  now = Date.now(),
): Promise<AuthRateLimitResult> {
  if (!Number.isInteger(max) || max <= 0) throw new Error("invalid_rate_limit_max");
  return consumeWeightedRateLimit(db, key, windowSeconds, max, 1, now);
}
