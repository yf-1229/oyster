import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import { currentRow, recordAudit } from "../audit";
import { applyTaskAutomations } from "../automation";
import { getDb } from "../db/client";
import type { AppDb } from "../db/client";
import {
  groupMembers,
  groupMemberLevels,
  taskAssignees,
  taskChecklistItems,
  taskDependencies,
  tasks,
  user,
} from "../db/schema";
import {
  activeGroupIds,
  canAccessGroup,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
  scrubUserId,
  visibleUserIdSet,
} from "../groups";
import { requireUser } from "../middleware";
import { recordFirstUseSafe, scheduleFunnel } from "../funnel";
import { notify } from "../notify";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { parseTaskInput, parseTaskPatch } from "../tasks/validation";
import { checklistInput, checklistPatch, dependencyInput } from "../validation";
import { createsCycle } from "../tasks/dependencies";
import {
  ASSIGNEE_SELECTORS,
  DEPENDENCY_ERRORS,
  nextOccurrence,
  recurrenceEnded,
  type AssigneeSelector,
  type SessionUser,
  type TaskChecklistSummary,
  type TaskDependencyRef,
} from "../../shared/tasks";

export const taskRoutes = new Hono<App>();

taskRoutes.use("*", requireUser);

type Row = typeof tasks.$inferSelect;
type TaskRow = Omit<Row, "labels" | "assigneeSelectors" | "createdBy"> & {
  labels: string[];
  assigneeSelectors: AssigneeSelector[];
  assigneeIds: string[];
  directAssigneeIds: string[];
  checklist: TaskChecklistSummary;
  blockedBy: TaskDependencyRef[];
  blocks: TaskDependencyRef[];
  createdBy: string | null;
};

type DependencyRefs = { blockedBy: TaskDependencyRef[]; blocks: TaskDependencyRef[] };

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function toTask(
  row: Row,
  visible: Set<string> | null,
  assigneeIds: string[],
  selectorIds: string[] = [],
  checklist: TaskChecklistSummary = { total: 0, done: 0 },
  dependencies: DependencyRefs = { blockedBy: [], blocks: [] },
): TaskRow {
  // labels / assigneeSelectors は文字列で保持されるので、変換してから詰め直す
  const { labels: rawLabels, assigneeSelectors: rawSelectors, ...rest } = row;
  void rawLabels;
  void rawSelectors;
  return {
    ...rest,
    labels: parseLabels(row.labels),
    assigneeSelectors: selectorsOf(row),
    createdBy: scrubUserId(row.createdBy, visible),
    directAssigneeIds: assigneeIds
      .map((id) => scrubUserId(id, visible))
      .filter((id): id is string => !!id),
    assigneeIds: [...new Set([...assigneeIds, ...selectorIds])]
      .map((id) => scrubUserId(id, visible))
      .filter((id): id is string => !!id),
    checklist,
    blockedBy: dependencies.blockedBy,
    blocks: dependencies.blocks,
  };
}

/** 一覧用に依存先・依存元タスクの参照を 2 クエリでまとめて取得する。 */
async function loadDependencyRefs(
  db: AppDb,
  taskIds: string[],
): Promise<Map<string, DependencyRefs>> {
  const map = new Map<string, DependencyRefs>();
  const refsOf = (id: string) => {
    const existing = map.get(id) ?? { blockedBy: [], blocks: [] };
    map.set(id, existing);
    return existing;
  };
  for (let index = 0; index < taskIds.length; index += 100) {
    const chunk = taskIds.slice(index, index + 100);
    const blockedBy = await db
      .select({
        taskId: taskDependencies.taskId,
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        groupId: tasks.groupId,
      })
      .from(taskDependencies)
      .innerJoin(tasks, eq(tasks.id, taskDependencies.dependsOnTaskId))
      .where(and(inArray(taskDependencies.taskId, chunk), isNull(tasks.deletedAt)));
    for (const row of blockedBy) {
      refsOf(row.taskId).blockedBy.push({
        id: row.id,
        title: row.title,
        status: row.status,
        groupId: row.groupId,
      });
    }
    const blocks = await db
      .select({
        dependsOnTaskId: taskDependencies.dependsOnTaskId,
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        groupId: tasks.groupId,
      })
      .from(taskDependencies)
      .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
      .where(and(inArray(taskDependencies.dependsOnTaskId, chunk), isNull(tasks.deletedAt)));
    for (const row of blocks) {
      refsOf(row.dependsOnTaskId).blocks.push({
        id: row.id,
        title: row.title,
        status: row.status,
        groupId: row.groupId,
      });
    }
  }
  return map;
}

/** 一覧用にチェックリストの件数だけを1クエリで集計する。 */
async function loadChecklistSummaries(
  db: ReturnType<typeof getDb>,
  taskIds: string[],
): Promise<Map<string, TaskChecklistSummary>> {
  const map = new Map<string, TaskChecklistSummary>();
  for (let index = 0; index < taskIds.length; index += 100) {
    const rows = await db
      .select({ taskId: taskChecklistItems.taskId, done: taskChecklistItems.done })
      .from(taskChecklistItems)
      .where(inArray(taskChecklistItems.taskId, taskIds.slice(index, index + 100)));
    for (const row of rows) {
      const current = map.get(row.taskId) ?? { total: 0, done: 0 };
      current.total += 1;
      if (row.done) current.done += 1;
      map.set(row.taskId, current);
    }
  }
  return map;
}

function parseSelectors(value: string): AssigneeSelector[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? ASSIGNEE_SELECTORS.filter((selector) => parsed.includes(selector))
      : [];
  } catch {
    return [];
  }
}

/** ワイルドカード選択を、参照時点のグループメンバーに展開する。キーは `${groupId}:${selector}`。 */
async function expandSelectors(
  db: ReturnType<typeof getDb>,
  rows: Row[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  const groupIds = [...new Set(rows.map((row) => row.groupId).filter((id): id is string => !!id))];
  const add = (groupId: string, selector: AssigneeSelector, userId: string) => {
    const key = `${groupId}:${selector}`;
    const list = map.get(key) ?? [];
    list.push(userId);
    map.set(key, list);
  };
  for (let i = 0; i < groupIds.length; i += 100) {
    const chunk = groupIds.slice(i, i + 100);
    // 担当者のワイルドカードはアカウントの立場とグループの段階で決める。
    const memberRows = await db
      .select({
        groupId: groupMembers.groupId,
        userId: groupMembers.userId,
        accountRole: user.role,
        level: groupMemberLevels.level,
      })
      .from(groupMembers)
      .innerJoin(user, eq(user.id, groupMembers.userId))
      .leftJoin(
        groupMemberLevels,
        and(
          eq(groupMemberLevels.groupId, groupMembers.groupId),
          eq(groupMemberLevels.userId, groupMembers.userId),
        ),
      )
      .where(
        and(
          inArray(groupMembers.groupId, chunk),
          eq(groupMembers.status, "active"),
          eq(user.status, "active"),
        ),
      );
    for (const member of memberRows) {
      const selectors = new Set<AssigneeSelector>([
        "all",
        member.accountRole === "owner" ? "owner" : member.level === "manage" ? "admin" : "member",
      ]);
      for (const selector of selectors) {
        add(member.groupId, selector, member.userId);
      }
    }
  }
  return map;
}

function selectorsOf(row: {
  assigneeSelectors?: string | AssigneeSelector[];
}): AssigneeSelector[] {
  const value = row.assigneeSelectors;
  if (Array.isArray(value)) {
    return ASSIGNEE_SELECTORS.filter((selector) => value.includes(selector));
  }
  return parseSelectors(value ?? "[]");
}

function selectorsKey(groupId: string | null, selector: AssigneeSelector) {
  return `${groupId ?? ""}:${selector}`;
}

function expandRowsSelectors(rows: Row[], expanded: Map<string, string[]>) {
  return new Map<string, string[]>(
    rows.map((row) => {
      const ids: string[] = [];
      for (const selector of selectorsOf(row)) {
        for (const userId of expanded.get(selectorsKey(row.groupId, selector)) ?? []) {
          if (!ids.includes(userId)) ids.push(userId);
        }
      }
      return [row.id, ids];
    }),
  );
}

async function expandedSelectorIds(db: ReturnType<typeof getDb>, row: Row): Promise<string[]> {
  return expandRowsSelectors([row], await expandSelectors(db, [row])).get(row.id) ?? [];
}

async function loadAssignees(db: ReturnType<typeof getDb>, taskIds: string[]) {
  const map = new Map<string, string[]>();
  // D1 は 1 クエリ 100 バインドまでなので分割する。
  for (let i = 0; i < taskIds.length; i += 100) {
    const rows = await db
      .select()
      .from(taskAssignees)
      .where(inArray(taskAssignees.taskId, taskIds.slice(i, i + 100)));
    for (const row of rows) {
      const list = map.get(row.taskId) ?? [];
      list.push(row.userId);
      map.set(row.taskId, list);
    }
  }
  return map;
}

async function validAssignees(
  db: ReturnType<typeof getDb>,
  current: App["Variables"]["user"],
  ids: string[],
  groupId: string,
) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return true;
  if (unique.length > 50) return false;
  const visible = await visibleUserIdSet(db, current);
  const memberRows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(eq(groupMembers.groupId, groupId));
  const allowed = new Set(memberRows.map((row) => row.userId));
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .innerJoin(groupMembers, eq(groupMembers.userId, user.id))
    .where(
      and(
        inArray(user.id, unique),
        eq(user.status, "active"),
        eq(groupMembers.groupId, groupId),
        eq(groupMembers.status, "active"),
      ),
    );
  const candidates = rows.filter((row) => !visible || visible.has(row.id));
  return candidates.length === unique.length && candidates.every((row) => allowed.has(row.id));
}

/** Group filter for list endpoints: members see only their groups. */
async function groupCondition(
  db: ReturnType<typeof getDb>,
  current: App["Variables"]["user"],
  groupId: string | null,
) {
  if (groupId) {
    if (!(await canAccessGroup(db, current, groupId))) return null;
    return eq(tasks.groupId, groupId);
  }
  const ids = await activeGroupIds(db, current.id);
  return ids.length ? inArray(tasks.groupId, ids) : eq(tasks.groupId, "__none__");
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う一覧。 */
export async function listTasksResponse(
  c: Context<App>,
  current: SessionUser,
  groupId: string | null,
): Promise<Response> {
  const db = getDb(c.env.DB);
  const group = await groupCondition(db, current, groupId);
  if (group === null) return Response.json({ error: "forbidden" }, { status: 403 });

  const filters = [isNull(tasks.deletedAt), orgScope(tasks.orgId, c.get("orgIds"))];
  if (group) filters.push(group);
  const rows = await db
    .select()
    .from(tasks)
    .where(and(...filters))
    .orderBy(asc(tasks.position));
  const visible = await visibleUserIdSet(db, current);
  const assignees = await loadAssignees(
    db,
    rows.map((row) => row.id),
  );
  const selectorIds = expandRowsSelectors(rows, await expandSelectors(db, rows));
  const checklists = await loadChecklistSummaries(
    db,
    rows.map((row) => row.id),
  );
  const dependencies = await loadDependencyRefs(
    db,
    rows.map((row) => row.id),
  );
  return Response.json({
    tasks: rows.map(
      (row) =>
        toTask(
          row,
          visible,
          assignees.get(row.id) ?? [],
          selectorIds.get(row.id) ?? [],
          checklists.get(row.id) ?? { total: 0, done: 0 },
          dependencies.get(row.id) ?? { blockedBy: [], blocks: [] },
        ),
    ),
  });
}

/**
 * 繰り返しタスクが完了したときに次回分を作る。
 * (series_id, due_date) の一意制約で二重生成を防ぐ。失敗しても完了自体は成立させる。
 */
async function spawnNextOccurrence(
  c: Context<App>,
  current: SessionUser,
  done: Row,
): Promise<void> {
  if (!done.dueDate || done.recurrence === "none") return;
  const nextDue = nextOccurrence(done.dueDate, done.recurrence);
  if (!nextDue || recurrenceEnded(nextDue, done.recurrenceUntil)) return;

  const db = getDb(c.env.DB);
  const seriesId = done.recurrenceSeriesId ?? done.id;
  const [existing] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.recurrenceSeriesId, seriesId), eq(tasks.dueDate, nextDue)))
    .limit(1);
  if (existing) return;

  const id = crypto.randomUUID();
  const now = new Date();
  const [clone] = await db
    .insert(tasks)
    .values({
      id,
      title: done.title,
      description: done.description,
      status: "todo",
      priority: done.priority,
      dueDate: nextDue,
      labels: done.labels,
      assigneeSelectors: done.assigneeSelectors,
      recurrence: done.recurrence,
      recurrenceUntil: done.recurrenceUntil,
      recurrenceSeriesId: seriesId,
      position: Date.now(),
      groupId: done.groupId,
      orgId: done.orgId,
      createdBy: current.id,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!clone) return;

  const assigneeRows = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, done.id));
  const assigneeIds = assigneeRows.map((row) => row.userId);
  if (assigneeIds.length > 0) {
    await db
      .insert(taskAssignees)
      .values(assigneeIds.map((userId) => ({ taskId: id, userId })))
      .onConflictDoNothing();
  }

  const checklist = await db
    .select()
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, done.id))
    .orderBy(asc(taskChecklistItems.position));
  if (checklist.length > 0) {
    await db.insert(taskChecklistItems).values(
      checklist.map((item, index) => ({
        id: crypto.randomUUID(),
        taskId: id,
        text: item.text,
        done: false,
        position: index + 1,
        createdAt: now,
      })),
    );
  }

  await recordAudit(db, current.id, "create", "task", id, null, {
    ...clone,
    assigneeIds,
    recurrenceOf: done.id,
  });
  await broadcast(c.env, { entity: "task", id, action: "create", groupId: done.groupId });
  try {
    for (const userId of assigneeIds) {
      if (userId === current.id) continue;
      await notify(db, c.env, userId, "task_recurred", {
        taskId: id,
        title: clone.title,
        dueDate: clone.dueDate,
        groupId: clone.groupId,
      });
    }
  } catch {
    // 通知失敗で次回作成を失敗させない
  }
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う作成処理。 */
export async function createTaskResponse(
  c: Context<App>,
  current: SessionUser,
  body: unknown,
): Promise<Response> {
  const parsed = parseTaskInput(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body", issues: parsed.error.issues }, { status: 400 });
  }

  const db = getDb(c.env.DB);
  if (!(await can(db, current, parsed.data.groupId, "task.create"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const { labels, assigneeIds: parsedAssigneeIds, assigneeSelectors, ...rest } = parsed.data;
  const assigneeIds = [...new Set(parsedAssigneeIds)];
  if (!(await validAssignees(db, current, assigneeIds, parsed.data.groupId))) {
    return Response.json({ error: "invalid_assignee" }, { status: 400 });
  }

  const id = crypto.randomUUID();
  const now = new Date();
  const [createdRows] = await db.batch([
    db
      .insert(tasks)
      .values({
        id,
        ...rest,
        labels: JSON.stringify(labels),
        assigneeSelectors: JSON.stringify(assigneeSelectors),
        position: Date.now(),
        orgId: await groupOrgId(db, rest.groupId ?? null),
        createdBy: current.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning(),
    ...(assigneeIds.length > 0
      ? [
          db
            .insert(taskAssignees)
            .values(assigneeIds.map((userId) => ({ taskId: id, userId }))),
        ]
      : []),
  ]);
  const created = createdRows?.[0];
  if (!created) return Response.json({ error: "internal_error" }, { status: 500 });

  await recordAudit(db, current.id, "create", "task", created.id, null, {
    ...created,
    assigneeIds,
  });
  await broadcast(c.env, { entity: "task", id: created.id, action: "create", groupId: created.groupId });
  scheduleFunnel(c, recordFirstUseSafe(db, current.id, created.orgId));
  try {
    for (const userId of assigneeIds) {
      if (userId === current.id) continue;
      await notify(db, c.env, userId, "task_assigned", {
        taskId: created.id,
        title: created.title,
        groupId: created.groupId,
      });
    }
  } catch {
    // 通知失敗で作成を失敗させない
  }

  // 作成直後の自動化 (優先度・ラベル・担当の付与)。
  const automated = await applyTaskAutomations(db, c.env, current.id, created.id, {
    type: "task.created",
  });
  const finalRow = automated?.task ?? created;
  const finalAssigneeIds = automated?.assigneeIds ?? assigneeIds;
  const selectorIds = await expandedSelectorIds(db, finalRow);

  return Response.json(
    { task: toTask(finalRow, null, finalAssigneeIds, selectorIds) },
    { status: 201 },
  );
}

/** セッション API と外部 LLM 操作 API (/api/ext) の両方から使う更新処理。 */
export async function updateTaskResponse(
  c: Context<App>,
  current: SessionUser,
  id: string,
  body: unknown,
): Promise<Response> {
  const parsed = parseTaskPatch(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_body", issues: parsed.error.issues }, { status: 400 });
  }

  const db = getDb(c.env.DB);
  const before = (await currentRow(db, "task", id)) as TaskRow | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return Response.json({ error: "not_found" }, { status: 404 });
  if (!(await can(db, current, before.groupId, "task.edit"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (
    parsed.data.groupId !== undefined &&
    parsed.data.groupId !== before.groupId &&
    !(await can(db, current, parsed.data.groupId, "task.edit"))
  ) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const beforeIds = new Set(before.assigneeIds ?? []);
  const { labels, assigneeIds: nextIds, assigneeSelectors, ...rest } = parsed.data;
  const nextAssigneeIds = [...new Set(nextIds ?? before.assigneeIds ?? [])];
  const nextSelectors = [...new Set(assigneeSelectors ?? selectorsOf(before))];
  const targetGroupId = parsed.data.groupId ?? before.groupId;
  if (!targetGroupId) return Response.json({ error: "group_required" }, { status: 400 });
  const groupChanged = parsed.data.groupId !== undefined && parsed.data.groupId !== before.groupId;
  const added = nextAssigneeIds.filter((userId) => !beforeIds.has(userId));
  // グループを移すときは、残す担当も含めて全員が移動先の承認済みメンバーか検証する
  // (旧グループのメンバーが残留して通知を受け続けるのを防ぐ)。
  if (!(await validAssignees(db, current, groupChanged ? nextAssigneeIds : added, targetGroupId))) {
    return Response.json({ error: "invalid_assignee" }, { status: 400 });
  }

  const patch = {
    ...rest,
    ...(labels !== undefined ? { labels: JSON.stringify(labels) } : {}),
    ...(assigneeSelectors !== undefined
      ? { assigneeSelectors: JSON.stringify(nextSelectors) }
      : {}),
    updatedAt: new Date(),
    ...(parsed.data.status ? { position: Date.now() } : {}),
    // テナント境界 (org_id) も移動先グループの組織に揃える。
    ...(groupChanged ? { orgId: await groupOrgId(db, targetGroupId) } : {}),
  };

  const [updated] = await db
    .update(tasks)
    .set(patch)
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
    .returning();
  if (!updated) return Response.json({ error: "not_found" }, { status: 404 });

  if (nextIds !== undefined) {
    await db.batch([
      db.delete(taskAssignees).where(eq(taskAssignees.taskId, id)),
      ...(nextAssigneeIds.length > 0
        ? [
            db
              .insert(taskAssignees)
              .values(nextAssigneeIds.map((userId) => ({ taskId: id, userId }))),
          ]
        : []),
    ]);
  }

  await recordAudit(db, current.id, "update", "task", id, before, {
    ...updated,
    assigneeIds: nextAssigneeIds,
    assigneeSelectors: nextSelectors,
  });
  await broadcast(c.env, { entity: "task", id, action: "update", groupId: updated.groupId });

  try {
    for (const userId of nextAssigneeIds) {
      if (userId === current.id) continue;
      if (!beforeIds.has(userId)) {
        await notify(db, c.env, userId, "task_assigned", {
          taskId: updated.id,
          title: updated.title,
          groupId: updated.groupId,
        });
      } else if (before.dueDate !== updated.dueDate) {
        await notify(db, c.env, userId, "task_due_changed", {
          taskId: updated.id,
          title: updated.title,
          dueDate: updated.dueDate,
          groupId: updated.groupId,
        });
      }
    }
  } catch {
    // 通知失敗で更新を失敗させない
  }

  // 状態変更をトリガーにした自動化。優先度・ラベル・担当だけを変える。
  let finalRow = updated;
  let finalAssigneeIds = nextAssigneeIds;
  if (before.status !== updated.status) {
    const automated = await applyTaskAutomations(db, c.env, current.id, id, {
      type: "task.status_changed",
      to: updated.status,
    });
    if (automated?.changed) {
      finalRow = automated.task;
      finalAssigneeIds = automated.assigneeIds;
    }
  }

  // 繰り返しタスクは完了時に次回分を作る (自動化適用後の内容を引き継ぐ)。
  if (before.status !== "done" && finalRow.status === "done") {
    await spawnNextOccurrence(c, current, finalRow);
  }

  const visible = await visibleUserIdSet(db, current);
  const checklist = (await loadChecklistSummaries(db, [id])).get(id) ?? { total: 0, done: 0 };
  const dependencies = (await loadDependencyRefs(db, [id])).get(id) ?? {
    blockedBy: [],
    blocks: [],
  };
  const selectorIds = await expandedSelectorIds(db, finalRow);
  return Response.json({
    task: toTask(finalRow, visible, finalAssigneeIds, selectorIds, checklist, dependencies),
  });
}

taskRoutes.get("/", async (c) =>
  listTasksResponse(c, c.get("user"), parseGroupId(c.req.query("groupId"))),
);

taskRoutes.post("/", async (c) =>
  createTaskResponse(c, c.get("user"), await c.req.json().catch(() => null)),
);

taskRoutes.patch("/:id", async (c) =>
  updateTaskResponse(c, c.get("user"), c.req.param("id"), await c.req.json().catch(() => null)),
);

taskRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "task", id)) as TaskRow | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), before.groupId, "task.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  await db
    .update(tasks)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));

  await recordAudit(db, c.get("user").id, "delete", "task", id, before, null);
  await broadcast(c.env, { entity: "task", id, action: "delete", groupId: before.groupId });
  return c.body(null, 204);
});

/** チェックリストの対象タスクを取得する。閲覧権限は canAccessGroup で確認する。 */
async function checklistTask(c: Context<App>, id: string) {
  const db = getDb(c.env.DB);
  const [task] = await db
    .select({ id: tasks.id, title: tasks.title, groupId: tasks.groupId, orgId: tasks.orgId })
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
    .limit(1);
  return { db, task };
}

taskRoutes.get("/:id/checklist", async (c) => {
  const { db, task } = await checklistTask(c, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (task.groupId) {
    if (!(await canAccessGroup(db, c.get("user"), task.groupId))) {
      return c.json({ error: "forbidden" }, 403);
    }
  } else {
    // グループに属さない旧データは誰にも開かせない。
    return c.json({ error: "forbidden" }, 403);
  }
  const items = await db
    .select()
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, task.id))
    .orderBy(asc(taskChecklistItems.position));
  return c.json({ items });
});

taskRoutes.post("/:id/checklist", async (c) => {
  const parsed = checklistInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const { db, task } = await checklistTask(c, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), task.groupId, "task.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const [last] = await db
    .select({ position: taskChecklistItems.position })
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, task.id))
    .orderBy(desc(taskChecklistItems.position))
    .limit(1);
  const [created] = await db
    .insert(taskChecklistItems)
    .values({
      id: crypto.randomUUID(),
      taskId: task.id,
      text: parsed.data.text,
      done: false,
      position: (last?.position ?? 0) + 1,
      createdAt: new Date(),
    })
    .returning();
  if (!created) return c.json({ error: "internal_error" }, 500);

  await recordAudit(db, c.get("user").id, "create", "checklist", created.id, null, created);
  await broadcast(c.env, { entity: "task", id: task.id, action: "update", groupId: task.groupId });
  return c.json({ item: created }, 201);
});

taskRoutes.patch("/:id/checklist/:itemId", async (c) => {
  const parsed = checklistPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const { db, task } = await checklistTask(c, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), task.groupId, "task.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const itemId = c.req.param("itemId");
  const [before] = await db
    .select()
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.id, itemId), eq(taskChecklistItems.taskId, task.id)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);

  const [updated] = await db
    .update(taskChecklistItems)
    .set({
      ...(parsed.data.text !== undefined ? { text: parsed.data.text } : {}),
      ...(parsed.data.done !== undefined ? { done: parsed.data.done } : {}),
    })
    .where(eq(taskChecklistItems.id, itemId))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, c.get("user").id, "update", "checklist", itemId, before, updated);
  await broadcast(c.env, { entity: "task", id: task.id, action: "update", groupId: task.groupId });
  return c.json({ item: updated });
});

taskRoutes.delete("/:id/checklist/:itemId", async (c) => {
  const { db, task } = await checklistTask(c, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), task.groupId, "task.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const itemId = c.req.param("itemId");
  const [before] = await db
    .select()
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.id, itemId), eq(taskChecklistItems.taskId, task.id)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);

  await db.delete(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
  await recordAudit(db, c.get("user").id, "delete", "checklist", itemId, before, null);
  await broadcast(c.env, { entity: "task", id: task.id, action: "update", groupId: task.groupId });
  return c.body(null, 204);
});

/** 依存の対象タスク (削除済みを除く)。 */
async function dependencyTask(db: AppDb, id: string) {
  const [task] = await db
    .select({ id: tasks.id, groupId: tasks.groupId, orgId: tasks.orgId })
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
    .limit(1);
  return task;
}

async function dependencyRefs(db: AppDb, taskId: string): Promise<DependencyRefs> {
  return (await loadDependencyRefs(db, [taskId])).get(taskId) ?? { blockedBy: [], blocks: [] };
}

/** 依存を追加する。権限は task.edit。循環は深さ優先で検出して 400 で拒否する。 */
taskRoutes.post("/:id/dependencies", async (c) => {
  const parsed = dependencyInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const task = await dependencyTask(db, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), task.groupId, "task.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const dependsOn = await dependencyTask(db, parsed.data.dependsOnTaskId);
  if (!dependsOn || !inOrg(c.get("orgIds"), dependsOn.orgId)) {
    return c.json({ error: "not_found" }, 404);
  }
  if (dependsOn.id === task.id) {
    return c.json({ error: DEPENDENCY_ERRORS.self.code, message: DEPENDENCY_ERRORS.self.message }, 400);
  }
  if (dependsOn.groupId !== task.groupId) {
    return c.json(
      { error: DEPENDENCY_ERRORS.crossGroup.code, message: DEPENDENCY_ERRORS.crossGroup.message },
      400,
    );
  }
  if (!(await canAccessGroup(db, c.get("user"), dependsOn.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  // ponytail: 循環判定は毎回すべての辺を読む。依存が数万件になったら再帰 CTE に置き換える。
  const edges = await db
    .select({
      taskId: taskDependencies.taskId,
      dependsOnTaskId: taskDependencies.dependsOnTaskId,
    })
    .from(taskDependencies);
  if (createsCycle(edges, task.id, dependsOn.id)) {
    return c.json(
      { error: DEPENDENCY_ERRORS.cycle.code, message: DEPENDENCY_ERRORS.cycle.message },
      400,
    );
  }

  const [created] = await db
    .insert(taskDependencies)
    .values({
      taskId: task.id,
      dependsOnTaskId: dependsOn.id,
      createdAt: new Date(),
      createdBy: c.get("user").id,
    })
    .onConflictDoNothing()
    .returning({ taskId: taskDependencies.taskId });
  if (created) {
    await recordAudit(
      db,
      c.get("user").id,
      "create",
      "dependency",
      `${task.id}:${dependsOn.id}`,
      null,
      { taskId: task.id, dependsOnTaskId: dependsOn.id },
    );
    await broadcast(c.env, { entity: "task", id: task.id, action: "update", groupId: task.groupId });
  }
  return c.json(await dependencyRefs(db, task.id), 201);
});

taskRoutes.delete("/:id/dependencies/:dependsOnTaskId", async (c) => {
  const db = getDb(c.env.DB);
  const task = await dependencyTask(db, c.req.param("id"));
  if (!task || !inOrg(c.get("orgIds"), task.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), task.groupId, "task.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const dependsOnTaskId = c.req.param("dependsOnTaskId");
  const [before] = await db
    .select()
    .from(taskDependencies)
    .where(
      and(
        eq(taskDependencies.taskId, task.id),
        eq(taskDependencies.dependsOnTaskId, dependsOnTaskId),
      ),
    )
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);

  await db
    .delete(taskDependencies)
    .where(
      and(
        eq(taskDependencies.taskId, task.id),
        eq(taskDependencies.dependsOnTaskId, dependsOnTaskId),
      ),
    );
  await recordAudit(
    db,
    c.get("user").id,
    "delete",
    "dependency",
    `${task.id}:${dependsOnTaskId}`,
    before,
    null,
  );
  await broadcast(c.env, { entity: "task", id: task.id, action: "update", groupId: task.groupId });
  return c.json(await dependencyRefs(db, task.id));
});
