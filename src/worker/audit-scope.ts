import { inArray } from "drizzle-orm";
import type { AppDb } from "./db/client";
import {
  attachments,
  automationRules,
  comments,
  decisions,
  events,
  groups,
  savedViews,
  surveyAnalyses,
  surveys,
  taskChecklistItems,
  tasks,
  templates,
} from "./db/schema";

export type AuditRef = { entityType: string; entityId: string };

/** entityId の区切り文字より前を取る (`groupId:userId` 等の複合 ID 用)。 */
function prefixOf(entityId: string) {
  return entityId.split(":")[0] ?? entityId;
}

/**
 * 監査ログ各行の所属グループを解決する。行が消えて解決できない場合は null。
 * 未所属 (null) のログは全体操作 (user / apiToken) か旧データで、
 * 呼び出し側で可視性を判定する。
 */
export async function auditGroupIds(
  db: AppDb,
  refs: AuditRef[],
): Promise<Array<string | null>> {
  const result = new Array<string | null>(refs.length).fill(null);
  const byType = new Map<string, Array<{ index: number; key: string }>>();
  refs.forEach((ref, index) => {
    const type = ref.entityType;
    const key =
      type === "attendance" || type === "dependency" || type === "groupMember" ||
      type === "organizationMember" || type === "organizationRole"
        ? prefixOf(ref.entityId)
        : ref.entityId;
    const list = byType.get(type) ?? [];
    list.push({ index, key });
    byType.set(type, list);
  });

  const collect = async (
    type: string,
    lookup: (db: AppDb, keys: string[]) => Promise<Map<string, string | null>>,
  ) => {
    const list = byType.get(type);
    if (!list) return;
    const map = await lookup(db, list.map((row) => row.key));
    for (const row of list) result[row.index] = map.get(row.key) ?? null;
  };

  const direct = async (
    type: string,
    select: (db2: AppDb, keys: string[]) => Promise<Array<{ id: string; groupId: string | null }>>,
  ) => {
    await collect(type, async (db2, keys) => {
      const rows = await select(db2, [...new Set(keys)]);
      return new Map(rows.map((row) => [row.id, row.groupId]));
    });
  };

  // 対象テーブルの group_id を直接持つ種別。
  await direct("task", (db2, keys) =>
    db2.select({ id: tasks.id, groupId: tasks.groupId }).from(tasks).where(inArray(tasks.id, keys)));
  await direct("decision", (db2, keys) =>
    db2.select({ id: decisions.id, groupId: decisions.groupId }).from(decisions).where(inArray(decisions.id, keys)));
  await direct("event", (db2, keys) =>
    db2.select({ id: events.id, groupId: events.groupId }).from(events).where(inArray(events.id, keys)));
  await direct("attachment", (db2, keys) =>
    db2.select({ id: attachments.id, groupId: attachments.groupId }).from(attachments).where(inArray(attachments.id, keys)));
  await direct("survey", (db2, keys) =>
    db2.select({ id: surveys.id, groupId: surveys.groupId }).from(surveys).where(inArray(surveys.id, keys)));
  await direct("comment", (db2, keys) =>
    db2.select({ id: comments.id, groupId: comments.groupId }).from(comments).where(inArray(comments.id, keys)));
  await direct("template", (db2, keys) =>
    db2.select({ id: templates.id, groupId: templates.groupId }).from(templates).where(inArray(templates.id, keys)));
  await direct("automation", (db2, keys) =>
    db2.select({ id: automationRules.id, groupId: automationRules.groupId }).from(automationRules).where(inArray(automationRules.id, keys)));
  await direct("savedView", (db2, keys) =>
    db2.select({ id: savedViews.id, groupId: savedViews.groupId }).from(savedViews).where(inArray(savedViews.id, keys)));
  // groupId そのもの、または `groupId:userId`。
  await collect("groupMember", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2.select({ id: groups.id }).from(groups).where(inArray(groups.id, unique));
    return new Map(rows.map((row) => [row.id, row.id]));
  });
  await collect("group", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2.select({ id: groups.id }).from(groups).where(inArray(groups.id, unique));
    return new Map(rows.map((row) => [row.id, row.id]));
  });
  // 旧データの permission ログ。グループ ID の場合と複合 ID の場合がある。
  await collect("permission", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2
      .select({ id: groups.id })
      .from(groups)
      .where(inArray(groups.id, [...unique, ...unique.map(prefixOf)]));
    const byId = new Set(rows.map((row) => row.id));
    return new Map(unique.map((key) => [key, byId.has(key) ? key : byId.has(prefixOf(key)) ? prefixOf(key) : null]));
  });
  // 出欠は `eventId:userId`。
  await collect("attendance", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2
      .select({ id: events.id, groupId: events.groupId })
      .from(events)
      .where(inArray(events.id, unique));
    return new Map(rows.map((row) => [row.id, row.groupId]));
  });
  // チェックリストは task 経由。
  await collect("checklist", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2
      .select({ id: taskChecklistItems.id, taskId: taskChecklistItems.taskId })
      .from(taskChecklistItems)
      .where(inArray(taskChecklistItems.id, unique));
    const taskIds = [...new Set(rows.map((row) => row.taskId))];
    const taskRows = taskIds.length
      ? await db2
          .select({ id: tasks.id, groupId: tasks.groupId })
          .from(tasks)
          .where(inArray(tasks.id, taskIds))
      : [];
    const taskGroup = new Map(taskRows.map((row) => [row.id, row.groupId]));
    return new Map(rows.map((row) => [row.id, row.taskId ? taskGroup.get(row.taskId) ?? null : null]));
  });
  // アンケートまとめは survey 経由。
  await collect("surveyAnalysis", async (db2, keys) => {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return new Map();
    const rows = await db2
      .select({ id: surveyAnalyses.id, surveyId: surveyAnalyses.surveyId })
      .from(surveyAnalyses)
      .where(inArray(surveyAnalyses.id, unique));
    const surveyIds = [...new Set(rows.map((row) => row.surveyId))];
    const surveyRows = surveyIds.length
      ? await db2
          .select({ id: surveys.id, groupId: surveys.groupId })
          .from(surveys)
          .where(inArray(surveys.id, surveyIds))
      : [];
    const surveyGroup = new Map(surveyRows.map((row) => [row.id, row.groupId]));
    return new Map(rows.map((row) => [row.id, row.surveyId ? surveyGroup.get(row.surveyId) ?? null : null]));
  });
  // 内部組織 (1 グループ 1 組織) は orgId から引く。
  const orgTypes = ["organization", "organizationMember", "organizationRole"];
  for (const type of orgTypes) {
    await collect(type, async (db2, keys) => {
      const unique = [...new Set(keys)];
      if (unique.length === 0) return new Map();
      const rows = await db2
        .select({ orgId: groups.orgId, id: groups.id })
        .from(groups)
        .where(inArray(groups.orgId, unique));
      return new Map(rows.map((row) => [row.orgId, row.id]));
    });
  }
  return result;
}
