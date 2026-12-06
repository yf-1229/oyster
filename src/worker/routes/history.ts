import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteFileChunks, indexFile } from "../ai/index";
import { auditGroupIds } from "../audit-scope";
import { currentRow, recordAudit, rollbackAudit } from "../audit";
import { scheduleCalendarSync } from "../calendar";
import { getDb } from "../db/client";
import { attendance, auditLogs, user } from "../db/schema";
import { requireUser } from "../middleware";
import { canManageGroup, managedGroupIds } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { AUDIT_ENTITY_TYPES, type AuditEntityType } from "../../shared/domain";
import { clampInt } from "../../shared/limits";

type Db = ReturnType<typeof getDb>;

/** 全体操作のログ。owner (運営) だけが読める。 */
const GLOBAL_AUDIT_TYPES = new Set(["user", "apiToken"]);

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

historyRoutes.use("*", requireUser);

historyRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const me = c.get("user");
  // 負の値や数値でない値をそのまま LIMIT に渡さない (SQLite の LIMIT -1 は全件)。
  const limit = clampInt(c.req.query("limit"), 1, 200, 50);
  const entityType = c.req.query("entityType");
  const groupId = c.req.query("groupId")?.trim() || null;
  const manage = new Set(await managedGroupIds(db, me.id));
  // グループ指定は「自分が manage のグループ」に限る。
  if (groupId && !manage.has(groupId)) return c.json({ logs: [] });

  const filters = [];
  if (entityType && AUDIT_ENTITY_TYPES.includes(entityType as AuditEntityType)) {
    filters.push(eq(auditLogs.entityType, entityType));
  }

  // グループは SQL で絞れない (ログ行に group_id が無い) ので、
  // 多めに取ってから解決して絞る。件数が厳密でない場合はページングが短くなる。
  const rows = await db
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
    .limit(Math.min(limit * 4, 500));

  const groupIds = await auditGroupIds(
    db,
    rows.map((row) => ({ entityType: row.entityType, entityId: row.entityId })),
  );
  const visible = rows
    .map((row, index) => ({ row, groupId: groupIds[index] }))
    .filter(({ row, groupId }) => {
      if (groupId) return manage.has(groupId);
      return me.role === "owner" && GLOBAL_AUDIT_TYPES.has(row.entityType);
    })
    .filter(({ groupId: rowGroupId }) => !groupId || rowGroupId === groupId)
    .slice(0, limit);

  return c.json({
    logs: visible.map(({ row }) => ({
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

  // ロールバックは対象グループの manage だけ。全体操作の巻き戻しはできない
  // (user は上で弾いている)。
  const [groupId] = await auditGroupIds(db, [
    { entityType: log.entityType, entityId: log.entityId },
  ]);
  if (!groupId || !(await canManageGroup(db, c.get("user"), groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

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
