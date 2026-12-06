import { and, asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { DEFAULT_ROLE_PERMISSIONS, type PermissionKey } from "../../shared/permissions";
import { recordAudit } from "../audit";
import { getAuth } from "../auth";
import { getDb, type AppDb } from "../db/client";
import {
  organizationMembers,
  organizationRoles,
  organizations,
  session as sessionTable,
  user,
} from "../db/schema";
import { requireAccount, requireOrgAdmin, requireUser } from "../middleware";
import { recordUserApprovedSafe, scheduleFunnel } from "../funnel";
import { findOrgByInviteCode, generalRoleId, newInviteCode, parseRolePermissions } from "../orgs";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import {
  organizationCreateInput,
  organizationJoinInput,
  organizationMemberApproveInput,
  organizationMemberUpdateInput,
  organizationRoleInput,
  organizationRoleUpdateInput,
} from "../validation";

export const orgRoutes = new Hono<App>();

async function uniqueInviteCode(db: AppDb): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newInviteCode();
    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.inviteCode, code))
      .limit(1);
    if (!existing) return code;
  }
  throw new Error("invite_code_collision");
}

function rolePermissionsJson(keys: PermissionKey[]): string {
  return JSON.stringify(keys);
}

function orgSummary(row: typeof organizations.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    inviteCode: row.inviteCode,
    createdAt: row.createdAt,
  };
}

/** owner 以外は自分の参加組織だけを操作できる。 */
function orgMismatch(me: App["Variables"]["user"], orgId: string): boolean {
  return me.role !== "owner" && me.orgId !== orgId;
}

orgRoutes.get("/me", requireAccount, async (c) => {
  const me = c.get("user");
  if (!me.orgId) return c.json({ org: null, membership: null });

  const db = getDb(c.env.DB);
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, me.orgId))
    .limit(1);
  if (!org) return c.json({ org: null, membership: null });

  return c.json({
    org: {
      ...orgSummary(org),
      // 招待コードは組織を管理できる人にだけ返す。
      inviteCode:
        me.role === "owner" || me.isAdmin ? org.inviteCode : null,
    },
    membership: {
      status: me.membershipStatus ?? "active",
      roleId: me.roleId ?? null,
      roleName: me.roleName ?? null,
      isAdmin: !!me.isAdmin,
    },
    orgs: me.orgs ?? [],
  });
});

/**
 * アクティブ組織を切り替える。クライアントが送る Org ヘッダは使わず、
 * セッション行 (session.active_org_id) に保存する。メンバーでない組織は 403。
 * owner は全組織に通行できる。
 */
orgRoutes.post("/:id/activate", requireAccount, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  const db = getDb(c.env.DB);
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) return c.json({ error: "not_found" }, 404);

  if (me.role !== "owner") {
    const [membership] = await db
      .select({ status: organizationMembers.status })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.orgId, orgId),
          eq(organizationMembers.userId, me.id),
        ),
      )
      .limit(1);
    if (!membership) return c.json({ error: "forbidden" }, 403);
  }

  const session = await getAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  await db
    .update(sessionTable)
    .set({ activeOrgId: orgId })
    .where(eq(sessionTable.id, session.session.id));
  return c.json({ ok: true });
});

orgRoutes.post("/", requireAccount, async (c) => {
  const parsed = organizationCreateInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const me = c.get("user");
  const [existing] = await db
    .select({ orgId: organizationMembers.orgId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, me.id))
    .limit(1);
  // 「組織を作る」は 1 アカウント 1 回まで (参加は /join で追加できる)。
  if (existing) return c.json({ error: "already_member" }, 409);

  const now = new Date();
  const orgId = crypto.randomUUID();
  const adminRoleId = crypto.randomUUID();
  const generalRoleIdValue = crypto.randomUUID();
  const inviteCode = await uniqueInviteCode(db);
  const org = {
    id: orgId,
    name: parsed.data.name,
    description: parsed.data.description,
    inviteCode,
    createdBy: me.id,
    createdAt: now,
    updatedAt: now,
  };
  const adminRole = {
    id: adminRoleId,
    orgId,
    name: "Admin",
    permissions: rolePermissionsJson(DEFAULT_ROLE_PERMISSIONS.admin),
    position: 0,
    isAdmin: true,
    createdAt: now,
    updatedAt: now,
  };
  const generalRole = {
    id: generalRoleIdValue,
    orgId,
    name: "一般",
    permissions: rolePermissionsJson(DEFAULT_ROLE_PERMISSIONS.general),
    position: 1,
    isAdmin: false,
    createdAt: now,
    updatedAt: now,
  };
  const membership = {
    orgId,
    userId: me.id,
    roleId: adminRoleId,
    status: "active" as const,
    createdAt: now,
    updatedAt: now,
  };

  await db.batch([
    db.insert(organizations).values(org),
    db.insert(organizationRoles).values([adminRole, generalRole]),
    db.insert(organizationMembers).values(membership),
    db.update(user).set({ status: "active", updatedAt: now }).where(eq(user.id, me.id)),
  ]);
  await db.batch([
    recordAudit(db, me.id, "create", "organization", orgId, null, orgSummary(org)),
    recordAudit(db, me.id, "create", "organizationRole", adminRoleId, null, adminRole),
    recordAudit(db, me.id, "create", "organizationRole", generalRoleIdValue, null, generalRole),
    recordAudit(db, me.id, "create", "organizationMember", `${orgId}:${me.id}`, null, membership),
  ]);
  await broadcast(c.env, { entity: "permission", id: orgId, action: "create" });
  scheduleFunnel(c, recordUserApprovedSafe(db, me.id, orgId));

  return c.json(
    {
      org: orgSummary(org),
      membership: { status: "active", roleId: adminRoleId, roleName: "Admin", isAdmin: true },
    },
    201,
  );
});

orgRoutes.post("/join", requireAccount, async (c) => {
  const parsed = organizationJoinInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const me = c.get("user");

  const org = await findOrgByInviteCode(db, parsed.data.inviteCode);
  if (!org) return c.json({ error: "invalid_code" }, 404);

  // 既に参加済みの組織なら追加できない (別組織への参加は追加で持てる)。
  const [already] = await db
    .select({ orgId: organizationMembers.orgId })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.userId, me.id),
        eq(organizationMembers.orgId, org.id),
      ),
    )
    .limit(1);
  if (already) return c.json({ error: "already_member" }, 409);

  const now = new Date();
  const membership = {
    orgId: org.id,
    userId: me.id,
    roleId: null,
    status: "pending" as const,
    createdAt: now,
    updatedAt: now,
  };
  await db.batch([
    db.insert(organizationMembers).values(membership),
    db.update(user).set({ status: "active", updatedAt: now }).where(eq(user.id, me.id)),
  ]);
  await recordAudit(
    db,
    me.id,
    "create",
    "organizationMember",
    `${org.id}:${me.id}`,
    null,
    membership,
  );
  await broadcast(c.env, { entity: "permission", id: org.id, action: "update" });

  return c.json(
    {
      org: { id: org.id, name: org.name, description: org.description },
      membership: { status: "pending", roleId: null, roleName: null, isAdmin: false },
      // 既に別の組織で使っている場合、クライアントは切替を提案する。
      activeOrgId: me.orgId ?? null,
    },
    201,
  );
});

orgRoutes.get("/:id/members", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      accountStatus: sql<string>`${user.status}`.as("account_status"),
      roleId: organizationMembers.roleId,
      roleName: sql<string>`${organizationRoles.name}`.as("member_role_name"),
      isAdmin: organizationRoles.isAdmin,
      status: sql<string>`${organizationMembers.status}`.as("membership_status"),
      createdAt: organizationMembers.createdAt,
    })
    .from(organizationMembers)
    .innerJoin(user, eq(user.id, organizationMembers.userId))
    .leftJoin(organizationRoles, eq(organizationRoles.id, organizationMembers.roleId))
    .where(eq(organizationMembers.orgId, orgId))
    .orderBy(asc(user.name));

  // owner は通常のメンバー一覧に出さない (owner 自身が見るときだけ含める)。
  const visible = me.role === "owner" ? rows : rows.filter((row) => row.role !== "owner");

  return c.json({
    members: visible.map((row) => ({
      userId: row.userId,
      name: row.name,
      email: row.email,
      role: row.role,
      roleId: row.roleId,
      roleName: row.roleName,
      isAdmin: !!row.isAdmin,
      status: row.status,
      accountStatus: row.accountStatus,
      createdAt: row.createdAt,
    })),
  });
});

orgRoutes.post("/:id/members/:userId/approve", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  const userId = c.req.param("userId");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "member.approve"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = organizationMemberApproveInput.safeParse(
    await c.req.json().catch(() => ({})),
  );
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const [target] = await db
    .select()
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);

  const roleId = parsed.data.roleId ?? target.roleId ?? (await generalRoleId(db, orgId));
  if (roleId) {
    const [role] = await db
      .select({ id: organizationRoles.id })
      .from(organizationRoles)
      .where(and(eq(organizationRoles.id, roleId), eq(organizationRoles.orgId, orgId)))
      .limit(1);
    if (!role) return c.json({ error: "invalid_role" }, 400);
  }

  const now = new Date();
  const [updated] = await db
    .update(organizationMembers)
    .set({ status: "active", roleId, updatedAt: now })
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .returning();
  await db
    .update(user)
    .set({ status: "active", updatedAt: now })
    .where(eq(user.id, userId));
  await recordAudit(
    db,
    me.id,
    "update",
    "organizationMember",
    `${orgId}:${userId}`,
    target,
    updated,
  );
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  scheduleFunnel(c, recordUserApprovedSafe(db, userId, orgId));
  return c.json({ ok: true });
});

orgRoutes.post("/:id/members/:userId/suspend", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  const userId = c.req.param("userId");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);
  if (userId === me.id) return c.json({ error: "cannot_suspend_self" }, 400);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "member.suspend"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [target] = await db
    .select()
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);

  const now = new Date();
  const [updated] = await db
    .update(organizationMembers)
    .set({ status: "suspended", updatedAt: now })
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .returning();
  await recordAudit(
    db,
    me.id,
    "update",
    "organizationMember",
    `${orgId}:${userId}`,
    target,
    updated,
  );
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  return c.json({ ok: true });
});

orgRoutes.put("/:id/members/:userId/role", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  const userId = c.req.param("userId");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "role.manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = organizationMemberUpdateInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const [role] = await db
    .select({ id: organizationRoles.id })
    .from(organizationRoles)
    .where(and(eq(organizationRoles.id, parsed.data.roleId), eq(organizationRoles.orgId, orgId)))
    .limit(1);
  if (!role) return c.json({ error: "invalid_role" }, 400);

  const [target] = await db
    .select()
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);

  const now = new Date();
  const [updated] = await db
    .update(organizationMembers)
    .set({ roleId: parsed.data.roleId, updatedAt: now })
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .returning();
  await recordAudit(
    db,
    me.id,
    "update",
    "organizationMember",
    `${orgId}:${userId}`,
    target,
    updated,
  );
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  return c.json({ ok: true });
});

orgRoutes.post("/:id/invite-code/rotate", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "org.manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [before] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);

  const inviteCode = await uniqueInviteCode(db);
  const [updated] = await db
    .update(organizations)
    .set({ inviteCode, updatedAt: new Date() })
    .where(eq(organizations.id, orgId))
    .returning();
  await recordAudit(
    db,
    me.id,
    "update",
    "organization",
    orgId,
    orgSummary(before),
    orgSummary(updated!),
  );
  return c.json({ inviteCode });
});

orgRoutes.get("/:id/roles", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  const roles = await db
    .select()
    .from(organizationRoles)
    .where(eq(organizationRoles.orgId, orgId))
    .orderBy(asc(organizationRoles.position), asc(organizationRoles.createdAt));
  const counts = await db
    .select({ roleId: organizationMembers.roleId, count: sql<number>`count(*)` })
    .from(organizationMembers)
    .where(eq(organizationMembers.orgId, orgId))
    .groupBy(organizationMembers.roleId);

  return c.json({
    roles: roles.map((role) => ({
      id: role.id,
      name: role.name,
      permissions: parseRolePermissions(role.permissions),
      position: role.position,
      isAdmin: role.isAdmin,
      memberCount: Number(counts.find((row) => row.roleId === role.id)?.count ?? 0),
    })),
  });
});

orgRoutes.post("/:id/roles", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "role.manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = organizationRoleInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const now = new Date();
  const role = {
    id: crypto.randomUUID(),
    orgId,
    name: parsed.data.name,
    permissions: rolePermissionsJson(parsed.data.permissions),
    position: parsed.data.position ?? 100,
    isAdmin: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(organizationRoles).values(role);
  await recordAudit(db, me.id, "create", "organizationRole", role.id, null, role);
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  return c.json({ role: { ...role, permissions: parsed.data.permissions } }, 201);
});

orgRoutes.put("/:id/roles/:roleId", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "role.manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const parsed = organizationRoleUpdateInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const roleId = c.req.param("roleId");
  const [before] = await db
    .select()
    .from(organizationRoles)
    .where(and(eq(organizationRoles.id, roleId), eq(organizationRoles.orgId, orgId)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (before.isAdmin) return c.json({ error: "admin_role_locked" }, 400);

  const [updated] = await db
    .update(organizationRoles)
    .set({
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.permissions !== undefined
        ? { permissions: rolePermissionsJson(parsed.data.permissions) }
        : {}),
      ...(parsed.data.position !== undefined ? { position: parsed.data.position } : {}),
      updatedAt: new Date(),
    })
    .where(eq(organizationRoles.id, roleId))
    .returning();
  await recordAudit(db, me.id, "update", "organizationRole", roleId, before, updated);
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  return c.json({ ok: true });
});

orgRoutes.delete("/:id/roles/:roleId", requireUser, requireOrgAdmin, async (c) => {
  const me = c.get("user");
  const orgId = c.req.param("id");
  if (orgMismatch(me, orgId)) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env.DB);
  if (!(await can(db, me, null, "role.manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const roleId = c.req.param("roleId");
  const [before] = await db
    .select()
    .from(organizationRoles)
    .where(and(eq(organizationRoles.id, roleId), eq(organizationRoles.orgId, orgId)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (before.isAdmin) return c.json({ error: "admin_role_locked" }, 400);

  const [inUse] = await db
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.roleId, roleId)),
    )
    .limit(1);
  if (inUse) return c.json({ error: "role_in_use" }, 409);

  await db.delete(organizationRoles).where(eq(organizationRoles.id, roleId));
  await recordAudit(db, me.id, "delete", "organizationRole", roleId, before, null);
  await broadcast(c.env, { entity: "permission", id: orgId, action: "update" });
  return c.body(null, 204);
});
