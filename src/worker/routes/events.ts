import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import { currentRow, recordAudit } from "../audit";
import { scheduleCalendarSync } from "../calendar";
import { getDb } from "../db/client";
import { attendance, events } from "../db/schema";
import {
  assignedGroupIds,
  canAccessGroup,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
  scrubUserId,
  seesAllGroups,
  visibleUserIdSet,
} from "../groups";
import { requireUser } from "../middleware";
import { recordFirstUseSafe, scheduleFunnel } from "../funnel";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { attendanceInput, eventInput, eventPatch } from "../validation";
import type { SessionUser } from "../../shared/tasks";

export const eventRoutes = new Hono<App>();

eventRoutes.use("*", requireUser);

type Row = typeof events.$inferSelect;

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function toEvent(row: Row, visible: Set<string> | null) {
  return { ...row, labels: parseLabels(row.labels), createdBy: scrubUserId(row.createdBy, visible) };
}

async function groupCondition(
  db: ReturnType<typeof getDb>,
  current: App["Variables"]["user"],
  groupId: string | null,
) {
  if (groupId) {
    if (!(await canAccessGroup(db, current, groupId))) return null;
    return eq(events.groupId, groupId);
  }
  if (seesAllGroups(current)) return undefined;
  const ids = await assignedGroupIds(db, current.id);
  return ids.length ? inArray(events.groupId, ids) : eq(events.groupId, "__none__");
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う一覧。 */
export async function listEventsResponse(
  c: Context<App>,
  current: SessionUser,
  groupId: string | null,
): Promise<Response> {
  const db = getDb(c.env.DB);
  const group = await groupCondition(db, current, groupId);
  if (group === null) return Response.json({ error: "forbidden" }, { status: 403 });

  const filters = [isNull(events.deletedAt), orgScope(events.orgId, c.get("orgIds"))];
  if (group) filters.push(group);
  const rows = await db
    .select()
    .from(events)
    .where(and(...filters))
    .orderBy(asc(events.startsAt));
  const eventIds = rows.map((row) => row.id);
  const visible = await visibleUserIdSet(db, current);
  const answers = eventIds.length
    ? await db
        .select()
        .from(attendance)
        .where(
          and(
            inArray(attendance.eventId, eventIds),
            visible ? inArray(attendance.userId, [...visible]) : undefined,
          ),
        )
    : [];
  return Response.json({
    events: rows.map((row) => toEvent(row, visible)),
    attendance: answers,
  });
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う作成処理。 */
export async function createEventResponse(
  c: Context<App>,
  current: SessionUser,
  body: unknown,
): Promise<Response> {
  const parsed = eventInput.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body", issues: parsed.error.issues }, { status: 400 });
  }

  const db = getDb(c.env.DB);
  if (!(await can(db, current, parsed.data.groupId, "event.create"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const { labels, ...rest } = parsed.data;
  const now = new Date();
  const [created] = await db
    .insert(events)
    .values({
      id: crypto.randomUUID(),
      ...rest,
      labels: JSON.stringify(labels),
      orgId: await groupOrgId(db, rest.groupId ?? null),
      createdBy: current.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, current.id, "create", "event", created!.id, null, created);
  await broadcast(c.env, { entity: "event", id: created!.id, action: "create" });
  scheduleFunnel(c, recordFirstUseSafe(db, current.id, created?.orgId ?? null));
  scheduleCalendarSync(c, null);
  return Response.json({ event: toEvent(created!, null) }, { status: 201 });
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う更新処理。 */
export async function updateEventResponse(
  c: Context<App>,
  current: SessionUser,
  id: string,
  body: unknown,
): Promise<Response> {
  const parsed = eventPatch.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body", issues: parsed.error.issues }, { status: 400 });
  }

  const db = getDb(c.env.DB);
  const before = (await currentRow(db, "event", id)) as Row | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return Response.json({ error: "not_found" }, { status: 404 });
  if (!(await can(db, current, before.groupId, "event.edit"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const { labels, ...rest } = parsed.data;
  const [updated] = await db
    .update(events)
    .set({
      ...rest,
      ...(labels !== undefined ? { labels: JSON.stringify(labels) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(events.id, id), isNull(events.deletedAt)))
    .returning();
  if (!updated) return Response.json({ error: "not_found" }, { status: 404 });

  await recordAudit(db, current.id, "update", "event", id, before, updated);
  await broadcast(c.env, { entity: "event", id, action: "update" });
  scheduleCalendarSync(c, null);
  const visible = await visibleUserIdSet(db, current);
  return Response.json({ event: toEvent(updated, visible) });
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う出欠登録。 */
export async function attendEventResponse(
  c: Context<App>,
  current: SessionUser,
  eventId: string,
  body: unknown,
): Promise<Response> {
  const parsed = attendanceInput.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body", issues: parsed.error.issues }, { status: 400 });
  }

  const db = getDb(c.env.DB);
  const userId = current.id;
  const [event] = await db
    .select({ id: events.id, groupId: events.groupId, orgId: events.orgId })
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .limit(1);
  if (!event || !inOrg(c.get("orgIds"), event.orgId)) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  if (!(await can(db, current, event.groupId, "event.attend"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const [before] = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.eventId, eventId), eq(attendance.userId, userId)))
    .limit(1);

  const values = { ...parsed.data, updatedAt: new Date() };
  const [saved] = await db
    .insert(attendance)
    .values({ eventId, userId, ...values })
    .onConflictDoUpdate({
      target: [attendance.eventId, attendance.userId],
      set: values,
    })
    .returning();

  await recordAudit(
    db,
    userId,
    before ? "update" : "create",
    "attendance",
    `${eventId}:${userId}`,
    before ?? null,
    saved,
  );
  await broadcast(c.env, { entity: "attendance", id: eventId, action: "update" });
  // 出欠は自分のカレンダーにだけ反映する
  scheduleCalendarSync(c, [userId]);
  return Response.json({ attendance: saved });
}

eventRoutes.get("/", async (c) =>
  listEventsResponse(c, c.get("user"), parseGroupId(c.req.query("groupId"))),
);

eventRoutes.post("/", async (c) =>
  createEventResponse(c, c.get("user"), await c.req.json().catch(() => null)),
);

eventRoutes.patch("/:id", async (c) =>
  updateEventResponse(c, c.get("user"), c.req.param("id"), await c.req.json().catch(() => null)),
);

eventRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "event", id)) as Row | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), before.groupId, "event.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  await db.update(events).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(events.id, id));
  await recordAudit(db, c.get("user").id, "delete", "event", id, before, null);
  await broadcast(c.env, { entity: "event", id, action: "delete" });
  scheduleCalendarSync(c, null);
  return c.body(null, 204);
});

eventRoutes.put("/:id/attendance", async (c) =>
  attendEventResponse(c, c.get("user"), c.req.param("id"), await c.req.json().catch(() => null)),
);
