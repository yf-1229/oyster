import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { news, notifications, user } from "../db/schema";
import { scrubUserId, visibleUserIdSet } from "../groups";
import { requireUser } from "../middleware";
import { pushToUser, pushTitle } from "../push";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { newsInput, newsPatch } from "../validation";

export const newsRoutes = new Hono<App>();

newsRoutes.use("*", requireUser);

newsRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  // お知らせは運営からの全ユーザー向け配信なので、組織では絞らない。
  const rows = await db
    .select()
    .from(news)
    .where(isNull(news.deletedAt))
    .orderBy(desc(news.createdAt))
    .limit(100);
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({
    news: rows.map((row) => ({ ...row, createdBy: scrubUserId(row.createdBy, visible) })),
  });
});

newsRoutes.post("/", async (c) => {
  const parsed = newsInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  if (c.get("user").role !== "owner") {
    return c.json({ error: "forbidden" }, 403);
  }
  const now = new Date();
  const [created] = await db
    .insert(news)
    .values({
      id: crypto.randomUUID(),
      ...parsed.data,
      // 組織の概念は UI に出さない。配信も全ユーザーなので内部 org は固定値で持つ。
      orgId: "org-default",
      createdBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!created) return c.json({ error: "internal_error" }, 500);

  try {
    // 配信先は全ユーザー (お知らせはテナントを跨ぐ運営からの連絡)。
    const recipients = await db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.status, "active"), ne(user.id, c.get("user").id)));
    if (recipients.length > 0) {
      const payload = JSON.stringify({ newsId: created.id, title: created.title });
      const createdAt = new Date();
      const rows = recipients.map((recipient) => ({
        id: crypto.randomUUID(),
        userId: recipient.id,
        type: "news_posted",
        payload,
        createdAt,
      }));
      // D1 allows 100 bound parameters per statement; 5 columns x 20 rows = 100.
      for (let start = 0; start < rows.length; start += 20) {
        await db.insert(notifications).values(rows.slice(start, start + 20));
      }
      await broadcast(c.env, { entity: "notification", id: "news", action: "create" });
      const message = {
        type: "news_posted",
        title: pushTitle("news_posted"),
        body: created.title,
        url: "/home",
      };
      for (const recipient of recipients) {
        await pushToUser(db, c.env, recipient.id, message);
      }
    }
  } catch {
    // 通知失敗で投稿を失敗させない
  }

  return c.json({ news: created }, 201);
});

newsRoutes.patch("/:id", async (c) => {
  const parsed = newsPatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  if (c.get("user").role !== "owner") {
    return c.json({ error: "forbidden" }, 403);
  }
  const [updated] = await db
    .update(news)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(news.id, c.req.param("id")), isNull(news.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ news: { ...updated, createdBy: scrubUserId(updated.createdBy, visible) } });
});

newsRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  if (c.get("user").role !== "owner") {
    return c.json({ error: "forbidden" }, 403);
  }
  const [deleted] = await db
    .update(news)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(news.id, c.req.param("id")), isNull(news.deletedAt)))
    .returning({ id: news.id });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  return c.body(null, 204);
});
