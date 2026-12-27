import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import {
  attachments,
  attendance,
  automationRules,
  commentReactions,
  comments,
  decisions,
  events,
  fileChunks,
  groupMemberLevels,
  groupMembers,
  groups,
  minutes,
  organizations,
  searchCache,
  surveyAnalyses,
  surveyFeedback,
  surveys,
  taskAssignees,
  taskChecklistItems,
  taskDependencies,
  tasks,
  templates,
} from "./db/schema";
import { broadcast } from "./realtime";
import type { App } from "./types";
import type { WithdrawalMode } from "./validation";

type Env = App["Bindings"];
type Db = ReturnType<typeof getDb>;

export type WithdrawalSummary = {
  mode: WithdrawalMode;
  /** 所属していた全グループと、グループ自体を削除したか。 */
  groups: { groupId: string; deletedGroup: boolean }[];
  /** R2 削除に失敗したキー (退会自体は成功扱い)。 */
  r2FailedKeys: string[];
};

/**
 * R2 オブジェクトの削除は best-effort。失敗しても退会処理は続行し、
 * 失敗したキーはログに残して summary で返す (後から掃除できるようにするため)。
 */
async function deleteR2Keys(env: Env, keys: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const key of new Set(keys)) {
    if (!key) continue;
    try {
      await env.FILES.delete(key);
    } catch (error) {
      failed.push(key);
      console.error(
        JSON.stringify({ event: "withdrawal_r2_delete_failed", key, message: String(error) }),
      );
    }
  }
  return failed;
}

/** 自分が作成したコンテンツの削除対象 ID 一覧と R2 キーを集める。 */
async function collectOwnR2Keys(db: Db, userId: string): Promise<string[]> {
  const rows = await db.batch([
    db.select({ r2Key: attachments.r2Key }).from(attachments).where(eq(attachments.uploadedBy, userId)),
    db.select({ r2Key: surveys.r2Key }).from(surveys).where(eq(surveys.createdBy, userId)),
    db
      .select({ r2Key: minutes.sourceFileKey })
      .from(minutes)
      .where(and(eq(minutes.createdBy, userId), isNotNull(minutes.sourceFileKey))),
  ]);
  return rows.flat().map((row) => String(row.r2Key));
}

/**
 * 自分が作成者列に乗っているコンテンツを全グループから物理削除する。
 * 他人が作成したものには一切触れない。子テーブルから先に消す順序で進める
 * (外部キー制約が有効な環境でも失敗しないようにするため)。
 */
async function deleteOwnContent(db: Db, userId: string): Promise<Set<string>> {
  const mySurveyIds = db.select({ id: surveys.id }).from(surveys).where(eq(surveys.createdBy, userId));
  const myAttachmentIds = db
    .select({ id: attachments.id })
    .from(attachments)
    .where(eq(attachments.uploadedBy, userId));
  const myEventIds = db.select({ id: events.id }).from(events).where(eq(events.createdBy, userId));
  const myTaskIds = db.select({ id: tasks.id }).from(tasks).where(eq(tasks.createdBy, userId));
  const myCommentIds = db.select({ id: comments.id }).from(comments).where(eq(comments.createdBy, userId));

  // 監査ログのグループ単位記録のため、削除対象があったグループを先に控える。
  const touchedRows = await db.batch([
    db.select({ groupId: tasks.groupId }).from(tasks).where(eq(tasks.createdBy, userId)),
    db.select({ groupId: decisions.groupId }).from(decisions).where(eq(decisions.createdBy, userId)),
    db.select({ groupId: events.groupId }).from(events).where(eq(events.createdBy, userId)),
    db.select({ groupId: minutes.groupId }).from(minutes).where(eq(minutes.createdBy, userId)),
    db.select({ groupId: attachments.groupId }).from(attachments).where(eq(attachments.uploadedBy, userId)),
    db.select({ groupId: surveys.groupId }).from(surveys).where(eq(surveys.createdBy, userId)),
    db.select({ groupId: comments.groupId }).from(comments).where(eq(comments.createdBy, userId)),
    db.select({ groupId: templates.groupId }).from(templates).where(eq(templates.createdBy, userId)),
    db.select({ groupId: automationRules.groupId }).from(automationRules).where(eq(automationRules.createdBy, userId)),
  ]);
  const groupIds = new Set(
    touchedRows.flat().map((row) => row.groupId).filter((id): id is string => id !== null),
  );

  await db.batch([
    db
      .delete(surveyFeedback)
      .where(or(eq(surveyFeedback.createdBy, userId), inArray(surveyFeedback.surveyId, mySurveyIds))),
    db
      .delete(surveyAnalyses)
      .where(or(eq(surveyAnalyses.createdBy, userId), inArray(surveyAnalyses.surveyId, mySurveyIds))),
    db.delete(surveys).where(eq(surveys.createdBy, userId)),
    db.delete(fileChunks).where(inArray(fileChunks.fileId, myAttachmentIds)),
    db.delete(attachments).where(eq(attachments.uploadedBy, userId)),
    db.delete(commentReactions).where(inArray(commentReactions.commentId, myCommentIds)),
    db.delete(comments).where(eq(comments.createdBy, userId)),
    db.delete(attendance).where(inArray(attendance.eventId, myEventIds)),
    db.delete(events).where(eq(events.createdBy, userId)),
    db.delete(minutes).where(eq(minutes.createdBy, userId)),
    db
      .delete(taskDependencies)
      .where(or(inArray(taskDependencies.taskId, myTaskIds), eq(taskDependencies.createdBy, userId))),
    db.delete(taskChecklistItems).where(inArray(taskChecklistItems.taskId, myTaskIds)),
    db.delete(taskAssignees).where(inArray(taskAssignees.taskId, myTaskIds)),
    db.delete(tasks).where(eq(tasks.createdBy, userId)),
    db.delete(decisions).where(eq(decisions.createdBy, userId)),
    db.delete(templates).where(eq(templates.createdBy, userId)),
    db.delete(automationRules).where(eq(automationRules.createdBy, userId)),
  ]);
  return groupIds;
}

/** グループのコンテンツを全削除し、グループ行と (孤立したら) 内部組織も消す。 */
async function deleteGroupFully(db: Db, groupId: string): Promise<string[]> {
  const [before] = await db
    .select({ orgId: groups.orgId })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (!before) return [];

  const gTaskIds = db.select({ id: tasks.id }).from(tasks).where(eq(tasks.groupId, groupId));
  const gEventIds = db.select({ id: events.id }).from(events).where(eq(events.groupId, groupId));
  const gCommentIds = db.select({ id: comments.id }).from(comments).where(eq(comments.groupId, groupId));
  const gAttachmentIds = db
    .select({ id: attachments.id })
    .from(attachments)
    .where(eq(attachments.groupId, groupId));
  const gSurveyIds = db.select({ id: surveys.id }).from(surveys).where(eq(surveys.groupId, groupId));

  const r2Rows = await db.batch([
    db.select({ r2Key: attachments.r2Key }).from(attachments).where(eq(attachments.groupId, groupId)),
    db.select({ r2Key: surveys.r2Key }).from(surveys).where(eq(surveys.groupId, groupId)),
    db
      .select({ r2Key: minutes.sourceFileKey })
      .from(minutes)
      .where(and(eq(minutes.groupId, groupId), isNotNull(minutes.sourceFileKey))),
  ]);
  const r2Keys = r2Rows.flat().map((row) => String(row.r2Key));

  await db.batch([
    db.delete(surveyFeedback).where(inArray(surveyFeedback.surveyId, gSurveyIds)),
    db.delete(surveyAnalyses).where(inArray(surveyAnalyses.surveyId, gSurveyIds)),
    db.delete(surveys).where(eq(surveys.groupId, groupId)),
    db.delete(fileChunks).where(eq(fileChunks.groupId, groupId)),
    db.delete(attachments).where(eq(attachments.groupId, groupId)),
    db.delete(commentReactions).where(inArray(commentReactions.commentId, gCommentIds)),
    db.delete(comments).where(eq(comments.groupId, groupId)),
    db.delete(attendance).where(inArray(attendance.eventId, gEventIds)),
    db.delete(events).where(eq(events.groupId, groupId)),
    db.delete(minutes).where(eq(minutes.groupId, groupId)),
    db.delete(taskDependencies).where(inArray(taskDependencies.taskId, gTaskIds)),
    db.delete(taskChecklistItems).where(inArray(taskChecklistItems.taskId, gTaskIds)),
    db.delete(taskAssignees).where(inArray(taskAssignees.taskId, gTaskIds)),
    db.delete(tasks).where(eq(tasks.groupId, groupId)),
    db.delete(decisions).where(eq(decisions.groupId, groupId)),
    db.delete(templates).where(eq(templates.groupId, groupId)),
    db.delete(automationRules).where(eq(automationRules.groupId, groupId)),
    db.delete(searchCache).where(eq(searchCache.groupId, groupId)),
    db.delete(groupMemberLevels).where(eq(groupMemberLevels.groupId, groupId)),
    db.delete(groupMembers).where(eq(groupMembers.groupId, groupId)),
    db.delete(groups).where(eq(groups.id, groupId)),
  ]);

  // 内部組織は 1 グループ 1 組織。他に同じ組織のグループがあれば残す (groups.ts の削除と同じ方針)。
  const [sibling] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.orgId, before.orgId))
    .limit(1);
  if (!sibling) {
    await db.delete(organizations).where(eq(organizations.id, before.orgId));
  }
  return r2Keys;
}

/** 自分が唯一のメンバー (承認待ち含む) のグループ。 */
async function soleMemberGroupIds(db: Db, userId: string): Promise<string[]> {
  const memberships = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, userId));
  const result: string[] = [];
  for (const { groupId } of memberships) {
    const [row] = await db
      .select({ n: sql<number>`count(*)` })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.userId, userId)));
    if (Number(row?.n ?? 0) === 0) result.push(groupId);
  }
  return result;
}

/** 自分が唯一のアクティブ manage のグループ (自分が manage で他に manage がいない)。 */
async function soleManagerGroupIds(db: Db, userId: string): Promise<string[]> {
  const managed = await db
    .select({ groupId: groupMemberLevels.groupId })
    .from(groupMemberLevels)
    .innerJoin(
      groupMembers,
      and(
        eq(groupMembers.groupId, groupMemberLevels.groupId),
        eq(groupMembers.userId, groupMemberLevels.userId),
      ),
    )
    .where(
      and(
        eq(groupMemberLevels.userId, userId),
        eq(groupMemberLevels.level, "manage"),
        eq(groupMembers.status, "active"),
      ),
    );
  const result: string[] = [];
  for (const { groupId } of managed) {
    const [row] = await db
      .select({ n: sql<number>`count(*)` })
      .from(groupMemberLevels)
      .innerJoin(
        groupMembers,
        and(
          eq(groupMembers.groupId, groupMemberLevels.groupId),
          eq(groupMembers.userId, groupMemberLevels.userId),
        ),
      )
      .where(
        and(
          eq(groupMemberLevels.groupId, groupId),
          eq(groupMemberLevels.level, "manage"),
          eq(groupMembers.status, "active"),
          ne(groupMemberLevels.userId, userId),
        ),
      );
    if (Number(row?.n ?? 0) === 0) result.push(groupId);
  }
  return result;
}

/**
 * 退会に伴うコンテンツ削除。クライアントが指定できるのは mode の enum だけで、
 * 対象はサーバー側で「本人の作成物」と「唯一メンバー/唯一管理者のグループ」に限定する。
 * メンバー除去より前に呼び、broadcast もここで済ませる。
 */
export async function applyWithdrawal(
  db: Db,
  env: Env,
  userId: string,
  mode: WithdrawalMode,
): Promise<WithdrawalSummary> {
  if (mode === "keep") return { mode, groups: [], r2FailedKeys: [] };

  const r2Keys: string[] = [];
  const affectedGroups = new Set<string>();
  const deletedGroupIds = new Set<string>();

  // 所属していたグループはグループ削除でメンバー行が消えるため、先に控える。
  const memberships = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, userId));

  // delete_own: 自分の作成物を全所属グループから削除。他人の作成物は触らない。
  // R2 キーは行を消す前に控える。delete_groups は surviving グループの自分の作成物を残す。
  if (mode === "delete_own") {
    r2Keys.push(...(await collectOwnR2Keys(db, userId)));
    const ownGroups = await deleteOwnContent(db, userId);
    for (const groupId of ownGroups) affectedGroups.add(groupId);
  }

  // グループ自体の削除: delete_own では唯一メンバーのグループ、
  // delete_groups では唯一管理者のグループ (既存の manage 権限と同じ範囲)。
  const fullDeleteIds =
    mode === "delete_groups"
      ? await soleManagerGroupIds(db, userId)
      : await soleMemberGroupIds(db, userId);
  for (const groupId of fullDeleteIds) {
    r2Keys.push(...(await deleteGroupFully(db, groupId)));
    affectedGroups.add(groupId);
    deletedGroupIds.add(groupId);
  }

  // 監査ログはグループ単位で残す。個人情報 (名前・メール等) は書かない。
  // 監査ログ自体は退会後も削除しない。
  for (const groupId of affectedGroups) {
    await recordAudit(db, userId, "delete", "group", groupId, null, {
      withdrawal: mode,
      deletedGroup: deletedGroupIds.has(groupId),
    });
  }

  // メンバー除去の前に通知する (呼び出し元がこの後メンバー行を消す)。
  for (const { groupId } of memberships) {
    await broadcast(env, {
      entity: "groupMember",
      id: `${groupId}:${userId}`,
      action: "delete",
    });
    if (deletedGroupIds.has(groupId)) {
      await broadcast(env, { entity: "group", id: groupId, action: "delete" });
    }
  }

  const r2FailedKeys = await deleteR2Keys(env, r2Keys);
  return {
    mode,
    groups: memberships.map(({ groupId }) => ({ groupId, deletedGroup: deletedGroupIds.has(groupId) })),
    r2FailedKeys,
  };
}
