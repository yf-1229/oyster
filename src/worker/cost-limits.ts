import { sql } from "drizzle-orm";
import { getDb, type AppDb } from "./db/client";
import type { Bindings } from "./types";

/**
 * 濫用・外部コストの上限。すべて環境変数 (wrangler.jsonc の vars、ローカルは .dev.vars) で
 * 変えられ、D1 の rateLimit テーブル (固定窓・1 statement で検査+加算) に記録する。
 * 新規テーブルは作らない。
 *
 * 設定値の解釈は fail-closed: 未設定・非数値・負数・小数などの不正値は既定値に落とす
 * (上限が無効化されない)。0 は「全て止める」キルスイッチとして有効。極端に大きい
 * 値は COST_LIMIT_CLAMP_MAX でクランプする。
 */

export const DAY_SECONDS = 24 * 60 * 60;

/** 極端に大きい設定値をこの値でクランプする。 */
export const COST_LIMIT_CLAMP_MAX = 1_000_000_000;

export const COST_LIMIT_DEFAULTS = {
  aiRequestsPerUserPerDay: 100,
  aiRequestsGlobalPerDay: 1000,
  otpEmailsGlobalPerDay: 300,
  uploadBytesPerUserPerDay: 262_144_000, // 250MB
  groupsPerUser: 20,
  digestTestEmailsPerUserPerDay: 5,
} as const;

// typeof COST_LIMIT_DEFAULTS はリテラル型になるため、各キー number の mapped type にする。
export type CostLimits = { [K in keyof typeof COST_LIMIT_DEFAULTS]: number };

type CostLimitEnv = Partial<
  Pick<
    Bindings,
    | "COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY"
    | "COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY"
    | "COST_LIMIT_OTP_EMAILS_GLOBAL_PER_DAY"
    | "COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY"
    | "COST_LIMIT_GROUPS_PER_USER"
    | "COST_LIMIT_DIGEST_TEST_EMAILS_PER_USER_PER_DAY"
  >
>;

/**
 * 環境変数の値を上限の整数に変換する。未設定・空・非数値・負数・非整数は fallback
 * (fail-closed)。0 はそのまま返す (キルスイッチ)。巨大値はクランプする。
 */
export function parseCostLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed === "") return fallback;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, COST_LIMIT_CLAMP_MAX);
}

/** env から 6 つのコスト上限を解決する。不正値は既定値に落ちる。 */
export function resolveCostLimits(env: CostLimitEnv): CostLimits {
  return {
    aiRequestsPerUserPerDay: parseCostLimit(
      env.COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY,
      COST_LIMIT_DEFAULTS.aiRequestsPerUserPerDay,
    ),
    aiRequestsGlobalPerDay: parseCostLimit(
      env.COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY,
      COST_LIMIT_DEFAULTS.aiRequestsGlobalPerDay,
    ),
    otpEmailsGlobalPerDay: parseCostLimit(
      env.COST_LIMIT_OTP_EMAILS_GLOBAL_PER_DAY,
      COST_LIMIT_DEFAULTS.otpEmailsGlobalPerDay,
    ),
    uploadBytesPerUserPerDay: parseCostLimit(
      env.COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY,
      COST_LIMIT_DEFAULTS.uploadBytesPerUserPerDay,
    ),
    groupsPerUser: parseCostLimit(
      env.COST_LIMIT_GROUPS_PER_USER,
      COST_LIMIT_DEFAULTS.groupsPerUser,
    ),
    digestTestEmailsPerUserPerDay: parseCostLimit(
      env.COST_LIMIT_DIGEST_TEST_EMAILS_PER_USER_PER_DAY,
      COST_LIMIT_DEFAULTS.digestTestEmailsPerUserPerDay,
    ),
  };
}

export type RateLimitResult = {
  allowed: boolean;
  retryAfter: number;
  count: number;
};

/**
 * 重み付きの固定窓レート制限。consumeAuthRateLimit の count 加算を amount に一般化したもので、
 * 同じ rateLimit テーブル・同じ窓セマンティクスを使う。
 *
 * - 窓が経過していれば count を amount にリセットし lastRequest を現在にする。
 * - 超過後 (count + amount > max) は count を増やすが lastRequest を伸ばさない
 *   (攻撃を続けても窓が延びない)。
 * - max=0 は常に不許可。ただし拒否時は lastRequest を伸ばさないため、窓の記録が
 *   後続のリクエストを妨げることはない。
 * - amount<=0 や max<0 はエラー。
 */
export async function consumeWeightedRateLimit(
  db: AppDb,
  key: string,
  windowSeconds: number,
  max: number,
  amount: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  if (!Number.isInteger(windowSeconds) || windowSeconds <= 0) throw new Error("invalid_rate_limit_window");
  if (!Number.isInteger(max) || max < 0) throw new Error("invalid_rate_limit_max");
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("invalid_rate_limit_amount");
  const cutoff = now - windowSeconds * 1000;
  const rows = await db.all<{ count: number; lastRequest: number }>(sql`
    INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest")
    VALUES (${key}, ${key}, ${amount}, ${now})
    ON CONFLICT("key") DO UPDATE SET
      "count" = CASE
        WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN ${amount}
        WHEN "rateLimit"."count" <= ${max} THEN "rateLimit"."count" + ${amount}
        ELSE "rateLimit"."count"
      END,
      "lastRequest" = CASE
        WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN ${now}
        WHEN "rateLimit"."count" + ${amount} <= ${max} THEN ${now}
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

type CostEnv = Pick<Bindings, "DB"> & CostLimitEnv;

/**
 * AI リクエストの消費。ユーザー単位と全体の両方を消費し、どちらか超過なら allowed=false。
 * キーにはユーザー ID のみを使う (メールアドレス等の個人情報は入れない)。
 */
export async function consumeAiRequest(
  env: CostEnv,
  userId: string,
  amount: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const limits = resolveCostLimits(env);
  const db = getDb(env.DB);
  const perUser = await consumeWeightedRateLimit(
    db,
    `cost:ai:user:${userId}`,
    DAY_SECONDS,
    limits.aiRequestsPerUserPerDay,
    amount,
    now,
  );
  const global = await consumeWeightedRateLimit(
    db,
    "cost:ai:global",
    DAY_SECONDS,
    limits.aiRequestsGlobalPerDay,
    amount,
    now,
  );
  return {
    allowed: perUser.allowed && global.allowed,
    retryAfter: Math.max(perUser.retryAfter, global.retryAfter),
    count: perUser.count,
  };
}

/** OTP メールの全体上限 (24時間窓)。宛先別制限とは別カウンタで、宛先はキーに含めない。 */
export async function consumeOtpEmailGlobal(
  env: CostEnv,
  now = Date.now(),
): Promise<RateLimitResult> {
  const limits = resolveCostLimits(env);
  return consumeWeightedRateLimit(
    getDb(env.DB),
    "cost:otp-email:global",
    DAY_SECONDS,
    limits.otpEmailsGlobalPerDay,
    1,
    now,
  );
}

/** アップロード容量のユーザー単位上限 (24時間窓)。バイト数を amount として消費する。 */
export async function consumeUploadBytes(
  env: CostEnv,
  userId: string,
  bytes: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const limits = resolveCostLimits(env);
  return consumeWeightedRateLimit(
    getDb(env.DB),
    `cost:upload:user:${userId}`,
    DAY_SECONDS,
    limits.uploadBytesPerUserPerDay,
    bytes,
    now,
  );
}

/** ダイジェストのテスト送信のユーザー単位上限 (24時間窓)。 */
export async function consumeDigestTestEmail(
  env: CostEnv,
  userId: string,
  now = Date.now(),
): Promise<RateLimitResult> {
  const limits = resolveCostLimits(env);
  return consumeWeightedRateLimit(
    getDb(env.DB),
    `cost:digest-test:user:${userId}`,
    DAY_SECONDS,
    limits.digestTestEmailsPerUserPerDay,
    1,
    now,
  );
}
