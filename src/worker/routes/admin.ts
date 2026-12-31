import { and, eq, ne, notLike } from "drizzle-orm";
import { Hono } from "hono";
import { PRODUCT_NAME } from "../../shared/brand";
import { DELETED_USER_EMAIL_SUFFIX } from "../../shared/domain";
import { translate } from "../../shared/i18n";
import { recordAudit } from "../audit";
import { getDb } from "../db/client";
import { user as users } from "../db/schema";
import { recordUserApprovedSafe, scheduleFunnel, weeklyFunnel } from "../funnel";
import { requireOwner, requireUser } from "../middleware";
import { broadcast } from "../realtime";
import type { App, Bindings } from "../types";

export const adminRoutes = new Hono<App>();

adminRoutes.use("*", requireUser, requireOwner);

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  status: users.status,
  emailVerified: users.emailVerified,
  createdAt: users.createdAt,
};

/** 承認完了の通知メールを本人へ送る。送信失敗しても承認自体は成功として扱う。 */
async function sendApprovalEmail(env: Bindings, to: string, locale: string | null): Promise<void> {
  const lang = locale === "en" ? "en" : "ja";
  const subject = translate(lang, "email.approved.subject", { product: PRODUCT_NAME });
  const lead = translate(lang, "email.approved.lead", { product: PRODUCT_NAME });
  const body = translate(lang, "email.approved.body");
  const openLabel = translate(lang, "email.approved.open", { product: PRODUCT_NAME });
  const base = env.BETTER_AUTH_URL?.startsWith("http") ? env.BETTER_AUTH_URL : "";
  const html = [
    `<p>${lead}</p>`,
    `<p>${body}</p>`,
    `<p><a href="${base}/home">${openLabel}</a></p>`,
  ].join("");

  if (!env.RESEND_API_KEY) {
    console.log(JSON.stringify({ event: "approval_email_dev", to, subject }));
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM ?? `${PRODUCT_NAME} <onboarding@resend.dev>`,
        to,
        subject,
        html,
      }),
    });
    if (!res.ok) {
      console.error(JSON.stringify({
        event: "approval_email_failed",
        status: res.status,
        body: await res.text(),
      }));
    }
  } catch (error) {
    console.error(JSON.stringify({ event: "approval_email_error", message: String(error) }));
  }
}

adminRoutes.get("/users", async (c) => {
  const db = getDb(c.env.DB);
  // 運営に必要なのは承認・停止の対象だけ。アクティブなユーザーの情報は出さない。
  const rows = await db
    .select(userColumns)
    .from(users)
    // 退会済み (匿名化された) ユーザーは管理対象から外す
    .where(and(notLike(users.email, `%${DELETED_USER_EMAIL_SUFFIX}`), ne(users.status, "active")));
  return c.json({ users: rows });
});

/** サインアップファネルの週次集計 (直近 12 週)。owner だけが読める。 */
adminRoutes.get("/funnel", async (c) => {
  const requested = Number.parseInt(c.req.query("weeks") ?? "12", 10);
  const weeks = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 52) : 12;
  return c.json({ weeks: await weeklyFunnel(getDb(c.env.DB), Date.now(), weeks) });
});

adminRoutes.post("/users/:id/approve", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");

  const [target] = await db
    .select({ email: users.email, emailVerified: users.emailVerified, status: users.status, locale: users.locale })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);

  if (!target) return c.json({ error: "not_found" }, 404);
  if (!target.emailVerified) return c.json({ error: "email_not_verified" }, 400);

  const [updated] = await db
    .update(users)
    .set({ status: "active", updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning(userColumns);

  await recordAudit(db, c.get("user").id, "approve", "user", id, {
    status: target.status,
  }, { status: updated!.status });
  await broadcast(c.env, { entity: "user", id, action: "update", userId: id });
  if (target.status !== "active") {
    scheduleFunnel(c, recordUserApprovedSafe(db, id, null));
    // pending → active のときだけ本人へ承認完了メールを送る。送信失敗は承認を妨げない。
    c.executionCtx.waitUntil(sendApprovalEmail(c.env, target.email, target.locale));
  }
  return c.json({ user: updated });
});

adminRoutes.post("/users/:id/suspend", async (c) => {
  const id = c.req.param("id");
  if (id === c.get("user").id) return c.json({ error: "cannot_suspend_self" }, 400);

  const db = getDb(c.env.DB);
  const [target] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!target) return c.json({ error: "not_found" }, 404);

  const [updated] = await db
    .update(users)
    .set({ status: "suspended", updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning(userColumns);

  await recordAudit(db, c.get("user").id, "suspend", "user", id, {
    status: target.status,
  }, { status: updated!.status });
  await broadcast(c.env, { entity: "user", id, action: "update", userId: id });
  return c.json({ user: updated });
});
