import { and, eq } from "drizzle-orm";
import type { AppDb } from "./db/client";
import { groupMembers, groups, user } from "./db/schema";
import { normalizeInviteCode } from "./orgs";

export type InitialUser = {
  role: "owner" | "guest";
  status: "active" | "pending";
  emailVerified?: true;
};

/**
 * 新規登録の初期値。登録した人は誰でも「ただの 1 ユーザー」として使える。
 * owner (OWNER_EMAIL) と共有プレビュー用ゲストだけが特例。
 */
export function initialUserFields(email: string, ownerEmail: string | undefined): InitialUser {
  const normalized = email.trim().toLowerCase();
  const isOwner = !!ownerEmail && normalized === ownerEmail;
  return { role: isOwner ? "owner" : "guest", status: "active" };
}

/**
 * 招待コードからグループを引く。見つからなければ null。
 * コードはグループ単位で、組織の境界は判定しない (内部 org は隠す)。
 */
export async function findGroupByInviteCode(db: AppDb, code: string | null | undefined) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  const [group] = await db
    .select()
    .from(groups)
    .where(eq(groups.inviteCode, normalized))
    .limit(1);
  return group ?? null;
}

/**
 * 招待コードでグループへ参加させる。グループの管理者の承認が必要なため
 * pending で入る。コードが無効なら null を返し、何も書き換えない。
 */
export async function joinInvitedGroup(
  db: AppDb,
  userId: string,
  inviteCode: string | null | undefined,
) {
  const group = await findGroupByInviteCode(db, inviteCode);
  if (!group) return null;

  const [existing] = await db
    .select({ status: groupMembers.status })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)))
    .limit(1);
  if (existing) return { group, membership: { groupId: group.id, userId, status: existing.status } };

  const membership = {
    groupId: group.id,
    userId,
    status: "pending" as const,
  };
  await db.batch([
    db.insert(groupMembers).values(membership).onConflictDoNothing(),
    // メール確認済みなら登録直後からアプリを使える。
    db.update(user).set({ status: "active", updatedAt: new Date() }).where(eq(user.id, userId)),
  ]);
  return { group, membership };
}
