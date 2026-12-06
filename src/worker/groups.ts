import { and, asc, eq, inArray, sql, type AnyColumn } from "drizzle-orm";
import type { AppDb } from "./db/client";
import { groupMembers, groups, user } from "./db/schema";
import type { GroupMemberStatus } from "../shared/tasks";

type User = { id: string; role?: string };

/** owner (運営) だけが全グループを見られる。グループの管理者は自分のグループだけ。 */
export function seesAllGroups(user: User) {
  return user.role === "owner";
}

/** 参加しているグループ (承認待ちを含む)。一覧表示と「承認待ち」の判定に使う。 */
export async function assignedGroupIds(db: AppDb, userId: string) {
  const rows = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, userId));
  return rows.map((row) => row.groupId);
}

/** 承認済みで参加しているグループ。中身の読み書きはこの範囲に限る。 */
export async function activeGroupIds(db: AppDb, userId: string) {
  const rows = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(and(eq(groupMembers.userId, userId), eq(groupMembers.status, "active")));
  return rows.map((row) => row.groupId);
}

/**
 * ユーザーが参加しているグループの組織 ID。テナント境界 (行単位の org_id) を
 * 引くのに使う。owner は全組織を見るため null。
 */
export async function memberOrgIds(db: AppDb, user: User): Promise<string[] | null> {
  if (seesAllGroups(user)) return null;
  const rows = await db
    .select({ orgId: groups.orgId })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.userId, user.id), eq(groupMembers.status, "active")));
  return [...new Set(rows.map((row) => row.orgId))];
}

/**
 * 行の org_id を、そのユーザーが見られる組織に絞る。
 * null は「絞らない」(owner)、空配列は「どの組織も見えない」。
 */
export function orgScope(column: AnyColumn, orgIds: string[] | null | undefined) {
  if (!orgIds) return undefined;
  if (orgIds.length === 0) return sql`1 = 0`;
  return inArray(column, orgIds);
}

/** 行の org_id がそのユーザーの見られる組織か。orgIds が null なら常に真。 */
export function inOrg(orgIds: string[] | null | undefined, orgId: string | null | undefined) {
  if (!orgIds) return true;
  return !!orgId && orgIds.includes(orgId);
}

/** owner は全員、それ以外は自分が承認済みで参加しているグループのメンバーだけ。 */
export async function visibleMemberIds(db: AppDb, user: User): Promise<string[] | null> {
  if (seesAllGroups(user)) return null;
  const groupIds = await activeGroupIds(db, user.id);
  if (groupIds.length === 0) return [user.id];
  const rows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(inArray(groupMembers.groupId, groupIds), eq(groupMembers.status, "active")));
  return [...new Set([user.id, ...rows.map((row) => row.userId)])];
}

export async function visibleUserIdSet(db: AppDb, user: User): Promise<Set<string> | null> {
  const ids = await visibleMemberIds(db, user);
  return ids ? new Set(ids) : null;
}

/** 可視範囲外のユーザー ID は返さない。null は全員可視。 */
export function scrubUserId(id: string, visible: Set<string> | null): string | null {
  return !visible || visible.has(id) ? id : null;
}

/** グループの参加状態。未所属は null。 */
export async function groupMemberStatus(
  db: AppDb,
  groupId: string,
  userId: string,
): Promise<GroupMemberStatus | null> {
  const [row] = await db
    .select({ status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  return row?.status ?? null;
}

/** 承認済みのメンバーか owner だけがグループの中身を読める。 */
export async function canAccessGroup(db: AppDb, user: User, groupId: string | null) {
  if (!groupId) return true;
  if (seesAllGroups(user)) {
    const [group] = await db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.id, groupId))
      .limit(1);
    return !!group;
  }
  const [row] = await db
    .select({ groupId: groupMembers.groupId })
    .from(groupMembers)
    .where(
      and(
        eq(groupMembers.groupId, groupId),
        eq(groupMembers.userId, user.id),
        eq(groupMembers.status, "active"),
      ),
    )
    .limit(1);
  return !!row;
}

/**
 * コンテンツ行のテナント境界 (org_id) に使う値。グループの内部組織を引く。
 * グループが無い旧行だけ既定組織に寄せる。
 */
export async function groupOrgId(db: AppDb, groupId: string | null | undefined) {
  if (!groupId) return "org-default";
  const [row] = await db
    .select({ orgId: groups.orgId })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  return row?.orgId ?? "org-default";
}

export function parseGroupId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 100) : null;
}

/** グループのメンバー一覧 (ID・名前)。外部 LLM 操作 API の担当者解決にも使う。 */
export async function groupMemberSummaries(
  db: AppDb,
  current: User,
  groupId: string,
): Promise<Array<{ id: string; name: string }> | null> {
  if (!(await canAccessGroup(db, current, groupId))) return null;
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(groupMembers)
    .innerJoin(user, eq(user.id, groupMembers.userId))
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, "active")))
    .orderBy(asc(user.name));
  return rows.map((row) => ({ id: row.id, name: row.name }));
}
