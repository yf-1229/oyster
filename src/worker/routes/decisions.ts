import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { currentRow, recordAudit } from "../audit";
import { getDb } from "../db/client";
import { decisions } from "../db/schema";
import {
  activeGroupIds,
  canAccessGroup,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
  scrubUserId,
  visibleUserIdSet,
} from "../groups";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { decisionInput, decisionPatch } from "../validation";

export const decisionRoutes = new Hono<App>();

decisionRoutes.use("*", requireUser);

type Row = typeof decisions.$inferSelect;

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function toDecision(row: Row, visible: Set<string> | null) {
  return { ...row, labels: parseLabels(row.labels), createdBy: scrubUserId(row.createdBy, visible) };
}

async function groupCondition(
  db: ReturnType<typeof getDb>,
  current: App["Variables"]["user"],
  groupId: string | null,
) {
  if (groupId) {
    if (!(await canAccessGroup(db, current, groupId))) return null;
    return eq(decisions.groupId, groupId);
  }
  const ids = await activeGroupIds(db, current.id);
  return ids.length ? inArray(decisions.groupId, ids) : eq(decisions.groupId, "__none__");
}

decisionRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = parseGroupId(c.req.query("groupId"));
  const group = await groupCondition(db, c.get("user"), groupId);
  if (group === null) return c.json({ error: "forbidden" }, 403);

  const filters = [isNull(decisions.deletedAt), orgScope(decisions.orgId, c.get("orgIds"))];
  if (group) filters.push(group);
  const rows = await db
    .select()
    .from(decisions)
    .where(and(...filters))
    .orderBy(desc(decisions.pinned), desc(decisions.decidedAt));
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ decisions: rows.map((row) => toDecision(row, visible)) });
});

decisionRoutes.post("/", async (c) => {
  const parsed = decisionInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), parsed.data.groupId, "decision.create"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const { labels, ...rest } = parsed.data;
  const now = new Date();
  const [created] = await db
    .insert(decisions)
    .values({
      id: crypto.randomUUID(),
      ...rest,
      labels: JSON.stringify(labels),
      orgId: await groupOrgId(db, parsed.data.groupId ?? null),
      createdBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "decision", created!.id, null, created);
  await broadcast(c.env, { entity: "decision", id: created!.id, action: "create", groupId: created!.groupId });
  return c.json({ decision: toDecision(created!, null) }, 201);
});

decisionRoutes.patch("/:id", async (c) => {
  const parsed = decisionPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "decision", id)) as Row | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, c.get("user"), before.groupId, "decision.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const { labels, ...rest } = parsed.data;
  const [updated] = await db
    .update(decisions)
    .set({
      ...rest,
      ...(labels !== undefined ? { labels: JSON.stringify(labels) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(decisions.id, id), isNull(decisions.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, c.get("user").id, "update", "decision", id, before, updated);
  await broadcast(c.env, { entity: "decision", id, action: "update", groupId: before.groupId });
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ decision: toDecision(updated, visible) });
});

decisionRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "decision", id)) as Row | undefined;
  if (!before || !inOrg(c.get("orgIds"), before.orgId)) return c.json({ error: "not_found" }, 404);
  // 削除できるのは decision.delete 権限 (manage) または作成者本人。
  // can() は承認済みメンバーのみ通すため、閲覧のみの作成者や脱退後の作成者は不可。
  const canDelete =
    (await can(db, c.get("user"), before.groupId, "decision.delete")) ||
    (before.createdBy === c.get("user").id &&
      (await can(db, c.get("user"), before.groupId, "decision.edit")));
  if (!canDelete) {
    return c.json({ error: "forbidden" }, 403);
  }

  await db
    .update(decisions)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(decisions.id, id));

  await recordAudit(db, c.get("user").id, "delete", "decision", id, before, null);
  await broadcast(c.env, { entity: "decision", id, action: "delete", groupId: before.groupId });
  return c.body(null, 204);
});
