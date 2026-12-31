import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { recordAudit } from "../audit";
import { getDb, type AppDb } from "../db/client";
import {
  attendance,
  events,
  groupMemberLevels,
  groupMembers,
  groups,
  organizations,
  taskAssignees,
  tasks,
  user,
} from "../db/schema";
import { resolveCostLimits } from "../cost-limits";
import { scheduleFunnel, recordUserApprovedSafe } from "../funnel";
import { assignedGroupIds, canAccessGroup } from "../groups";
import { maskInviteCode, newInviteCode, newTenantOrg, normalizeInviteCode } from "../orgs";
import { requireUser } from "../middleware";
import { notify } from "../notify";
import { canManageGroup } from "../permissions";
import { joinRateLimited } from "../ratelimit";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { groupInput, inviteCodeInput, memberLevelInput } from "../validation";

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
  };
}

/** グループからの除外時に、所属・段階・そのグループ内の担当と出欠を消す。 */
async function removeGroupMembership(db: AppDb, groupId: string, userId: string) {
  const groupTaskIds = db.select({ id: tasks.id }).from(tasks).where(eq(tasks.groupId, groupId));
  const groupEventIds = db.select({ id: events.id }).from(events).where(eq(events.groupId, groupId));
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
    // 出欠を残すと脱退後もイベントの回答者として残り続けるため消す。
    db.delete(attendance).where(
      and(eq(attendance.userId, userId), inArray(attendance.eventId, groupEventIds)),
    ),
  ]);
}

/** グループに参加している (承認待ちを含む) グループ ID と参加状態。 */
async function membershipByGroup(db: AppDb, userId: string) {
  const rows = await db
    .select({ groupId: groupMembers.groupId, status: groupMembers.status })
    .from(groupMembers)
    .where(eq(groupMembers.userId, userId));
  return new Map(rows.map((row) => [row.groupId, row.status]));
}

/** 一覧に出すグループ。自分の所属 (承認待ちを含む) だけ。owner も同じ。 */
export async function visibleGroups(env: App["Bindings"], current: App["Variables"]["user"]) {
  const db = getDb(env.DB);
  const all = await db
    .select()
    .from(groups)
    .orderBy(asc(groups.position), asc(groups.createdAt));
  const ids = new Set(await assignedGroupIds(db, current.id));
  return all.filter((group) => ids.has(group.id));
}

groupRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const rows = await visibleGroups(c.env, me);
  const counts = await db
    .select({
      groupId: groupMembers.groupId,
      count: sql<number>`count(*)`,
    })
    .from(groupMembers)
    .where(eq(groupMembers.status, "active"))
    .groupBy(groupMembers.groupId);
  const byGroup = new Map(counts.map((row) => [row.groupId, Number(row.count)]));
  const mine = await membershipByGroup(db, me.id);
  return c.json({
    groups: rows.map((row) => ({
      ...toGroup(row),
      memberCount: byGroup.get(row.id) ?? 0,
      // 承認待ちのグループは一覧に出すが、中身は開けない。
      memberStatus: mine.get(row.id) ?? null,
    })),
  });
});

groupRoutes.get("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const me = c.get("user");
  const [group] = await db.select().from(groups).where(eq(groups.id, id)).limit(1);
  if (!group) return c.json({ error: "not_found" }, 404);
  if (!(await canAccessGroup(db, me, id))) return c.json({ error: "forbidden" }, 403);

  const rows = await db
    .select({
      userId: groupMembers.userId,
      status: groupMembers.status,
      name: user.name,
      email: user.email,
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
    .where(eq(groupMembers.groupId, id))
    .orderBy(asc(user.name));

  const manage = await canManageGroup(db, me, id);
  return c.json({
    group: {
      ...toGroup(group),
      // 招待コードはグループを管理できる人にだけ返す。
      inviteCode: manage ? group.inviteCode : null,
      isMember: true,
      memberStatus: "active" as const,
    },
    members: rows.map((row) => ({
        userId: row.userId,
        name: row.name,
        email: row.email,
        globalRole: row.accountRole === "owner" ? ("owner" as const) : ("guest" as const),
        level: row.level ?? ("edit" as const),
        status: row.status,
        editable: row.userId !== me.id,
      })),
  });
});

/** グループ作成。登録済みなら誰でも作れる (1 グループ 1 組織を内部で作る)。 */
groupRoutes.post("/", async (c) => {
  const parsed = groupInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const now = new Date();
  // 作成できるグループ数の上限。manage 段階で所属しているグループ数を数え、
  // 上限以上なら作成前に 429 で止める (招待コードからの参加は対象外)。
  const [managed] = await db
    .select({ count: sql<number>`count(*)` })
    .from(groupMembers)
    .innerJoin(
      groupMemberLevels,
      and(
        eq(groupMemberLevels.groupId, groupMembers.groupId),
        eq(groupMemberLevels.userId, groupMembers.userId),
      ),
    )
    .where(
      and(
        eq(groupMembers.userId, me.id),
        eq(groupMembers.status, "active"),
        eq(groupMemberLevels.level, "manage"),
      ),
    );
  if (Number(managed?.count ?? 0) >= resolveCostLimits(c.env).groupsPerUser) {
    return c.json({ error: "group_limit_reached" }, 429);
  }
  const inviteCode = await uniqueGroupInviteCode(db);
  const org = newTenantOrg({
    name: parsed.data.name,
    description: parsed.data.description,
    createdBy: me.id,
    now,
  });
  const created = {
    id: crypto.randomUUID(),
    name: parsed.data.name,
    description: parsed.data.description,
    orgId: org.id,
    position: Date.now(),
    inviteCode,
    createdAt: now,
    updatedAt: now,
  };
  await db.batch([
    db.insert(organizations).values(org),
    db.insert(groups).values(created),
    db.insert(groupMembers).values({ groupId: created.id, userId: me.id, status: "active" }),
    db.insert(groupMemberLevels).values({ groupId: created.id, userId: me.id, level: "manage" }),
  ]);
  await db.batch([
    recordAudit(db, me.id, "create", "organization", org.id, null, org),
    recordAudit(db, me.id, "create", "group", created.id, null, toGroup(created)),
  ]);
  await broadcast(c.env, { entity: "group", id: created.id, action: "create", groupId: created.id });
  return c.json({ group: toGroup(created) }, 201);
});

groupRoutes.patch("/:id", async (c) => {
  const parsed = groupInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [before] = await db
    .select({ name: groups.name, description: groups.description })
    .from(groups)
    .where(eq(groups.id, id))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await canManageGroup(db, c.get("user"), id))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [updated] = await db
    .update(groups)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      updatedAt: new Date(),
    })
    .where(eq(groups.id, id))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordAudit(db, c.get("user").id, "update", "group", updated.id, before, toGroup(updated));
  await broadcast(c.env, { entity: "group", id: updated.id, action: "update", groupId: updated.id });
  return c.json({ group: toGroup(updated) });
});

groupRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const [before] = await db
    .select({ name: groups.name, description: groups.description, orgId: groups.orgId })
    .from(groups)
    .where(eq(groups.id, id))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await canManageGroup(db, c.get("user"), id))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [deleted] = await db.delete(groups).where(eq(groups.id, id)).returning({ id: groups.id });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  // 内部組織は 1 グループ 1 組織なのでグループと一緒に片付ける。ただし旧データで
  // 同じ組織を複数グループが共有している場合は、他のグループを孤立させないよう残す。
  const [sibling] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.orgId, before.orgId))
    .limit(1);
  if (!sibling) {
    await db.delete(organizations).where(eq(organizations.id, before.orgId));
  }
  await recordAudit(db, c.get("user").id, "delete", "group", id, before, null);
  await broadcast(c.env, { entity: "group", id, action: "delete", groupId: id });
  return c.body(null, 204);
});

/**
 * 招待コードでグループに参加する。コードを持っている = 参加の権利で、
 * 参加は承認待ち (pending) になり、グループの管理者が承認する。
 */
groupRoutes.post("/join", async (c) => {
  // コードの総当たりと参加要求の連打 (管理者への通知スパム) を抑える。
  if (await joinRateLimited(c)) return c.json({ error: "rate_limited" }, 429);
  const parsed = inviteCodeInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const code = normalizeInviteCode(parsed.data.inviteCode);
  const [group] = await db.select().from(groups).where(eq(groups.inviteCode, code)).limit(1);
  if (!group) return c.json({ error: "invalid_code" }, 404);

  const [already] = await db
    .select({ status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, me.id)))
    .limit(1);
  if (already) return c.json({ error: "already_member" }, 409);

  await db
    .insert(groupMembers)
    .values({ groupId: group.id, userId: me.id, status: "pending" })
    .onConflictDoNothing({ target: [groupMembers.groupId, groupMembers.userId] });
  await recordAudit(db, me.id, "create", "groupMember", `${group.id}:${me.id}`, null, {
    groupId: group.id,
    userId: me.id,
    status: "pending",
  });
  await notifyGroupManagers(db, c.env, group, me);
  await broadcast(c.env, { entity: "permission", id: group.id, action: "update", groupId: group.id });
  return c.json({ group: toGroup(group), status: "pending" as const }, 201);
});

/** 参加リクエストをグループの管理者に知らせる (アプリ内通知 + Web Push)。 */
async function notifyGroupManagers(
  db: AppDb,
  env: App["Bindings"],
  group: Group,
  requester: App["Variables"]["user"],
) {
  try {
    const managers = await db
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .innerJoin(
        groupMemberLevels,
        and(
          eq(groupMemberLevels.groupId, groupMembers.groupId),
          eq(groupMemberLevels.userId, groupMembers.userId),
        ),
      )
      .where(
        and(
          eq(groupMembers.groupId, group.id),
          eq(groupMembers.status, "active"),
          eq(groupMemberLevels.level, "manage"),
        ),
      );
    const recipients = new Set(
      managers.map((row) => row.userId).filter((id) => id !== requester.id),
    );
    for (const userId of recipients) {
      await notify(db, env, userId, "group_join_request", {
        groupId: group.id,
        groupName: group.name,
        userId: requester.id,
        title: requester.name,
        // 承認画面 (設定 > メンバー) へ直接着地させる。設定タブの既定はエクスポート面なので、
        // `?tab=settings` だけだと承認するまでに 1 クリック余計にかかる。
        url: `/groups/${group.id}?tab=settings&view=members`,
      });
    }
  } catch {
    // 通知の失敗で参加自体を失敗させない。
  }
}

/** グループから自分で抜ける。担当も外す。 */
groupRoutes.post("/:id/leave", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const me = c.get("user");
  const [before] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMembers)
    .leftJoin(
      groupMemberLevels,
      and(
        eq(groupMemberLevels.groupId, groupMembers.groupId),
        eq(groupMemberLevels.userId, groupMembers.userId),
      ),
    )
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, me.id)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  // 最後の管理者が抜けるとグループを管理できなくなるため、管理できる人は先に委譲する。
  if (before.level === "manage") {
    const managers = await db
      .select({ userId: groupMemberLevels.userId })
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
        ),
      );
    if (managers.filter((row) => row.userId !== me.id).length === 0) {
      return c.json({ error: "last_manager" }, 409);
    }
  }
  await removeGroupMembership(db, groupId, me.id);
  await recordAudit(db, me.id, "delete", "groupMember", `${groupId}:${me.id}`, {
    groupId,
    userId: me.id,
    level: before.level,
  }, null);
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update", groupId });
  return c.body(null, 204);
});

groupRoutes.post("/:id/invite-code/rotate", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const me = c.get("user");
  if (!(await canManageGroup(db, me, groupId))) return c.json({ error: "forbidden" }, 403);
  const [before] = await db
    .select({ name: groups.name, description: groups.description })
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
  // 監査ログには新コードを平文で残さずマスクして記録する (閲覧は manage のみだが念のため)。
  await recordAudit(db, me.id, "update", "group", groupId, { ...before, inviteCode: null }, {
    ...before,
    inviteCode: maskInviteCode(inviteCode),
  });
  await broadcast(c.env, { entity: "group", id: groupId, action: "update", groupId });
  return c.json({ inviteCode });
});

groupRoutes.get("/:id/permissions", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const me = c.get("user");
  if (!(await canManageGroup(db, me, groupId))) return c.json({ error: "forbidden" }, 403);
  const rows = await db
    .select({
      userId: groupMembers.userId,
      status: groupMembers.status,
      name: user.name,
      email: user.email,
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
    .where(eq(groupMembers.groupId, groupId))
    .orderBy(asc(user.name));
  return c.json({
    members: rows.map((row) => ({
        userId: row.userId,
        name: row.name,
        email: row.email,
        status: row.status,
        level: row.level ?? ("edit" as const),
        editable: row.userId !== me.id,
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
    .select({ userId: groupMembers.userId, status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);
  // 承認待ちのメンバーは段階を持たない (承認時に既定の edit で入る)。
  if (target.status !== "active") return c.json({ error: "not_active" }, 409);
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
    level: before?.level ?? "edit",
  }, { groupId, userId, level: parsed.data.level });
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update", groupId });
  return c.json({ ok: true });
});

/** 承認待ちの参加を承認する。参加が active になり、既定の edit で入る。 */
groupRoutes.post("/:id/members/:userId/approve", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const userId = c.req.param("userId");
  const actor = c.get("user");
  if (!(await canManageGroup(db, actor, groupId))) return c.json({ error: "forbidden" }, 403);
  const [target] = await db
    .select({ status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (target.status !== "pending") return c.json({ error: "not_pending" }, 409);

  const [group] = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
  if (!group) return c.json({ error: "not_found" }, 404);
  const now = new Date();
  await db.batch([
    db
      .update(groupMembers)
      .set({ status: "active" })
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId))),
    db
      .insert(groupMemberLevels)
      .values({ groupId, userId, level: "edit" })
      .onConflictDoNothing({ target: [groupMemberLevels.groupId, groupMemberLevels.userId] }),
  ]);
  await recordAudit(db, actor.id, "update", "groupMember", `${groupId}:${userId}`, target, {
    status: "active",
    approvedAt: now,
  });
  await notify(db, c.env, userId, "group_join_approved", {
    groupId,
    groupName: group.name,
    title: group.name,
  });
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update", groupId });
  scheduleFunnel(c, recordUserApprovedSafe(db, userId, group.orgId));
  return c.json({ ok: true });
});

/** 承認待ちの参加を却下する (所属行を消す)。 */
groupRoutes.post("/:id/members/:userId/reject", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const userId = c.req.param("userId");
  const actor = c.get("user");
  if (!(await canManageGroup(db, actor, groupId))) return c.json({ error: "forbidden" }, 403);
  const [target] = await db
    .select({ status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);
  if (target.status !== "pending") return c.json({ error: "not_pending" }, 409);
  await removeGroupMembership(db, groupId, userId);
  await recordAudit(db, actor.id, "delete", "groupMember", `${groupId}:${userId}`, target, null);
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update", groupId });
  return c.body(null, 204);
});

groupRoutes.delete("/:id/members/:userId", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = c.req.param("id");
  const userId = c.req.param("userId");
  const actor = c.get("user");
  if (!(await canManageGroup(db, actor, groupId))) return c.json({ error: "forbidden" }, 403);
  if (userId === actor.id) return c.json({ error: "cannot_remove_self" }, 400);
  const [before] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMembers)
    .leftJoin(
      groupMemberLevels,
      and(
        eq(groupMemberLevels.groupId, groupMembers.groupId),
        eq(groupMemberLevels.userId, groupMembers.userId),
      ),
    )
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  await removeGroupMembership(db, groupId, userId);
  await recordAudit(db, actor.id, "delete", "groupMember", `${groupId}:${userId}`, {
    groupId,
    userId,
    level: before.level,
  }, null);
  await broadcast(c.env, { entity: "permission", id: groupId, action: "update", groupId });
  return c.body(null, 204);
});
