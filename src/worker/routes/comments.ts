import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { canAccessGroup, inOrg } from "../groups";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import type { App } from "../types";
import { commentPatch, commentTargetInput, reactionInput, commentInput } from "../validation";
import {
  auditComment,
  broadcastComment,
  commentReactionsFor,
  commentRecipients,
  filterActiveWatchers,
  listCommentThread,
  mentionCandidates,
  notifyComment,
  resolveCommentTarget,
} from "../comments";
import { getDb, type AppDb } from "../db/client";
import { commentReactions, comments } from "../db/schema";

export const commentRoutes = new Hono<App>();

commentRoutes.use("*", requireUser);

type Db = ReturnType<typeof getDb>;

/** グループに紐づく対象だけが読める。グループ外の旧データは誰にも読めない。 */
async function canReadTarget(
  db: Db,
  user: App["Variables"]["user"],
  groupId: string | null,
) {
  if (!groupId) return false;
  return canAccessGroup(db, user, groupId);
}

commentRoutes.get("/", async (c) => {
  const parsed = commentTargetInput.safeParse({
    targetType: c.req.query("targetType"),
    targetId: c.req.query("targetId"),
  });
  if (!parsed.success) return c.json({ error: "invalid_query" }, 400);

  const db = getDb(c.env.DB);
  const target = await resolveCommentTarget(db, parsed.data.targetType, parsed.data.targetId);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (!(await canReadTarget(db, c.get("user"), target.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const members = await mentionCandidates(db, c.get("user"), target.groupId);
  const thread = await listCommentThread(db, c.get("user"), target, members);
  return c.json(thread);
});

commentRoutes.post("/", async (c) => {
  const parsed = commentInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const me = c.get("user");
  const target = await resolveCommentTarget(db, parsed.data.targetType, parsed.data.targetId);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (!(await canReadTarget(db, me, target.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await can(db, me, target.groupId, "comment.create"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const members = await mentionCandidates(db, me, target.groupId);
  const { mentions, watchers } = commentRecipients(target, parsed.data.body, members, me.id);
  // 脱退済みの作成者・担当者には通知を送らない (プレビューが外に漏れるため)。
  const activeWatchers = await filterActiveWatchers(db, target.groupId, watchers);
  const id = crypto.randomUUID();
  const now = new Date();
  const [created] = await db
    .insert(comments)
    .values({
      id,
      targetType: target.targetType,
      targetId: target.targetId,
      groupId: target.groupId,
      orgId: target.orgId,
      body: parsed.data.body,
      mentions: JSON.stringify(mentions),
      createdBy: me.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!created) return c.json({ error: "internal_error" }, 500);

  await auditComment(db, me.id, "create", id, null, { ...created, mentions });
  await broadcastComment(c.env, target.groupId, id, "create");
  await notifyComment(db, c.env, me, target, id, parsed.data.body, mentions, activeWatchers);

  const thread = await listCommentThread(db, me, target, members);
  return c.json({ comment: thread.comments.find((item) => item.id === id), members }, 201);
});

commentRoutes.patch("/:id", async (c) => {
  const parsed = commentPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const me = c.get("user");
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (row.createdBy !== me.id) return c.json({ error: "forbidden" }, 403);

  const target = await resolveCommentTarget(db, row.targetType, row.targetId);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (!(await canReadTarget(db, me, target.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const members = await mentionCandidates(db, me, target.groupId);
  const mentions = commentRecipients(target, parsed.data.body, members, me.id).mentions;
  const [updated] = await db
    .update(comments)
    .set({
      body: parsed.data.body,
      mentions: JSON.stringify(mentions),
      updatedAt: new Date(),
    })
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await auditComment(db, me.id, "update", id, row, { ...updated, mentions });
  await broadcastComment(c.env, target.groupId, id, "update");

  const thread = await listCommentThread(db, me, target, members);
  return c.json({ comment: thread.comments.find((item) => item.id === id), members });
});

commentRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);

  const target = await resolveCommentTarget(db, row.targetType, row.targetId);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (!(await canReadTarget(db, me, target.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const canDelete = row.createdBy === me.id || (await can(db, me, target.groupId, "comment.delete"));
  if (!canDelete) return c.json({ error: "forbidden" }, 403);

  await db
    .update(comments)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)));
  await auditComment(db, me.id, "delete", id, row, null);
  await broadcastComment(c.env, target.groupId, id, "delete");
  return c.body(null, 204);
});

commentRoutes.post("/:id/reactions", async (c) => {
  const parsed = reactionInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const me = c.get("user");
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);

  const target = await resolveCommentTarget(db, row.targetType, row.targetId);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (!(await canReadTarget(db, me, target.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const [existing] = await db
    .select()
    .from(commentReactions)
    .where(
      and(
        eq(commentReactions.commentId, id),
        eq(commentReactions.userId, me.id),
        eq(commentReactions.emoji, parsed.data.emoji),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .delete(commentReactions)
      .where(
        and(
          eq(commentReactions.commentId, id),
          eq(commentReactions.userId, me.id),
          eq(commentReactions.emoji, parsed.data.emoji),
        ),
      );
  } else {
    await db.insert(commentReactions).values({
      commentId: id,
      userId: me.id,
      emoji: parsed.data.emoji,
    });
  }

  await auditComment(db, me.id, existing ? "reaction_remove" : "reaction_add", id, null, {
    emoji: parsed.data.emoji,
  });
  await broadcastComment(c.env, target.groupId, id, "update");
  return c.json({ reactions: await commentReactionsFor(db, id, me.id) });
});
