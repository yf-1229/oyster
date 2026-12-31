import { and, asc, eq, isNull } from "drizzle-orm";
import type {
  AutomationAction,
  AutomationConditions,
  AutomationRule,
  AutomationTrigger,
} from "../shared/automation";
import { PRIORITIES, TASK_STATUSES, type Priority, type TaskStatus } from "../shared/tasks";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import { automationRules, groupMembers, taskAssignees, tasks } from "./db/schema";
import { notify } from "./notify";
import { broadcast } from "./realtime";
import type { Bindings } from "./types";

type Db = ReturnType<typeof getDb>;
type RuleRow = typeof automationRules.$inferSelect;
type TaskRow = typeof tasks.$inferSelect;

function parseConditions(value: unknown): AutomationConditions | undefined {
  if (!value || typeof value !== "object") return undefined;
  const config = value as Record<string, unknown>;
  const conditions: AutomationConditions = {};
  if (typeof config.label === "string" && config.label.trim()) {
    conditions.label = config.label.trim();
  }
  if (typeof config.assigneeId === "string" && config.assigneeId.trim()) {
    conditions.assigneeId = config.assigneeId.trim();
  }
  if (PRIORITIES.includes(config.priority as Priority)) {
    conditions.priority = config.priority as Priority;
  }
  return Object.keys(conditions).length > 0 ? conditions : undefined;
}

export function parseTrigger(type: string, configJson: string): AutomationTrigger {
  let config: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(configJson);
    if (parsed && typeof parsed === "object") config = parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  const conditions = parseConditions(config.conditions);
  if (type === "task.status_changed") {
    const to = TASK_STATUSES.includes(config.to as TaskStatus)
      ? (config.to as TaskStatus)
      : "doing";
    return { type: "task.status_changed", to, ...(conditions ? { conditions } : {}) };
  }
  return { type: "task.created", ...(conditions ? { conditions } : {}) };
}

export function parseActions(value: string): AutomationAction[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): AutomationAction[] => {
      if (!item || typeof item !== "object") return [];
      const action = item as Record<string, unknown>;
      if (action.type === "set_priority" && PRIORITIES.includes(action.value as Priority)) {
        return [{ type: "set_priority", value: action.value as Priority }];
      }
      if (
        action.type === "add_label" &&
        typeof action.value === "string" &&
        action.value.trim()
      ) {
        return [{ type: "add_label", value: action.value.trim() }];
      }
      if (
        action.type === "assign_user" &&
        typeof action.userId === "string" &&
        action.userId.trim()
      ) {
        return [{ type: "assign_user", userId: action.userId.trim() }];
      }
      return [];
    });
  } catch {
    return [];
  }
}

export function toAutomationRule(row: RuleRow): AutomationRule {
  return {
    id: row.id,
    groupId: row.groupId,
    name: row.name,
    enabled: row.enabled,
    trigger: parseTrigger(row.triggerType, row.triggerConfig),
    actions: parseActions(row.actions),
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function matchesTrigger(rule: AutomationTrigger, event: AutomationTrigger): boolean {
  if (rule.type !== event.type) return false;
  if (rule.type === "task.status_changed" && event.type === "task.status_changed") {
    return rule.to === event.to;
  }
  return true;
}

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export type AutomationTaskState = {
  priority: Priority;
  labels: string[];
  assigneeIds: string[];
};

export type AutomationPlan = {
  /** 一致したルール (position 昇順)。 */
  rules: AutomationRule[];
  priority: Priority;
  labels: string[];
  assigneeIds: string[];
  addedAssignees: string[];
  changed: boolean;
};

/** 条件は複数指定で AND。未指定は常に一致 (既存ルールの上位互換)。 */
export function matchesConditions(
  conditions: AutomationConditions | undefined,
  task: AutomationTaskState,
): boolean {
  if (!conditions) return true;
  if (conditions.priority && task.priority !== conditions.priority) return false;
  if (conditions.label && !task.labels.includes(conditions.label)) return false;
  if (conditions.assigneeId && !task.assigneeIds.includes(conditions.assigneeId)) return false;
  return true;
}

/**
 * 一致したルールを position 昇順に適用する。同一フィールドへの複数アクションは
 * 後勝ち (set_priority)、ラベル・担当は加算。
 */
export function planAutomationActions(
  candidates: AutomationRule[],
  event: AutomationTrigger,
  state: AutomationTaskState,
): AutomationPlan {
  const rules = candidates
    .filter(
      (rule) =>
        matchesTrigger(rule.trigger, event) && matchesConditions(rule.trigger.conditions, state),
    )
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));

  let priority = state.priority;
  const labels = [...state.labels];
  const assigneeIds = new Set(state.assigneeIds);
  const addedAssignees: string[] = [];

  for (const rule of rules) {
    for (const action of rule.actions) {
      if (action.type === "set_priority") {
        priority = action.value;
      } else if (action.type === "add_label") {
        if (!labels.includes(action.value)) labels.push(action.value);
      } else if (!assigneeIds.has(action.userId)) {
        assigneeIds.add(action.userId);
        addedAssignees.push(action.userId);
      }
    }
  }

  return {
    rules,
    priority,
    labels,
    assigneeIds: [...assigneeIds],
    addedAssignees,
    changed:
      priority !== state.priority ||
      labels.length !== state.labels.length ||
      addedAssignees.length > 0,
  };
}

export type AutomationApplyResult = {
  changed: boolean;
  task: TaskRow;
  assigneeIds: string[];
};

/**
 * タスク作成・状態変更のあとに、グループの自動化ルールを適用する。
 * ルールのアクションは優先度・ラベル・担当者だけに限定し、状態変更は行わない
 * (無限ループ防止)。
 */
export async function applyTaskAutomations(
  db: Db,
  env: Bindings,
  actorId: string,
  taskId: string,
  event: AutomationTrigger,
): Promise<AutomationApplyResult | null> {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)))
    .limit(1);
  if (!task || !task.groupId) return null;

  const rows = await db
    .select()
    .from(automationRules)
    .where(
      and(
        eq(automationRules.groupId, task.groupId),
        eq(automationRules.enabled, true),
        isNull(automationRules.deletedAt),
      ),
    )
    .orderBy(asc(automationRules.position), asc(automationRules.createdAt));
  const assigneeRows = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, taskId));
  const plan = planAutomationActions(rows.map(toAutomationRule), event, {
    priority: task.priority,
    labels: parseLabels(task.labels),
    assigneeIds: assigneeRows.map((row) => row.userId),
  });
  if (plan.rules.length === 0) {
    return { changed: false, task, assigneeIds: plan.assigneeIds };
  }

  // ルール作成後に脱退・承認待ちになったユーザーを担当に復活させない
  // (通知でタスクのタイトルが外へ漏れるのを防ぐ)。適用のたびに現在の所属で検証する。
  const activeMemberRows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, task.groupId), eq(groupMembers.status, "active")));
  const activeMembers = new Set(activeMemberRows.map((row) => row.userId));
  const dropped = new Set(plan.addedAssignees.filter((id) => !activeMembers.has(id)));
  const addedAssignees = plan.addedAssignees.filter((id) => activeMembers.has(id));

  for (const rule of plan.rules) {
    await recordAudit(db, actorId, "apply", "automation", rule.id, null, {
      taskId,
      trigger: event,
      ruleId: rule.id,
      ruleName: rule.name,
      position: rule.position,
      conditions: rule.trigger.conditions ?? null,
      actions: rule.actions,
    });
  }

  if (plan.changed) {
    await db
      .update(tasks)
      .set({
        priority: plan.priority,
        labels: JSON.stringify(plan.labels),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId));
  }

  if (addedAssignees.length > 0) {
    await db
      .insert(taskAssignees)
      .values(addedAssignees.map((userId) => ({ taskId, userId })))
      .onConflictDoNothing();
  }

  const [updated] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (plan.changed) {
    await broadcast(env, { entity: "task", id: taskId, action: "update", groupId: task.groupId });
    try {
      for (const userId of addedAssignees) {
        if (userId === actorId) continue;
        await notify(db, env, userId, "task_assigned", {
          taskId,
          title: updated?.title ?? task.title,
          groupId: task.groupId,
          automated: true,
        });
      }
    } catch {
      // 通知失敗で自動化を失敗させない
    }
  }

  return {
    changed: plan.changed,
    task: updated ?? task,
    assigneeIds: plan.assigneeIds.filter((id) => !dropped.has(id)),
  };
}
