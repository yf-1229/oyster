import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { recordAudit } from "../audit";
import { llmExtEnabled } from "../features";
import { getDb } from "../db/client";
import { userApiTokens } from "../db/schema";
import { requireUser } from "../middleware";
import type { App } from "../types";
import { generateApiToken, hashApiToken } from "../tokens";
import { apiTokenInput } from "../validation";

/** 1 ユーザーあたりの発行上限。 */
const MAX_TOKENS_PER_USER = 10;

export const apiTokenRoutes = new Hono<App>();

// トークンは外部 LLM 操作 API 専用なので、LLM_EXT_ENABLED が無効なら封鎖する。
apiTokenRoutes.use("*", async (c, next) => {
  if (!llmExtEnabled(c.env)) return c.notFound();
  await next();
});

apiTokenRoutes.use("*", requireUser);

function toToken(row: typeof userApiTokens.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

apiTokenRoutes.get("/", async (c) => {
  const rows = await getDb(c.env.DB)
    .select()
    .from(userApiTokens)
    .where(eq(userApiTokens.userId, c.get("user").id))
    .orderBy(desc(userApiTokens.createdAt));
  return c.json({ tokens: rows.map(toToken) });
});

apiTokenRoutes.post("/", async (c) => {
  const parsed = apiTokenInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  const db = getDb(c.env.DB);
  const userId = c.get("user").id;
  const existing = await db
    .select({ id: userApiTokens.id })
    .from(userApiTokens)
    .where(eq(userApiTokens.userId, userId));
  if (existing.length >= MAX_TOKENS_PER_USER) {
    return c.json({ error: "token_limit" }, 400);
  }

  const secret = generateApiToken();
  const id = crypto.randomUUID();
  const [created] = await db
    .insert(userApiTokens)
    .values({
      id,
      userId,
      name: parsed.data.name,
      tokenHash: await hashApiToken(secret),
      createdAt: new Date(),
    })
    .returning();

  // 平文のトークンは応答にも履歴にも載せない (hash も載せない)。
  await recordAudit(db, userId, "create", "apiToken", id, null, { name: created!.name });
  return c.json({ token: toToken(created!), secret }, 201);
});

apiTokenRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const userId = c.get("user").id;
  // 所有権は WHERE に入れる (id だけの削除だと他ユーザーのトークンを失効させられる)。
  const [deleted] = await db
    .delete(userApiTokens)
    .where(and(eq(userApiTokens.id, id), eq(userApiTokens.userId, userId)))
    .returning();
  if (!deleted) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, userId, "delete", "apiToken", id, { name: deleted.name }, null);
  return c.body(null, 204);
});
