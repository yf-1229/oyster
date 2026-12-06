import { and, asc, eq, sql } from "drizzle-orm";
import {
  PERMISSION_KEYS,
  type PermissionKey,
} from "../shared/permissions";
import type { AppDb } from "./db/client";
import { organizationMembers, organizationRoles, organizations } from "./db/schema";

export type Membership = {
  orgId: string;
  orgName: string;
  inviteCode: string;
  roleId: string | null;
  roleName: string | null;
  isAdmin: boolean;
  status: "pending" | "active" | "suspended";
  permissions: PermissionKey[];
};

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 推測困難な 10 桁の招待コード (紛らわしい 0/O/1/I を除く)。組織とグループで共用。 */
export function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  let value = 0;
  let bits = 0;
  let code = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && code.length < 10) {
      code += CODE_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return code;
}

/** 招待コードの照合キー。入力の前後空白を落として大文字に揃える (/orgs/join と同じ)。 */
export function normalizeInviteCode(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

/** 招待コードから組織を引く。見つからなければ null。 */
export async function findOrgByInviteCode(db: AppDb, code: string | null | undefined) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.inviteCode, normalized))
    .limit(1);
  return org ?? null;
}

/** 組織の既定 (非 Admin) 役職。参加承認時と同じ役職を招待参加でも使う。 */
export async function generalRoleId(db: AppDb, orgId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: organizationRoles.id })
    .from(organizationRoles)
    .where(and(eq(organizationRoles.orgId, orgId), eq(organizationRoles.isAdmin, false)))
    .orderBy(asc(organizationRoles.position))
    .limit(1);
  return row?.id ?? null;
}

/** 保存された JSON 配列から既知の権限キーだけを取り出す。 */
export function parseRolePermissions(value: string | null | undefined): PermissionKey[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return PERMISSION_KEYS.filter((key) => parsed.includes(key));
  } catch {
    return [];
  }
}

/**
 * ユーザーの組織参加をすべて解決する。active → pending → suspended の順、
 * 同じ状態内は参加が古い順。アクティブ組織が未指定のときは先頭を使う。
 */
export async function resolveMemberships(db: AppDb, userId: string): Promise<Membership[]> {
  const rows = await db
    .select({
      orgId: organizationMembers.orgId,
      orgName: sql<string>`${organizations.name}`.as("org_name"),
      inviteCode: organizations.inviteCode,
      roleId: organizationMembers.roleId,
      roleName: sql<string>`${organizationRoles.name}`.as("role_name"),
      isAdmin: organizationRoles.isAdmin,
      permissions: organizationRoles.permissions,
      status: organizationMembers.status,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.orgId))
    .leftJoin(organizationRoles, eq(organizationRoles.id, organizationMembers.roleId))
    .where(eq(organizationMembers.userId, userId))
    .orderBy(
      sql`CASE ${organizationMembers.status} WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END`,
      asc(organizationMembers.createdAt),
    );

  return rows.map((row) => ({
    orgId: row.orgId,
    orgName: row.orgName,
    inviteCode: row.inviteCode,
    roleId: row.roleId,
    roleName: row.roleName,
    isAdmin: !!row.isAdmin,
    status: row.status,
    permissions: parseRolePermissions(row.permissions),
  }));
}

/** セッションに保存された組織を優先し、無ければ既存どおり active の最古を選ぶ。 */
export function pickActiveMembership(
  memberships: Membership[],
  activeOrgId: string | null | undefined,
): Membership | null {
  if (activeOrgId) {
    const chosen = memberships.find((membership) => membership.orgId === activeOrgId);
    if (chosen) return chosen;
  }
  return memberships[0] ?? null;
}

/**
 * 既定の 1 組織だけを解決する旧来の入口。カレンダー同期・ダイジェストなど、
 * リクエスト外でアクティブ組織が決まらないバックグラウンド処理用。
 */
export async function resolveMembership(db: AppDb, userId: string): Promise<Membership | null> {
  return pickActiveMembership(await resolveMemberships(db, userId), null);
}
