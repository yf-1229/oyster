import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteFileChunks, indexFile } from "../ai/index";
import { currentRow, recordAudit, rollbackAudit } from "../audit";
import { scheduleCalendarSync } from "../calendar";
import { getDb } from "../db/client";
import { attendance, auditLogs, user } from "../db/schema";
import { requireOwner, requireUser } from "../middleware";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { AUDIT_ENTITY_TYPES, type AuditEntityType } from "../../shared/domain";
import { clampInt } from "../../shared/limits";

type Db = ReturnType<typeof getDb>;

async function attendanceRow(db: Db, entityId: string) {
  const [eventId, userId] = entityId.split(":");
  if (!eventId || !userId) return undefined;
  return (
    await db
      .select()
      .from(attendance)
      .where(and(eq(attendance.eventId, eventId), eq(attendance.userId, userId)))
      .limit(1)
  )[0];
}

async function rowFor(db: Db, type: AuditEntityType, id: string) {
  if (type === "attendance") return attendanceRow(db, id);
  return currentRow(db, type, id);
}

export const historyRoutes = new Hono<App>();

historyRoutes.use("*", requireUser, requireOwner);

historyRoutes.get("/", async (c) => {
  // 負の値や数値でない値をそのまま LIMIT に渡さない (SQLite の LIMIT -1 は全件)。
  const limit = clampInt(c.req.query("limit"), 1, 200, 50);
  const entityType = c.req.query("entityType");
  const filters = [];
  if (entityType && AUDIT_ENTITY_TYPES.includes(entityType as AuditEntityType)) {
    filters.push(eq(auditLogs.entityType, entityType));
  }

  const rows = await getDb(c.env.DB)
    .select({
      id: auditLogs.id,
      actorId: auditLogs.actorId,
      actorName: user.name,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      before: auditLogs.before,
      after: auditLogs.after,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(user, eq(user.id, auditLogs.actorId))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);

  return c.json({
    logs: rows.map((row) => ({
      ...row,
      before: row.before ? JSON.parse(row.before) : null,
      after: row.after ? JSON.parse(row.after) : null,
    })),
  });
});

historyRoutes.post("/:id/rollback", async (c) => {
  const db = getDb(c.env.DB);
  const [log] = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.id, c.req.param("id")))
    .limit(1);
  if (!log) return c.json({ error: "not_found" }, 404);

  const type = log.entityType as AuditEntityType;
  if (type === "user") return c.json({ error: "rollback_not_allowed" }, 400);
  if (!AUDIT_ENTITY_TYPES.includes(type)) return c.json({ error: "unsupported_entity" }, 400);

  const before = await rowFor(db, type, log.entityId);
  try {
    await rollbackAudit(db, log);
  } catch (error) {
    if (String(error).includes("missing_before")) {
      return c.json({ error: "rollback_not_possible" }, 409);
    }
    throw error;
  }
  const after = await rowFor(db, type, log.entityId);

  if (type === "attachment") {
    if (!after) {
      await deleteFileChunks(
        c.env,
        log.entityId,
        (after as { groupId?: string | null } | undefined)?.groupId ??
          (before as { groupId?: string | null } | undefined)?.groupId ??
          null,
      );
    } else {
      await indexFile(c.env, log.entityId);
    }
  }

  await recordAudit(
    db,
    c.get("user").id,
    "rollback",
    type,
    log.entityId,
    before ?? null,
    after ?? null,
  );
  await broadcast(c.env, { entity: type, id: log.entityId, action: "rollback" });
  // タスク・イベント・出欠の巻き戻しはカレンダーにも反映する
  if (type === "task" || type === "event" || type === "attendance") {
    scheduleCalendarSync(c, null);
  }
  return c.json({ ok: true });
});
