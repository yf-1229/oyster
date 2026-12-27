import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { recordAudit } from "../audit";
import { getDb } from "../db/client";
import { calendarFeedTokens, events, groups, user } from "../db/schema";
import { activeGroupIds } from "../groups";
import { requireUser } from "../middleware";
import { generateFeedToken, isFeedTokenFormat, sha256Hex } from "../tokens";
import type { App } from "../types";
import {
  buildIcsFeed,
  eventOverlapsFeedWindow,
  FEED_MAX_EVENTS,
  FEED_WINDOW_FUTURE_MS,
  FEED_WINDOW_PAST_MS,
  type IcalEvent,
} from "../../shared/ical";
import { nowJst } from "../../shared/time";

/**
 * iCal 購読フィード。
 *
 * - 管理 API は /api/me/calendar-feed (requireUser・自分の分のみ)。
 *   平文トークンは発行/再生成 (POST) の応答で一度だけ返し、DB には SHA-256 ハッシュのみ保存する。
 * - フィード本体 GET /api/calendar-feed/<token>.ics は認証不要。照合失敗は存在有無を
 *   漏らさないよう一律 404。
 */
export const calendarFeedRoutes = new Hono<App>();

calendarFeedRoutes.use("*", requireUser);

function feedPath(token: string) {
  return `/api/calendar-feed/${token}.ics`;
}

/** 状態取得。平文トークンもハッシュも返さない。 */
calendarFeedRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const userId = c.get("user").id;
  const [row] = await db
    .select({ createdAt: calendarFeedTokens.createdAt })
    .from(calendarFeedTokens)
    .where(eq(calendarFeedTokens.userId, userId))
    .limit(1);
  return c.json({
    issued: !!row,
    createdAt: row ? row.createdAt.toISOString() : null,
  });
});

/** 発行/再生成。既存トークンは上書きされ、旧 URL は 404 になる。平文はこの応答のみで返す。 */
calendarFeedRoutes.post("/", async (c) => {
  const db = getDb(c.env.DB);
  const userId = c.get("user").id;
  const [existing] = await db
    .select({ createdAt: calendarFeedTokens.createdAt })
    .from(calendarFeedTokens)
    .where(eq(calendarFeedTokens.userId, userId))
    .limit(1);

  const token = generateFeedToken();
  const now = new Date();
  // user_id が PK なので再生成は upsert。旧トークンのハッシュは上書きされて照合不能になる。
  const [saved] = await db
    .insert(calendarFeedTokens)
    .values({ userId, token: await sha256Hex(token), createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: calendarFeedTokens.userId,
      set: { token: await sha256Hex(token), createdAt: now, updatedAt: now },
    })
    .returning({ createdAt: calendarFeedTokens.createdAt });

  // 監査ログには平文もハッシュも載せない (発行・失効の事実と作成日時だけ)。
  await recordAudit(
    db,
    userId,
    existing ? "update" : "create",
    "calendarFeedToken",
    userId,
    existing ? { createdAt: existing.createdAt.toISOString() } : null,
    { createdAt: saved!.createdAt.toISOString() },
  );
  return c.json({ token, url: feedPath(token), createdAt: saved!.createdAt.toISOString() }, 201);
});

/** 無効化。行を消すのでフィード URL は 404 になる。 */
calendarFeedRoutes.delete("/", async (c) => {
  const db = getDb(c.env.DB);
  const userId = c.get("user").id;
  const [deleted] = await db
    .delete(calendarFeedTokens)
    .where(eq(calendarFeedTokens.userId, userId))
    .returning({ createdAt: calendarFeedTokens.createdAt });
  if (!deleted) return c.json({ error: "not_found" }, 404);

  await recordAudit(
    db,
    userId,
    "delete",
    "calendarFeedToken",
    userId,
    { createdAt: deleted.createdAt.toISOString() },
    null,
  );
  return c.body(null, 204);
});

/**
 * フィード本体。認証不要・照合失敗は一律 404。
 * 本人が active メンバーのグループの未削除イベントのみを返す。
 */
export async function calendarFeedIcsHandler(c: Context<App>) {
  const param = c.req.param("token") ?? "";
  // <token>.ics 形式のみ受け付ける。それ以外も含め、すべての失敗は同じ 404。
  if (!param.endsWith(".ics")) return c.json({ error: "not_found" }, 404);
  const token = param.slice(0, -".ics".length);
  if (!isFeedTokenFormat(token)) return c.json({ error: "not_found" }, 404);

  const db = getDb(c.env.DB);
  // 平文ではなくハッシュで検索する (旧平文トークンは一致しない)。
  const [row] = await db
    .select({ userId: calendarFeedTokens.userId })
    .from(calendarFeedTokens)
    .where(eq(calendarFeedTokens.token, await sha256Hex(token)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);

  // トークンが有効でも、所有者が停止中または未認証ならフィードは出さない (一律 404)。
  const [owner] = await db
    .select({ status: user.status, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, row.userId))
    .limit(1);
  if (!owner || owner.status !== "active" || !owner.emailVerified) {
    return c.json({ error: "not_found" }, 404);
  }

  const groupIds = await activeGroupIds(db, row.userId);
  const nowMs = Date.now();
  const windowEnd = nowJst(nowMs + FEED_WINDOW_FUTURE_MS);
  const rows = groupIds.length
    ? await db
        .select({
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
          endsAt: events.endsAt,
          location: events.location,
          description: events.description,
          groupName: groups.name,
        })
        .from(events)
        .innerJoin(groups, eq(groups.id, events.groupId))
        .where(
          and(
            isNull(events.deletedAt),
            inArray(events.groupId, groupIds),
            lte(events.startsAt, windowEnd),
            or(isNull(events.endsAt), sql`${events.endsAt} >= ${nowJst(nowMs - FEED_WINDOW_PAST_MS)}`),
          ),
        )
        .orderBy(asc(events.startsAt))
        .limit(FEED_MAX_EVENTS)
    : [];

  const feedEvents: IcalEvent[] = [];
  for (const row of rows) {
    if (!eventOverlapsFeedWindow(row, nowMs)) continue;
    feedEvents.push({
      id: row.id,
      title: row.title,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      location: row.location,
      description: row.description,
      groupName: row.groupName,
    });
    if (feedEvents.length >= FEED_MAX_EVENTS) break;
  }

  return new Response(buildIcsFeed(feedEvents, nowMs), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}
