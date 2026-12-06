import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { recordAudit } from "../audit";
import { getDb, type AppDb } from "../db/client";
import {
  groupMemberLevels,
  groupMembers,
  groups,
  organizationMembers,
  organizationRoles,
  taskAssignees,
  tasks,
  user,
} from "../db/schema";
import { assignedGroupIds, seesAllGroups } from "../groups";
import { normalizeInviteCode, newInviteCode } from "../orgs";
import { requireOrgAdmin, requireUser } from "../middleware";
import { canManageGroup } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { groupInput, groupMemberInput, memberLevelInput, organizationJoinInput } from "../validation";

export const groupRoutes = new Hono<App>();

groupRoutes.use("*", requireUser);

type Group = typeof groups.$inferSelect;

/** グループの招待コードが一意になるまで引き直す。 */
async function uniqueGroupInviteCode(db: AppDb): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newInviteCode();
    const [existing] = await db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.inviteCode, code))
      .limit(1);
    if (!existing) return code;
  }
  throw new Error("invite_code_collision");
}

function toGroup(row: Group) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    position: row.position,
    isPublic: row.isPublic,
  };
}

/** グループからの除外時に、所属・段階・そのグループ内の担当を消す。 */
async function removeGroupMembership(db: AppDb, groupId: string, userId: string) {
  const groupTaskIds = db.select({ id: tasks.id }).from(tasks).where(eq(tasks.groupId, groupId));
  await db.batch([
    db.delete(groupMembers).where(
      and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)),
    ),
    db.delete(groupMemberLevels).where(
      and(eq(groupMemberLevels.groupId, groupId), eq(groupMemberLevels.userId, userId)),
    ),
    db.delete(taskAssignees).where(
      and(eq(taskAssignees.userId, userId), inArray(taskAssignees.taskId, groupTaskIds)),
    ),
  ]);
}

/** 現在の組織のグループだけ。owner/Admin は同じ組織の全グループ。 */
export async function visibleGroups(env: App["Bindings"], current: App["Variables"]["user"]) {
  if (!current.orgId) return [];
  const db = getDb(env.DB);
  const all = await db
    .select()
    .from(groups)
    .where(eq(groups.orgId, current.orgId))
    .orderBy(asc(groups.position), asc(groups.createdAt));
  if (seesAllGroups(current)) return all;
  const ids = new Set(await assignedGroupIds(db, current.id, current.orgId));
  // 全員に公開のグループは未所属でも見せる
  return all.filter((group) => ids.has(group.id) || group.isPublic);
}

groupRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await visibleGroups(c.env, c.get("user"));
  const counts = await db
    .select({ groupId: groupMembers.groupId, userId: groupMembers.userId })
    .from(groupMembers);
  const byGroup = new Map<string, number>();
  for (const row of counts) byGroup.set(row.groupId, (byGroup.get(row.groupId) ?? 0) + 1);
  return c.json({ groups: rows.map((row) => ({ ...toGroup(row), memberCount: byGroup.get(row.id) ?? 0 })) });
});

groupRoutes.get("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const me = c.get("user");
  const [group] = await db.select().from(groups).where(eq(groups.id, id)).limit(1);
  if (!group) return c.json({ error: "not_found" }, 404);
  if (group.orgId !== me.orgId) return c.json({ error: "forbidden" }, 403);

  if (!seesAllGroups(me) && !group.isPublic) {
    const ids = await assignedGroupIds(db, me.id, me.orgId);
    if (!ids.includes(id)) return c.json({ error: "forbidden" }, 403);
  }

  const members = await db
    .select({
      userId: groupMembers.userId,
      name: user.name,
      email: user.email,
      accountRole: user.role,
      roleName: sql<string>`${organizationRoles.name}`.as("group_role_name"),
      isAdmin: organizationRoles.isAdmin,
    })
    .from(groupMembers)
    .innerJoin(user, eq(user.id, groupMembers.userId))
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.userId, groupMembers.userId),
        eq(organizationMembers.orgId, me.orgId ?? ""),
        eq(organizationMembers.status, "active"),
      ),
    )
    .leftJoin(organizationRoles, eq(organizationRoles.id, organizationMembers.roleId))
    .where(eq(groupMembers.groupId, id))
    .orderBy(asc(user.name));

  const viewerIsOwner = me.role === "owner";
  const [manage, membership] = await Promise.all([
    canManageGroup(db, me, id),
    db
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, me.id)))
      .limit(1),
  ]);
  return c.json({
    group: {
      ...toGroup(group),
      // 招待コードはグループを管理できる人にだけ返す。
      inviteCode: manage ? group.inviteCode : null,
      isMember: membership.length > 0,
    },
    members: members
      .filter((row) => viewerIsOwner || row.accountRole !== "owner")
      .map((row) => ({
        userId: row.userId,
        name: row.name,
        email: row.email,
        globalRole:
          row.accountRole === "owner" ? ("owner" as const) : row.isAdmin ? ("admin" as const) : ("member" as const),
        roleName: row.roleName,
      })),
  });
});

groupRoutes.post("/", requireOrgAdmin, async (c) => {
  const parsed = groupInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const me = c.get("user");
  if (!me.orgId) return c.json({ error: "forbidden" }, 403);
  const now = new Date();
  const inviteCode = await uniqueGroupInviteCode(db);
  const [created] = await db
    .insert(groups)
    .values({
      id: crypto.randomUUID(),
      name: parsed.data.name,
      description: parsed.data.description,
      orgId: me.orgId,
      position: Date.now(),
      isPublic: parsed.data.isPublic ?? false,
      inviteCode,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await recordAudit(db, me.id, "create", "group", created!.id, null, toGroup(created!));
  await broadcast(c.env, { entity: "group", id: created!.id, action: "create" });
  return c.json({ group: toGroup(created!) }, 201);
});

groupRoutes.patch("/:id", requireOrgAdmin, async (c) => {
  const parsed = groupInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const [before] = await db
    .select({ name: groups.name, description: groups.description, isPublic: groups.isPublic })
    .from(groups)
    .where(eq(groups.id, c.req.param("id")))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await canManageGroup(db, c.get("user"), c.req.param("id")))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [updated] = await db
    .update(groups)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      ...(parsed.data.isPublic === undefined ? {} : { isPublic: parsed.data.isPublic }),
      updatedAt: new Date(),
    })
    .where(eq(groups.id, c.req.param("id")))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, c.get("user").id, "update", "group", updated.id, before, toGroup(updated));
  await broadcast(c.env, { entity: "group", id: updated.id, action: "update" });
  return c.json({ group: toGroup(updated) });
});

groupRoutes.delete("/:id", requireOrgAdmin, async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const [before] = await db
    .select({ name: groups.name, description: groups.description, isPublic: groups.isPublic })
    .from(groups)
    .where(eq(groups.id, id))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await canManageGroup(db, c.get("user"), id))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [deleted] = await db.delete(groups).where(eq(groups.id, id)).returning({ id: groups.id });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, c.get("user").id, "delete", "group", id, before, null);
  await broadcast(c.env, { entity: "group", id, action: "delete" });
  return c.body(null, 204);
});

groupRoutes.post("/:id/members", requireOrgAdmin, async (c) => {
  const parsed = groupMemberInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const [group] = await db
    .select({ id: groups.id, orgId: groups.orgId })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (!group) return c.json({ error: "not_found" }, 404);
  if (!(await canManageGroup(db, c.get("user"), groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [member] = await db
    .select({ id: user.id, status: user.status })
    .from(user)
    .innerJoin(
      organizationMembers,
      and(
        eq(organizationMembers.userId, user.id),
        eq(organizationMembers.orgId, c.get("user").orgId ?? ""),
        eq(organizationMembers.status, "active"),
      ),
    )
    .where(eq(user.id, parsed.data.userId))
    .limit(1);
  if (!member || member.status !== "active") return c.json({ error: "invalid_user" }, 400);

  await db
    .insert(groupMembers)
    .values({ groupId, userId: parsed.data.userId })
    .onConflictDoNothing({
      target: [groupMembers.groupId, groupMembers.userId],
    });
  await recordAudit(db, c.get("user").id, "create", "groupMember", `${groupId}:${parsed.data.userId}`, null, {
    groupId,
    userId: parsed.data.userId,
  });
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update" });
  return c.json({ ok: true });
});

groupRoutes.delete("/:id/members/:userId", requireOrgAdmin, async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const userId = c.req.param("userId");
  if (!(await canManageGroup(db, c.get("user"), groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [before] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMembers)
    .leftJoin(
      groupMemberLevels,
      and(
        eq(groupMemberLevels.groupId, groupId),
        eq(groupMemberLevels.userId, userId),
      ),
    )
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  await removeGroupMembership(db, groupId, userId);
  await recordAudit(db, c.get("user").id, "delete", "groupMember", `${groupId}:${userId}`, {
    groupId,
    userId,
    level: before.level,
  }, null);
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update" });
  return c.body(null, 204);
});

/**
 * 招待コードでグループに参加する。コードを持っている = 参加権 (組織と同じ方式)。
 * 別組織のコードは存在ごと隠すため invalid_code にする。
 */
groupRoutes.post("/join", async (c) => {
  const parsed = organizationJoinInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const code = normalizeInviteCode(parsed.data.inviteCode);
  const [group] = await db.select().from(groups).where(eq(groups.inviteCode, code)).limit(1);
  if (!group || group.orgId !== me.orgId) return c.json({ error: "invalid_code" }, 404);

  const [already] = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, me.id)))
    .limit(1);
  if (already) return c.json({ error: "already_member" }, 409);

  await db
    .insert(groupMembers)
    .values({ groupId: group.id, userId: me.id })
    .onConflictDoNothing({ target: [groupMembers.groupId, groupMembers.userId] });
  await recordAudit(db, me.id, "create", "groupMember", `${group.id}:${me.id}`, null, {
    groupId: group.id,
    userId: me.id,
  });
  await broadcast(c.env, { entity: "permission", id: group.id, action: "update" });
  return c.json({ group: toGroup(group) }, 201);
});

/** グループから自分で抜ける。Admin の手を介さず、担当も外す。 */
groupRoutes.post("/:id/leave", async (c) => {
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const groupId = c.req.param("id");
  const [before] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMembers)
    .leftJoin(
      groupMemberLevels,
      and(eq(groupMemberLevels.groupId, groupId), eq(groupMemberLevels.userId, me.id)),
    )
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, me.id)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  await removeGroupMembership(db, groupId, me.id);
  await recordAudit(db, me.id, "delete", "groupMember", `${groupId}:${me.id}`, {
    groupId,
    userId: me.id,
    level: before.level,
  }, null);
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update" });
  return c.body(null, 204);
});

/** グループの招待コードを再発行する。Admin がコードの漏洩を疑ったときに使う。 */
groupRoutes.post("/:id/invite-code/rotate", requireOrgAdmin, async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const me = c.get("user");
  if (!(await canManageGroup(db, me, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [before] = await db
    .select({ name: groups.name, description: groups.description, isPublic: groups.isPublic })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  const inviteCode = await uniqueGroupInviteCode(db);
  const [updated] = await db
    .update(groups)
    .set({ inviteCode, updatedAt: new Date() })
    .where(eq(groups.id, groupId))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, me.id, "update", "group", groupId, { ...before, inviteCode: null }, {
    ...before,
    inviteCode,
  });
  await broadcast(c.env, { entity: "group", id: groupId, action: "update" });
  return c.json({ inviteCode });
});

groupRoutes.get("/:id/permissions", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  if (!(await canManageGroup(db, c.get("user"), groupId))) return c.json({ error: "forbidden" }, 403);
  const rows = await db
    .select({
      userId: groupMembers.userId,
      name: user.name,
      email: user.email,
      accountRole: user.role,
      roleName: sql<string>`${organizationRoles.name}`.as("permission_role_name"),
      isAdmin: organizationRoles.isAdmin,
    })
    .from(groupMembers)
    .innerJoin(user, eq(user.id, groupMembers.userId))
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.userId, groupMembers.userId),
        eq(organizationMembers.orgId, c.get("user").orgId ?? ""),
        eq(organizationMembers.status, "active"),
      ),
    )
    .leftJoin(organizationRoles, eq(organizationRoles.id, organizationMembers.roleId))
    .where(eq(groupMembers.groupId, groupId))
    .orderBy(asc(user.name));
  const levels = await db.select().from(groupMemberLevels).where(eq(groupMemberLevels.groupId, groupId));
  const levelByUser = new Map(levels.map((row) => [row.userId, row.level]));
  const actor = c.get("user");
  return c.json({
    members: rows
      .filter((row) => actor.role === "owner" || row.accountRole !== "owner")
      .map((row) => ({
        userId: row.userId,
        name: row.name,
        email: row.email,
        roleName: row.roleName,
        isAdmin: !!row.isAdmin,
        level: levelByUser.get(row.userId) ?? "manage",
        editable: row.userId !== actor.id,
      })),
  });
});

groupRoutes.put("/:id/members/:userId/level", async (c) => {
  const parsed = memberLevelInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const userId = c.req.param("userId");
  const actor = c.get("user");
  if (!(await canManageGroup(db, actor, groupId))) return c.json({ error: "forbidden" }, 403);
  if (userId === actor.id) return c.json({ error: "cannot_change_self" }, 400);
  const [target] = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);
  const [before] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMemberLevels)
    .where(and(eq(groupMemberLevels.groupId, groupId), eq(groupMemberLevels.userId, userId)))
    .limit(1);
  await db
    .insert(groupMemberLevels)
    .values({ groupId, userId, level: parsed.data.level })
    .onConflictDoUpdate({
      target: [groupMemberLevels.groupId, groupMemberLevels.userId],
      set: { level: parsed.data.level },
    });
  await recordAudit(db, actor.id, "update", "groupMember", `${groupId}:${userId}`, {
    groupId,
    userId,
    level: before?.level ?? "manage",
  }, { groupId, userId, level: parsed.data.level });
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update" });
  return c.json({ ok: true });
});
