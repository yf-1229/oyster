import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { pushSubscriptions } from "../db/schema";
import { checkPushEndpoint } from "../../shared/url";
import { requireUser } from "../middleware";
import { vapidKeys } from "../push";
import type { App } from "../types";
import { pushSubscribeInput, pushUnsubscribeInput } from "../validation";

/** 1 ユーザーあたりの購読上限 (端末数)。 */
const MAX_SUBSCRIPTIONS_PER_USER = 10;

export const pushRoutes = new Hono<App>();

pushRoutes.use("*", requireUser);

pushRoutes.get("/key", (c) => {
  const keys = vapidKeys(c.env);
  return c.json({ publicKey: keys?.publicKey ?? null });
});

pushRoutes.post("/subscribe", async (c) => {
  const keys = vapidKeys(c.env);
  if (!keys) return c.json({ error: "push_not_configured" }, 503);

  const parsed = pushSubscribeInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }

  // Worker が実際に POST する URL なので登録時にも検証する (SSRF 対策)。
  // https のみ・内部/プライベートアドレスは拒否。
  const endpointCheck = checkPushEndpoint(parsed.data.endpoint);
  if (!endpointCheck.ok) {
    return c.json({ error: "invalid_endpoint", reason: endpointCheck.reason }, 400);
  }

  const db = getDb(c.env.DB);
  const userId = c.get("user").id;
  const { endpoint, keys: subscriptionKeys } = parsed.data;

  const [existing] = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint))
    .limit(1);
  if (existing) {
    // 端末の再購読。別ユーザーの行だったら乗っ取りになるため自分の行のみ更新する。
    const [updated] = await db
      .update(pushSubscriptions)
      .set({ userId, p256dh: subscriptionKeys.p256dh, auth: subscriptionKeys.auth })
      .where(and(eq(pushSubscriptions.id, existing.id), eq(pushSubscriptions.userId, userId)))
      .returning({ id: pushSubscriptions.id });
    if (!updated) return c.json({ error: "endpoint_taken" }, 409);
    return c.json({ ok: true });
  }

  // 検証を通らない古い行 (http や内部アドレス) は端末数の枠を消費しないよう先に掃除する。
  const mine = await db
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  const stale = mine.filter((row) => !checkPushEndpoint(row.endpoint).ok);
  if (stale.length) {
    await db
      .delete(pushSubscriptions)
      .where(
        inArray(
          pushSubscriptions.id,
          stale.map((row) => row.id),
        ),
      );
  }
  if (mine.length - stale.length >= MAX_SUBSCRIPTIONS_PER_USER) {
    return c.json({ error: "subscription_limit" }, 400);
  }

  await db
    .insert(pushSubscriptions)
    .values({
      id: crypto.randomUUID(),
      userId,
      endpoint,
      p256dh: subscriptionKeys.p256dh,
      auth: subscriptionKeys.auth,
      createdAt: new Date(),
    })
    // 同一 endpoint の競合で他人の購読行を乗っ取らない (check-then-insert の窓を塞ぐ)。
    .onConflictDoNothing({ target: pushSubscriptions.endpoint });
  const [stored] = await db
    .select({ userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint))
    .limit(1);
  if (stored && stored.userId !== userId) return c.json({ error: "endpoint_taken" }, 409);
  return c.json({ ok: true }, 201);
});

pushRoutes.post("/unsubscribe", async (c) => {
  const parsed = pushUnsubscribeInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  await getDb(c.env.DB)
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.endpoint, parsed.data.endpoint),
        eq(pushSubscriptions.userId, c.get("user").id),
      ),
    );
  return c.json({ ok: true });
});
