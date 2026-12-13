import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "./db/client";
import {
  minutes,
  attachments,
  attendance,
  auditLogs,
  decisions,
  events,
  organizationMembers,
  organizationRoles,
  organizations,
  surveyAnalyses,
  surveys,
  taskAssignees,
  tasks,
} from "./db/schema";
import type { AuditEntityType, AuditLogEntityType } from "../shared/domain";

type Db = ReturnType<typeof getDb>;
type Row = Record<string, unknown>;

export function recordAudit(
  db: Db,
  actorId: string,
  action: string,
  entityType: AuditLogEntityType,
  entityId: string,
  before: unknown,
  after: unknown,
) {
  return db.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId,
    action,
    entityType,
    entityId,
    before: before == null ? null : JSON.stringify(before),
    after: after == null ? null : JSON.stringify(after),
    createdAt: new Date(),
  });
}

async function removeLogic(db: Db, entityType: AuditEntityType, id: string) {
  const now = new Date();
  if (entityType === "task") {
    await db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(eq(tasks.id, id));
  } else if (entityType === "decision") {
    await db.update(decisions).set({ deletedAt: now, updatedAt: now }).where(eq(decisions.id, id));
  } else if (entityType === "event") {
    await db.update(events).set({ deletedAt: now, updatedAt: now }).where(eq(events.id, id));
  } else if (entityType === "attachment") {
    await db.update(attachments).set({ deletedAt: now }).where(eq(attachments.id, id));
  } else if (entityType === "minute") {
    await db.update(minutes).set({ deletedAt: now, updatedAt: now }).where(eq(minutes.id, id));
  } else if (entityType === "survey") {
    await db.update(surveys).set({ deletedAt: now }).where(eq(surveys.id, id));
  } else if (entityType === "organization") {
    await db.delete(organizations).where(eq(organizations.id, id));
  } else if (entityType === "organizationRole") {
    await db.delete(organizationRoles).where(eq(organizationRoles.id, id));
  } else if (entityType === "organizationMember") {
    const [orgId, userId] = id.split(":");
    if (orgId && userId) {
      await db
        .delete(organizationMembers)
        .where(
          and(
            eq(organizationMembers.orgId, orgId),
            eq(organizationMembers.userId, userId),
          ),
        );
    }
  }
}

async function restore(db: Db, entityType: AuditEntityType, row: Row) {
  const id = String(row.id);
  const now = new Date();
  if (entityType === "surveyAnalysis") {
    // まとめはハード削除なので、ロールバックは行の再挿入で復元する。
    await db.insert(surveyAnalyses).values({
      id,
      surveyId: String(row.surveyId),
      title: String(row.title ?? ""),
      memo: String(row.memo ?? ""),
      filters: String(row.filters ?? "[]"),
      labels: String(row.labels ?? "[]"),
      createdBy: String(row.createdBy),
      createdAt: new Date(Number(row.createdAt) || now.getTime()),
      updatedAt: now,
    });
    return;
  }
  if (entityType === "task") {
    await db
      .update(tasks)
      .set({
        title: String(row.title),
        description: (row.description as string | null) ?? null,
        status: row.status as "todo" | "doing" | "done",
        priority: row.priority as "high" | "medium" | "low",
        dueDate: row.dueDate
          ? String(row.dueDate).length === 10
            ? `${row.dueDate}T23:59`
            : String(row.dueDate)
          : null,
        position: Number(row.position),
        assigneeSelectors: Array.isArray(row.assigneeSelectors)
          ? JSON.stringify(row.assigneeSelectors)
          : String(row.assigneeSelectors ?? "[]"),
        updatedAt: now,
        deletedAt: null,
      })
      .where(eq(tasks.id, id));
    const assigneeIds = [
      ...new Set(
        Array.isArray(row.assigneeIds)
          ? (row.assigneeIds as string[])
          : row.assigneeId
            ? [String(row.assigneeId)]
            : [],
      ),
    ];
    await db.batch([
      db.delete(taskAssignees).where(eq(taskAssignees.taskId, id)),
      ...(assigneeIds.length > 0
        ? [
            db
              .insert(taskAssignees)
              .values(assigneeIds.map((userId) => ({ taskId: id, userId }))),
          ]
        : []),
    ]);
  } else if (entityType === "decision") {
    await db
      .update(decisions)
      .set({
        title: String(row.title),
        body: String(row.body ?? ""),
        decidedAt: String(row.decidedAt),
        pinned: Boolean(row.pinned),
        updatedAt: now,
        deletedAt: null,
      })
      .where(eq(decisions.id, id));
  } else if (entityType === "event") {
    await db
      .update(events)
      .set({
        title: String(row.title),
        startsAt: String(row.startsAt),
        endsAt: (row.endsAt as string | null) ?? null,
        location: (row.location as string | null) ?? null,
        description: (row.description as string | null) ?? null,
        updatedAt: now,
        deletedAt: null,
      })
      .where(eq(events.id, id));
  } else if (entityType === "attachment") {
    await db
      .update(attachments)
      .set({
        filename: String(row.filename),
        labels: typeof row.labels === "string" ? row.labels : JSON.stringify(row.labels ?? []),
        bodyMarkdown: (row.bodyMarkdown as string | null) ?? null,
        status: (row.status as string | null) ?? "todo",
        url: (row.url as string | null) ?? null,
        position: Number(row.position ?? 0),
        updatedAt: now,
        deletedAt: null,
      })
      .where(eq(attachments.id, id));
  } else if (entityType === "minute") {
    await db
      .update(minutes)
      .set({
        title: String(row.title),
        heldAt: String(row.heldAt),
        eventId: (row.eventId as string | null) ?? null,
        bodyMarkdown: String(row.bodyMarkdown ?? ""),
        url: (row.url as string | null) ?? null,
        updatedAt: now,
        deletedAt: null,
      })
      .where(eq(minutes.id, id));
  } else if (entityType === "survey") {
    await db
      .update(surveys)
      .set({
        title: String(row.title),
        columnLabels: typeof row.columnLabels === "string" ? row.columnLabels : "[]",
        deletedAt: null,
      })
      .where(eq(surveys.id, id));
  } else if (entityType === "organization") {
    await db
      .update(organizations)
      .set({
        name: String(row.name),
        description: (row.description as string | null) ?? null,
        updatedAt: now,
      })
      .where(eq(organizations.id, id));
  } else if (entityType === "organizationRole") {
    await db
      .update(organizationRoles)
      .set({
        name: String(row.name),
        permissions: typeof row.permissions === "string" ? row.permissions : "[]",
        position: Number(row.position ?? 0),
        updatedAt: now,
      })
      .where(eq(organizationRoles.id, id));
  } else if (entityType === "organizationMember") {
    const orgId = String(row.orgId ?? id.split(":")[0]);
    const userId = String(row.userId ?? id.split(":")[1]);
    const values = {
      roleId: (row.roleId as string | null) ?? null,
      status: (row.status as "pending" | "active" | "suspended") ?? "pending",
      updatedAt: now,
    };
    await db
      .insert(organizationMembers)
      .values({ orgId, userId, createdAt: now, ...values })
      .onConflictDoUpdate({
        target: [organizationMembers.orgId, organizationMembers.userId],
        set: values,
      });
  }
}

async function restoreAttendance(db: Db, eventId: string, userId: string, row: Row) {
  const values = {
    eventId,
    userId,
    status: row.status as "yes" | "no" | "maybe",
    comment: (row.comment as string | null) ?? null,
    updatedAt: new Date(),
  };
  const [existing] = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.eventId, eventId), eq(attendance.userId, userId)))
    .limit(1);

  if (existing) {
    await db
      .update(attendance)
      .set(values)
      .where(and(eq(attendance.eventId, eventId), eq(attendance.userId, userId)));
  } else {
    await db.insert(attendance).values(values);
  }
}

async function deleteAttendance(db: Db, eventId: string, userId: string) {
  await db
    .delete(attendance)
    .where(and(eq(attendance.eventId, eventId), eq(attendance.userId, userId)));
}

/** Undo one audit entry by applying its `before` state as a new mutation. */
export async function rollbackAudit(db: Db, log: typeof auditLogs.$inferSelect) {
  const before = log.before ? (JSON.parse(log.before) as Row) : null;
  const after = log.after ? (JSON.parse(log.after) as Row) : null;
  const type = log.entityType as AuditEntityType;

  if (type === "attendance") {
    const [eventId, userId] = log.entityId.split(":");
    if (!eventId || !userId) throw new Error("invalid_entity_id");
    if (log.action === "create" || (log.action === "rollback" && !before)) {
      await deleteAttendance(db, eventId, userId);
      return;
    }
    if (!before) throw new Error("missing_before");
    await restoreAttendance(db, eventId, userId, before);
    return;
  }

  if (log.action === "create" || (log.action === "rollback" && !before)) {
    if (log.action === "create" || after) await removeLogic(db, type, log.entityId);
    return;
  }
  if (log.action === "delete") {
    if (!before) throw new Error("missing_before");
    await restore(db, type, before);
    return;
  }
  if (!before) throw new Error("missing_before");
  if (after && before.deletedAt && !after.deletedAt) {
    // update that restored a deleted row: re-delete it
    await removeLogic(db, type, log.entityId);
    return;
  }
  await restore(db, type, before);
}

/** Read the current row for an auditable entity (used before updates/deletes). */
export async function currentRow(db: Db, entityType: AuditEntityType, id: string) {
  if (entityType === "surveyAnalysis") {
    return (await db.select().from(surveyAnalyses).where(eq(surveyAnalyses.id, id)).limit(1))[0];
  }
  if (entityType === "task") {
    const [task] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
      .limit(1);
    if (!task) return undefined;
    const rows = await db
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, id));
    return { ...task, assigneeIds: rows.map((row) => row.userId) };
  }
  if (entityType === "minute") {
    return (
      await db.select().from(minutes).where(and(eq(minutes.id, id), isNull(minutes.deletedAt))).limit(1)
    )[0];
  }
  if (entityType === "decision") {
    return (
      await db.select().from(decisions).where(and(eq(decisions.id, id), isNull(decisions.deletedAt))).limit(1)
    )[0];
  }
  if (entityType === "event") {
    return (await db.select().from(events).where(and(eq(events.id, id), isNull(events.deletedAt))).limit(1))[0];
  }
  if (entityType === "attachment") {
    return (
      await db
        .select()
        .from(attachments)
        .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)))
        .limit(1)
    )[0];
  }
  if (entityType === "survey") {
    return (
      await db
        .select()
        .from(surveys)
        .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
        .limit(1)
    )[0];
  }
  if (entityType === "organization") {
    return (await db.select().from(organizations).where(eq(organizations.id, id)).limit(1))[0];
  }
  if (entityType === "organizationRole") {
    return (await db.select().from(organizationRoles).where(eq(organizationRoles.id, id)).limit(1))[0];
  }
  if (entityType === "organizationMember") {
    const [orgId, userId] = id.split(":");
    if (!orgId || !userId) return undefined;
    return (
      await db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.orgId, orgId),
            eq(organizationMembers.userId, userId),
          ),
        )
        .limit(1)
    )[0];
  }
  return undefined;
}
