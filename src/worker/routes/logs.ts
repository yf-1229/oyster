import { and, desc, eq, gte, inArray, isNull, like, lte, or, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { minutes, events } from "../db/schema";
import {
  activeGroupIds,
  canAccessGroup,
  groupMemberSummaries,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
  scrubUserId,
  visibleUserIdSet,
} from "../groups";
import { extractMinuteCandidates } from "../ai/extract";
import { consumeAiRequest } from "../cost-limits";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { recordAudit } from "../audit";
import { minuteInput, minutePatch } from "../validation";

export const logRoutes = new Hono<App>();

logRoutes.use("*", requireUser);

async function minuteGroupCondition(
  db: ReturnType<typeof getDb>,
  current: App["Variables"]["user"],
  groupId: string | null,
) {
  if (groupId) {
    if (!(await canAccessGroup(db, current, groupId))) return null;
    return eq(minutes.groupId, groupId);
  }
  const ids = await activeGroupIds(db, current.id);
  return ids.length ? inArray(minutes.groupId, ids) : eq(minutes.groupId, "__none__");
}

async function eventExists(
  db: ReturnType<typeof getDb>,
  eventId: string | null,
  groupId: string | null,
) {
  if (!eventId) return true;
  const groupFilter = groupId ? eq(events.groupId, groupId) : undefined;
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt), groupFilter))
    .limit(1);
  return !!row;
}

logRoutes.get("/minutes", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = parseGroupId(c.req.query("groupId"));
  const group = await minuteGroupCondition(db, c.get("user"), groupId);
  if (group === null) return c.json({ error: "forbidden" }, 403);

  const q = c.req.query("q");
  const eventId = c.req.query("eventId");
  const from = c.req.query("from");
  const to = c.req.query("to");

  const filters: Array<SQL | undefined> = [isNull(minutes.deletedAt), orgScope(minutes.orgId, c.get("orgIds"))];
  if (group) filters.push(group);
  if (eventId) filters.push(eq(minutes.eventId, eventId));
  if (from) filters.push(gte(minutes.heldAt, from));
  if (to) filters.push(lte(minutes.heldAt, to));
  if (q) {
    const pattern = `%${q}%`;
    const search = or(like(minutes.title, pattern), like(minutes.bodyMarkdown, pattern));
    if (search) filters.push(search);
  }

  const rows = await db
    .select()
    .from(minutes)
    .where(and(...filters))
    .orderBy(desc(minutes.heldAt));
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({
    minutes: rows.map((row) => ({
      ...row,
      createdBy: scrubUserId(row.createdBy, visible),
    })),
  });
});

/** 監査ログの before 用。議事録の現在値をそのまま取る。 */
async function currentMinute(db: ReturnType<typeof getDb>, id: string) {
  const [row] = await db
    .select()
    .from(minutes)
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .limit(1);
  return row ?? null;
}

logRoutes.post("/minutes", async (c) => {
  const parsed = minuteInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), parsed.data.groupId, "log.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await eventExists(db, parsed.data.eventId, parsed.data.groupId))) {
    return c.json({ error: "invalid_event" }, 400);
  }
  const now = new Date();
  const [created] = await db
    .insert(minutes)
    .values({
      id: crypto.randomUUID(),
      ...parsed.data,
      orgId: await groupOrgId(db, parsed.data.groupId),
      createdBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await recordAudit(db, c.get("user").id, "create", "minute", created!.id, null, created);
  await broadcast(c.env, { entity: "minute", id: created!.id, action: "create", groupId: created!.groupId });
  return c.json({ minute: created }, 201);
});

logRoutes.patch("/minutes/:id", async (c) => {
  const parsed = minutePatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [existing] = await db
    .select({ groupId: minutes.groupId, orgId: minutes.orgId })
    .from(minutes)
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .limit(1);
  if (!existing || !inOrg(c.get("orgIds"), existing.orgId)) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!(await can(db, c.get("user"), existing.groupId, "log.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await eventExists(db, parsed.data.eventId ?? null, existing.groupId))) {
    return c.json({ error: "invalid_event" }, 400);
  }
  const before = await currentMinute(db, id);
  const [updated] = await db
    .update(minutes)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, c.get("user").id, "update", "minute", id, before, updated);
  await broadcast(c.env, { entity: "minute", id, action: "update", groupId: existing.groupId });
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ minute: { ...updated, createdBy: scrubUserId(updated.createdBy, visible) } });
});

/**
 * 議事録本文から決定事項・タスク候補を抽出する (Issue #56)。
 * 結果の登録は行わず候補を返すだけ。人の確認を経て、登録は既存の
 * POST /api/decisions と POST /api/tasks が権限を検査したうえで行う。
 * 閲覧のみ (view) や他グループのメンバーは minute.extract を持たないため 403。
 */
logRoutes.post("/minutes/:id/extract", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [minute] = await db
    .select()
    .from(minutes)
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .limit(1);
  if (!minute || !inOrg(c.get("orgIds"), minute.orgId)) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!minute.groupId || !(await can(db, c.get("user"), minute.groupId, "minute.extract"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const members = (await groupMemberSummaries(db, c.get("user"), minute.groupId)) ?? [];
  const user = c.get("user");
  // aiFeaturesEnabled のときだけコスト上限を消費し、超過時はオフ相当 (キーワード抽出) に落とす。
  // オフのユーザーは LLM に本文を送らないため、API を直接叩いても議事録の AI 抽出は実行されない。
  let effective = user;
  if (user.aiFeaturesEnabled) {
    const ai = await consumeAiRequest(c.env, user.id, 1);
    if (!ai.allowed) effective = { ...user, aiFeaturesEnabled: false };
  }
  const extraction = await extractMinuteCandidates(c.env, effective, minute, members);
  return c.json({ minuteId: minute.id, groupId: minute.groupId, ...extraction });
});

logRoutes.delete("/minutes/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [existing] = await db
    .select({ groupId: minutes.groupId, orgId: minutes.orgId })
    .from(minutes)
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .limit(1);
  if (!existing || !inOrg(c.get("orgIds"), existing.orgId)) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!(await can(db, c.get("user"), existing.groupId, "log.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const before = await currentMinute(db, id);
  const [deleted] = await db
    .update(minutes)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(minutes.id, id), isNull(minutes.deletedAt)))
    .returning({ id: minutes.id });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, c.get("user").id, "delete", "minute", id, before, null);
  await broadcast(c.env, { entity: "minute", id, action: "delete", groupId: existing.groupId });
  return c.body(null, 204);
});
