import { and, eq } from "drizzle-orm";
import {
  LEVEL_PERMISSIONS,
  resolvePermissions,
  type PermissionKey,
  type PermissionLevel,
} from "../shared/permissions";
import type { AppRole } from "../shared/tasks";
import type { AppDb } from "./db/client";
import { groupMemberLevels, groupMembers } from "./db/schema";
import { canAccessGroup } from "./groups";

type User = { id: string; role?: AppRole };

/**
 * グループ内の段階。行が無いメンバーは既定の edit (schema の default と同じ)。
 * 参加状態は見ないため、呼び出し側で active を確かめる。
 */
export async function groupLevel(
  db: AppDb,
  groupId: string,
  userId: string,
): Promise<PermissionLevel> {
  const [row] = await db
    .select({ level: groupMemberLevels.level })
    .from(groupMemberLevels)
    .where(
      and(eq(groupMemberLevels.groupId, groupId), eq(groupMemberLevels.userId, userId)),
    )
    .limit(1);
  return row?.level ?? "edit";
}

/** 承認済みの参加と段階。未所属・承認待ちは null。 */
export async function activeMembership(db: AppDb, groupId: string, userId: string) {
  const [row] = await db
    .select({ status: groupMembers.status, level: groupMemberLevels.level })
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
  if (!row || row.status !== "active") return null;
  return { status: row.status, level: row.level ?? ("edit" as PermissionLevel) };
}

/**
 * グループの管理 (設定・招待コード・メンバーと段階・参加の承認)。
 * owner か、そのグループで manage の承認済みメンバーだけ。
 */
export async function canManageGroup(
  db: AppDb,
  user: User,
  groupId: string | null,
): Promise<boolean> {
  if (user.role === "owner") return canAccessGroup(db, user, groupId);
  if (!groupId) return false;
  const membership = await activeMembership(db, groupId, user.id);
  return membership?.level === "manage";
}

/**
 * グループ内の操作権限。owner は全キー、他は段階の固定マップだけ。
 * groupId が null の全体操作は owner 以外できない。
 */
export async function can(
  db: AppDb,
  user: User,
  groupId: string | null,
  key: PermissionKey,
): Promise<boolean> {
  if (user.role === "owner") return true;
  if (!groupId) return false;

  const membership = await activeMembership(db, groupId, user.id);
  if (!membership) return false;
  return LEVEL_PERMISSIONS[membership.level].includes(key);
}

export async function effectivePermissions(
  db: AppDb,
  user: User,
  groupId: string | null,
): Promise<{
  permissions: PermissionKey[];
  canManageGroup: boolean;
  level: PermissionLevel | null;
}> {
  if (user.role === "owner") {
    return {
      permissions: resolvePermissions({ role: "owner" }),
      canManageGroup: true,
      level: null,
    };
  }
  if (!groupId) {
    return { permissions: [], canManageGroup: false, level: null };
  }
  const membership = await activeMembership(db, groupId, user.id);
  if (!membership) {
    return { permissions: [], canManageGroup: false, level: null };
  }
  return {
    permissions: resolvePermissions({ role: "guest", level: membership.level }),
    canManageGroup: membership.level === "manage",
    level: membership.level,
  };
}
