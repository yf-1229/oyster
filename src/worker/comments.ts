import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  commentPreview,
  commentTargetUrl,
  mentionIds,
  summarizeReactions,
  type Comment,
  type CommentTargetType,
} from "../shared/comments";
import type { SessionUser } from "../shared/tasks";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import {
  attachments,
  commentReactions,
  comments,
  decisions,
  groupMembers,
  minutes,
  taskAssignees,
  tasks,
  user,
} from "./db/schema";
import { groupMemberSummaries } from "./groups";
import { notify } from "./notify";
import { can } from "./permissions";
import { broadcast } from "./realtime";
import type { Bindings } from "./types";

type Db = ReturnType<typeof getDb>;

export type CommentTarget = {
  targetType: CommentTargetType;
  targetId: string;
  groupId: string | null;
  orgId: string;
  title: string;
  /** コメント時に通知する対象 (作成者・担当者)。メンションは別途解決する。 */
  notifyUserIds: string[];
};

/** コメント対象の存在・グループ・通知先を解決する。削除済みは対象外。 */
export async function resolveCommentTarget(
  db: Db,
  targetType: CommentTargetType,
  targetId: string,
): Promise<CommentTarget | null> {
  if (targetType === "task") {
    const [row] = await db
      .select({ id: tasks.id, title: tasks.title, groupId: tasks.groupId, orgId: tasks.orgId, createdBy: tasks.createdBy })
      .from(tasks)
      .where(and(eq(tasks.id, targetId), isNull(tasks.deletedAt)))
      .limit(1);
    if (!row) return null;
    const assignees = await db
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, targetId));
    return {
      targetType,
      targetId,
      groupId: row.groupId,
      orgId: row.orgId,
      title: row.title,
      notifyUserIds: [...new Set([row.createdBy, ...assignees.map((item) => item.userId)])],
    };
  }

  if (targetType === "decision") {
    const [row] = await db
      .select({
        id: decisions.id,
        title: decisions.title,
        groupId: decisions.groupId,
        orgId: decisions.orgId,
        createdBy: decisions.createdBy,
      })
      .from(decisions)
      .where(and(eq(decisions.id, targetId), isNull(decisions.deletedAt)))
      .limit(1);
    if (!row) return null;
    return {
      targetType,
      targetId,
      groupId: row.groupId,
      orgId: row.orgId,
      title: row.title,
      notifyUserIds: [row.createdBy],
    };
  }

  if (targetType === "minute") {
    const [row] = await db
      .select({
        id: minutes.id,
        title: minutes.title,
        groupId: minutes.groupId,
        orgId: minutes.orgId,
        createdBy: minutes.createdBy,
      })
      .from(minutes)
      .where(and(eq(minutes.id, targetId), isNull(minutes.deletedAt)))
      .limit(1);
    if (!row) return null;
    return {
      targetType,
      targetId,
      groupId: row.groupId,
      orgId: row.orgId,
      title: row.title,
      notifyUserIds: [row.createdBy],
    };
  }

  const [row] = await db
    .select({
      id: attachments.id,
      title: attachments.filename,
      groupId: attachments.groupId,
      orgId: attachments.orgId,
      uploadedBy: attachments.uploadedBy,
    })
    .from(attachments)
    .where(and(eq(attachments.id, targetId), isNull(attachments.deletedAt)))
    .limit(1);
  if (!row) return null;
  return {
    targetType,
    targetId,
    groupId: row.groupId,
    orgId: row.orgId,
    title: row.title,
    notifyUserIds: [row.uploadedBy],
  };
}

function parseMentions(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function reactionsFor(db: Db, commentIds: string[]) {
  const map = new Map<string, Array<{ emoji: string; userId: string }>>();
  if (commentIds.length === 0) return map;
  for (let index = 0; index < commentIds.length; index += 100) {
    const rows = await db
      .select({
        commentId: commentReactions.commentId,
        emoji: commentReactions.emoji,
        userId: commentReactions.userId,
      })
      .from(commentReactions)
      .where(inArray(commentReactions.commentId, commentIds.slice(index, index + 100)));
    for (const row of rows) {
      const list = map.get(row.commentId) ?? [];
      list.push({ emoji: row.emoji, userId: row.userId });
      map.set(row.commentId, list);
    }
  }
  return map;
}

/** 対象に付いたコメントを、リアクションと権限つきで返す。 */
export async function listCommentThread(
  db: Db,
  viewer: SessionUser,
  target: CommentTarget,
  members?: Array<{ id: string; name: string }>,
): Promise<{ comments: Comment[]; members: Array<{ id: string; name: string }> }> {
  const rows = await db
    .select({
      id: comments.id,
      targetType: comments.targetType,
      targetId: comments.targetId,
      groupId: comments.groupId,
      body: comments.body,
      mentions: comments.mentions,
      createdBy: comments.createdBy,
      createdAt: comments.createdAt,
      updatedAt: comments.updatedAt,
      authorName: user.name,
      authorImage: user.image,
    })
    .from(comments)
    .leftJoin(user, eq(user.id, comments.createdBy))
    .where(
      and(
        eq(comments.targetType, target.targetType),
        eq(comments.targetId, target.targetId),
        isNull(comments.deletedAt),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const reactions = await reactionsFor(
    db,
    rows.map((row) => row.id),
  );
  const canDeleteOthers = await can(db, viewer, target.groupId, "comment.delete");

  const list: Comment[] = rows.map((row) => ({
    id: row.id,
    targetType: row.targetType,
    targetId: row.targetId,
    groupId: row.groupId,
    body: row.body,
    mentions: parseMentions(row.mentions),
    author: row.authorName
      ? { id: row.createdBy, name: row.authorName, image: row.authorImage ?? null }
      : null,
    reactions: summarizeReactions(reactions.get(row.id) ?? [], viewer.id),
    canDelete: row.createdBy === viewer.id || canDeleteOthers,
    canEdit: row.createdBy === viewer.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));

  return {
    comments: list,
    members:
      members ??
      (target.groupId ? ((await groupMemberSummaries(db, viewer, target.groupId)) ?? []) : []),
  };
}

/** コメント1件のリアクションだけを集計して返す。 */
export async function commentReactionsFor(
  db: Db,
  commentId: string,
  viewerId: string,
): Promise<Array<{ emoji: string; count: number; mine: boolean }>> {
  const rows = await db
    .select({ emoji: commentReactions.emoji, userId: commentReactions.userId })
    .from(commentReactions)
    .where(eq(commentReactions.commentId, commentId));
  return summarizeReactions(rows, viewerId);
}

/** コメント通知の宛先を決める。メンション優先、次に作成者・担当者。 */
export function commentRecipients(
  target: CommentTarget,
  body: string,
  members: Array<{ id: string; name: string }>,
  authorId: string,
): { mentions: string[]; watchers: string[] } {
  const mentions = mentionIds(body, members).filter((id) => id !== authorId);
  const mentionSet = new Set(mentions);
  const watchers = [...new Set(target.notifyUserIds)].filter(
    (id) => id !== authorId && !mentionSet.has(id),
  );
  return { mentions, watchers };
}

/**
 * 通知先 (作成者・担当者) のうち、今も対象グループの承認済みメンバーで
 * 有効なアカウントだけを残す。脱退済みの作成者にコメントのプレビューが
 * 通知で流れ続けるのを防ぐ。
 */
export async function filterActiveWatchers(
  db: Db,
  groupId: string | null,
  userIds: string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const ids = [...new Set(userIds)];
  const accounts = await db
    .select({ id: user.id, status: user.status })
    .from(user)
    .where(inArray(user.id, ids));
  const accountById = new Map(accounts.map((row) => [row.id, row]));
  const memberRows = groupId
    ? await db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, groupId),
            inArray(groupMembers.userId, ids),
            eq(groupMembers.status, "active"),
          ),
        )
    : [];
  const memberIds = new Set(memberRows.map((row) => row.userId));
  return ids.filter((id) => {
    const account = accountById.get(id);
    if (!account || account.status !== "active") return false;
    return memberIds.has(id);
  });
}

/** コメント投稿の通知。通知失敗で本体を失敗させない。 */
export async function notifyComment(
  db: Db,
  env: Bindings,
  author: SessionUser,
  target: CommentTarget,
  commentId: string,
  body: string,
  mentions: string[],
  watchers: string[],
) {
  const url = commentTargetUrl(target.targetType, target.targetId, target.groupId);
  const payload = {
    commentId,
    targetType: target.targetType,
    targetId: target.targetId,
    groupId: target.groupId,
    title: target.title,
    preview: commentPreview(body),
    authorName: author.name,
    url,
  };
  try {
    for (const userId of mentions) {
      await notify(db, env, userId, "comment_mention", payload);
    }
    for (const userId of watchers) {
      await notify(db, env, userId, "comment_posted", payload);
    }
  } catch {
    // 通知失敗でコメント投稿を失敗させない
  }
}

/** コメント書き込みを監査ログに残す。 */
export function auditComment(
  db: Db,
  actorId: string,
  action: string,
  commentId: string,
  before: unknown,
  after: unknown,
) {
  return recordAudit(db, actorId, action, "comment", commentId, before, after);
}

export async function broadcastComment(
  env: Bindings,
  groupId: string | null,
  id: string,
  action: "create" | "update" | "delete",
) {
  // groupId=null (グループに属さない対象) はどのグループにも属さないため配信しない。
  await broadcast(env, { entity: "comment", id, action, groupId });
}

/** グループメンバーをメンション候補として取得する (権限が無ければ空)。 */
export async function mentionCandidates(
  db: Db,
  viewer: SessionUser,
  groupId: string | null,
): Promise<Array<{ id: string; name: string }>> {
  if (!groupId) return [];
  return (await groupMemberSummaries(db, viewer, groupId)) ?? [];
}
