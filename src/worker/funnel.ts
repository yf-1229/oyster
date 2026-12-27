import { and, eq, gte, isNotNull, isNull, lte, or } from "drizzle-orm";
import {
  emptyFunnelCounts,
  FUNNEL_STAGES,
  type FunnelStage,
  type FunnelWeek,
} from "../shared/funnel";
import type { AppDb } from "./db/client";
import { funnelEvents, user } from "./db/schema";

/** 匿名 id / ユーザー id を集計に使える期間。過ぎたら NULL にしてイベント件数だけ残す。 */
const IDENTIFIER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * かつて発行していたトラッキング目的の匿名 Cookie。廃止済みで新規発行はせず、
 * funnel エンドポイントでは既存のものを失効させるためだけに名前を使う。
 */
export const FUNNEL_ANON_COOKIE = "oclabo_anon";

type EventInput = {
  eventKey: FunnelStage;
  subjectId?: string | null;
  orgId?: string | null;
  referrer?: string | null;
  now?: Date;
};

/**
 * 1 イベントを記録する。subject_id がある行は (event_key, subject_id) の一意制約で
 * 1 回だけになる。site_visit では subject_id に日次ハッシュ (後述) を入れて
 * 同一 IP・同一日の重複を排除し、それ以外の段階ではユーザー id を入れる。
 */
export async function recordFunnelEvent(db: AppDb, input: EventInput): Promise<void> {
  const now = input.now ?? new Date();
  await db
    .insert(funnelEvents)
    .values({
      id: crypto.randomUUID(),
      eventKey: input.eventKey,
      createdAt: now,
      subjectId: input.subjectId ?? null,
      orgId: input.orgId ?? null,
      referrer: input.referrer?.slice(0, 500) ?? null,
      expiresAt: new Date(now.getTime() + IDENTIFIER_TTL_MS),
    })
    .onConflictDoNothing();
}

/**
 * 訪問者の IP を日次でハッシュした識別子。鍵は既存の BETTER_AUTH_SECRET をそのまま使い、
 * メッセージにドメイン分離 prefix と JST 日付を入れることで、日付が変わると別の値になる
 * (日をまたいで同一人物を追跡できない)。生 IP は保存されない。
 * 戻り値は HMAC-SHA-256 の hex (64 文字) で、funnel_events.subject_id に入れる。
 */
export async function dailySiteVisitSubjectId(
  secret: string,
  ip: string,
  now = new Date(),
): Promise<string> {
  const jstDay = new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
  const message = `funnel:site_visit:ip:v1|${jstDay}|${ip}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** テレメトリ失敗をサインアップ / タスク作成へ波及させない。 */
export async function recordFunnelEventSafe(db: AppDb, input: EventInput): Promise<void> {
  try {
    await recordFunnelEvent(db, input);
  } catch (error) {
    console.error(
      JSON.stringify({ event: "funnel_event_failed", key: input.eventKey, message: String(error) }),
    );
  }
}

/** 承認 (pending → active)。同一ユーザーの再呼び出しは一意制約で 1 件に畳まれる。 */
export function recordUserApprovedSafe(
  db: AppDb,
  userId: string,
  orgId: string | null,
  now?: Date,
): Promise<void> {
  return recordFunnelEventSafe(db, {
    eventKey: "user_approved",
    subjectId: userId,
    orgId,
    now,
  });
}

/** 初回のタスク / イベント作成。user.first_use_at で 1 ユーザー 1 回に固定する。 */
export async function recordFirstUseSafe(
  db: AppDb,
  userId: string,
  orgId: string | null,
): Promise<void> {
  try {
    const now = new Date();
    const [claimed] = await db
      .update(user)
      .set({ firstUseAt: now })
      .where(and(eq(user.id, userId), isNull(user.firstUseAt)))
      .returning({ id: user.id });
    if (!claimed) return;
    await recordFunnelEvent(db, {
      eventKey: "first_use",
      subjectId: userId,
      orgId,
      now,
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "funnel_first_use_failed", userId, message: String(error) }));
  }
}

/**
 * レスポンスを遅らせずに計測を走らせる。Workers では waitUntil、
 * テスト等で executionCtx が無いときはそのまま投げる。
 */
export function scheduleFunnel(
  c: { executionCtx?: unknown },
  promise: Promise<unknown>,
): void {
  const safe = promise.catch(() => undefined);
  let scheduled = false;
  try {
    const ctx = c.executionCtx as { waitUntil(promise: Promise<unknown>): void } | undefined;
    if (ctx) {
      ctx.waitUntil(safe);
      scheduled = true;
    }
  } catch {
    // executionCtx は Workers の外 (テスト等) では取れない
  }
  if (!scheduled) void safe;
}

/** 期限切れの識別子を落とす。イベント行自体は週次集計に必要なため残す。 */
export async function cleanupExpiredFunnelIdentifiers(db: AppDb, now = new Date()): Promise<void> {
  await db
    .update(funnelEvents)
    .set({ subjectId: null, referrer: null })
    .where(
      and(
        lte(funnelEvents.expiresAt, now),
        or(isNotNull(funnelEvents.subjectId), isNotNull(funnelEvents.referrer)),
      ),
    );
}

/** JST 月曜 00:00 のエポック ms。 */
export function weekStartMs(ms: number): number {
  const jst = new Date(ms + JST_OFFSET_MS);
  const daysSinceMonday = (jst.getUTCDay() + 6) % 7;
  const midnight = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate());
  return midnight - daysSinceMonday * DAY_MS - JST_OFFSET_MS;
}

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/** 直近 `weeks` 週 (JST 月曜始まり) の段階別件数と転換率。イベントの無い週も 0 で返す。 */
export async function weeklyFunnel(
  db: AppDb,
  now = Date.now(),
  weeks = 12,
): Promise<FunnelWeek[]> {
  const current = weekStartMs(now);
  const first = current - (weeks - 1) * WEEK_MS;
  const buckets = new Map<number, Record<FunnelStage, number>>();
  for (let index = 0; index < weeks; index += 1) {
    buckets.set(first + index * WEEK_MS, emptyFunnelCounts());
  }

  const rows = await db
    .select({ eventKey: funnelEvents.eventKey, createdAt: funnelEvents.createdAt })
    .from(funnelEvents)
    .where(gte(funnelEvents.createdAt, new Date(first)));

  for (const row of rows) {
    const bucket = buckets.get(weekStartMs(row.createdAt.getTime()));
    if (bucket && FUNNEL_STAGES.includes(row.eventKey)) bucket[row.eventKey] += 1;
  }

  return [...buckets.entries()].map(([start, counts]) => ({
    week: new Date(start + JST_OFFSET_MS).toISOString().slice(0, 10),
    counts,
    conversion: {
      signup: rate(counts.signup_requested, counts.site_visit),
      approved: rate(counts.user_approved, counts.signup_requested),
      firstUse: rate(counts.first_use, counts.user_approved),
    },
  }));
}
