import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { groupMemberLevels, groupMembers, user } from "../db/schema";
import { activeGroupIds, canAccessGroup, parseGroupId } from "../groups";
import { requireUser } from "../middleware";
import type { App } from "../types";
import type { MemberSummary } from "../../shared/domain";

/**
 * 担当者・メンション候補の一覧。ボードはグループのメンバーを、
 * グループをまたぐホーム / 予定ページは参加中グループの和集合を必要とする。
 */
export const memberRoutes = new Hono<App>();

memberRoutes.use("*", requireUser);

type MemberRow = { id: string; name: string; accountRole: string; level: string | null };

/** 立場は tasks のワイルドカード展開と同じ規則で決める。 */
function roleOf(row: MemberRow): MemberSummary["role"] {
  if (row.accountRole === "owner") return "owner";
  return row.level === "manage" ? "admin" : "member";
}

memberRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const me = c.get("user");
  const groupId = parseGroupId(c.req.query("groupId"));

  if (groupId && !(await canAccessGroup(db, me, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const groupIds = groupId ? [groupId] : await activeGroupIds(db, me.id);
  if (groupIds.length === 0) return c.json({ members: [] });

  const rows = await db
    .select({
      id: user.id,
      name: user.name,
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
    .where(
      and(
        inArray(groupMembers.groupId, groupIds),
        eq(groupMembers.status, "active"),
        eq(user.status, "active"),
      ),
    )
    .orderBy(asc(user.name));

  // 複数グループの和集合なので同じ人は 1 回だけ。運営 (owner) は本人以外には出さない。
  const seen = new Set<string>();
  const members: MemberSummary[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    if (row.accountRole === "owner" && me.role !== "owner" && row.id !== me.id) continue;
    seen.add(row.id);
    members.push({ id: row.id, name: row.name, role: roleOf(row) });
  }
  return c.json({ members });
});
