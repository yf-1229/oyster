import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { DEFAULT_LABELS } from "../../shared/ai";
import type { SessionUser } from "../../shared/tasks";
import { indexFile } from "../ai/index";
import { labelFiles } from "../ai/labels";
import { searchGoWithMe } from "../ai/search";
import { consumeAiRequest } from "../cost-limits";
import { getDb } from "../db/client";
import { attachments } from "../db/schema";
import { activeGroupIds, canAccessGroup, parseGroupId } from "../groups";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import type { App } from "../types";
import { goWithMeLabelInput, goWithMeReindexInput, goWithMeSearchInput } from "../validation";

type Db = ReturnType<typeof getDb>;

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function groupFilter(
  db: Db,
  user: SessionUser,
  groupId: string | null,
): Promise<SQL> {
  if (groupId) return eq(attachments.groupId, groupId);
  const ids = await activeGroupIds(db, user.id);
  return ids.length ? inArray(attachments.groupId, ids) : eq(attachments.groupId, "__none__");
}

async function countFiles(db: Db, filters: SQL[], indexed: boolean): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(attachments)
    .where(
      and(
        ...filters,
        indexed ? isNotNull(attachments.indexedAt) : isNull(attachments.indexedAt),
      ),
    );
  return Number(row?.count ?? 0);
}

export const goWithMeRoutes = new Hono<App>();

goWithMeRoutes.use("*", requireUser);

goWithMeRoutes.get("/labels", async (c) => {
  const db = getDb(c.env.DB);
  const user = c.get("user");
  const groupId = parseGroupId(c.req.query("groupId"));
  if (groupId && !(await canAccessGroup(db, user, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const filters = [isNull(attachments.deletedAt)];
  const group = await groupFilter(db, user, groupId);
  if (group) filters.push(group);

  const rows = await db
    .select({ labels: attachments.labels })
    .from(attachments)
    .where(and(...filters));

  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const label of parseLabels(row.labels)) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  const labels = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));

  return c.json({ labels, defaults: DEFAULT_LABELS });
});

goWithMeRoutes.get("/status", async (c) => {
  const db = getDb(c.env.DB);
  const user = c.get("user");
  const groupId = parseGroupId(c.req.query("groupId"));
  if (groupId && !(await canAccessGroup(db, user, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const filters = [isNull(attachments.deletedAt)];
  const group = await groupFilter(db, user, groupId);
  if (group) filters.push(group);

  return c.json({
    indexed: await countFiles(db, filters, true),
    pending: await countFiles(db, filters, false),
  });
});

goWithMeRoutes.post("/search", async (c) => {
  const parsed = goWithMeSearchInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const user = c.get("user");
  if (!(await can(db, user, parsed.data.groupId, "goWithMe.search"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  // aiFeaturesEnabled のときだけコスト上限を消費し、超過時はオフ相当 (キーワード検索) に落とす。
  // オフのユーザーは clef を呼ばないため、API を直接叩いても AI 検索は実行されない。
  let effective = user;
  if (user.aiFeaturesEnabled) {
    const ai = await consumeAiRequest(c.env, user.id, 1);
    if (!ai.allowed) effective = { ...user, aiFeaturesEnabled: false };
  }
  try {
    return c.json(await searchGoWithMe(c.env, effective, parsed.data));
  } catch (error) {
    if (error instanceof Error && error.message === "forbidden") {
      return c.json({ error: "forbidden" }, 403);
    }
    throw error;
  }
});

goWithMeRoutes.post("/reindex", async (c) => {
  const parsed = goWithMeReindexInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const user = c.get("user");
  if (!(await can(db, user, parsed.data.groupId, "goWithMe.reindex"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const filters = [isNull(attachments.deletedAt), isNull(attachments.indexedAt)];
  const group = await groupFilter(db, user, parsed.data.groupId);
  if (group) filters.push(group);

  const files = await db
    .select({ id: attachments.id })
    .from(attachments)
    .where(and(...filters))
    .orderBy(asc(attachments.createdAt))
    .limit(3);

  for (const file of files) await indexFile(c.env, file.id);

  const remaining = await countFiles(db, filters, false);
  let processed = files.length;
  if (files.length > 0) {
    const [stillPending] = await db
      .select({ count: sql<number>`count(*)` })
      .from(attachments)
      .where(
        and(
          inArray(
            attachments.id,
            files.map((file) => file.id),
          ),
          isNull(attachments.indexedAt),
        ),
      );
    processed = files.length - Number(stillPending?.count ?? 0);
  }

  return c.json({ processed, remaining });
});

goWithMeRoutes.post("/label", async (c) => {
  const parsed = goWithMeLabelInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const user = c.get("user");
  if (!(await can(db, user, parsed.data.groupId, "goWithMe.label"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  // aiEnabled のときだけコスト上限を消費する (重み 5 = 最大 5 ファイル分)。
  // 超過時は aiEnabled=false 相当 (キーワード候補) に落とす。
  let effective = user;
  if (user.aiEnabled) {
    const ai = await consumeAiRequest(c.env, user.id, 5);
    if (!ai.allowed) effective = { ...user, aiEnabled: false };
  }
  return c.json(await labelFiles(c.env, effective, parsed.data));
});
