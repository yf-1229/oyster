import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { getAuth, signInGuest } from "./auth";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import {
  account,
  calendarConnections,
  calendarFeedTokens,
  groupMemberLevels,
  groupMembers,
  notifications,
  pushSubscriptions,
  session,
  taskAssignees,
  user,
  userApiTokens,
} from "./db/schema";
import { requireSession, requireUser } from "./middleware";
import { broadcast } from "./realtime";
import { llmExtEnabled, tallyEnabled } from "./features";
import { extOpenApiSchema } from "./openapi";
import { securityHeaders, verifyOrigin } from "./security";
import { apiTokenRoutes } from "./routes/api-tokens";
import { extRoutes } from "./routes/ext";
import { adminRoutes } from "./routes/admin";
import { calendarFeedRoutes, calendarRoutes } from "./routes/calendar";
import { agendaRoutes } from "./routes/agenda";
import { automationRoutes } from "./routes/automations";
import { digestRoutes } from "./routes/digest";
import { commentRoutes } from "./routes/comments";
import { decisionRoutes } from "./routes/decisions";
import { eventRoutes } from "./routes/events";
import { exportRoutes } from "./routes/export";
import { fileRoutes } from "./routes/files";
import { funnelRoutes } from "./routes/funnel";
import { goWithMeRoutes } from "./routes/go-with-me";
import { groupRoutes } from "./routes/groups";
import { historyRoutes } from "./routes/history";
import { labelRoutes } from "./routes/labels";
import { logRoutes } from "./routes/logs";
import { memberRoutes } from "./routes/members";
import { newsRoutes } from "./routes/news";
import { notificationRoutes } from "./routes/notifications";
import { permissionRoutes } from "./routes/permissions";
import { searchRoutes } from "./routes/search";
import { pushRoutes } from "./routes/push";
import { surveyRoutes } from "./routes/surveys";
import { tallyRoutes } from "./routes/tally";
import { taskRoutes } from "./routes/tasks";
import { templateRoutes } from "./routes/templates";
import { viewRoutes } from "./routes/views";
import type { App, Bindings } from "./types";
import { runDigests } from "./digest";
import {
  cleanupExpiredFunnelIdentifiers,
  FUNNEL_ANON_COOKIE,
  funnelSubjectFromCookie,
  recordFunnelEventSafe,
  scheduleFunnel,
} from "./funnel";
import { meDeleteInput, meSettingsInput } from "./validation";
import { deletedUserEmail, isDeletedUserEmail } from "../shared/domain";

export { TeamRoom } from "./room";

const app = new Hono<App>();

app.use("/api/*", securityHeaders, verifyOrigin);

app.get("/api/health", (c) =>
  c.json({ ok: true, features: { llmExt: llmExtEnabled(c.env), tally: tallyEnabled(c.env) } }),
);

app.post("/api/auth/guest", async (c) => {
  const key = `guest:${c.req.header("cf-connecting-ip") ?? "unknown"}`;
  const { success } = await c.env.GUEST_RATE_LIMIT.limit({ key });
  if (!success) return c.json({ error: "rate_limited" }, 429);
  return signInGuest(c.env);
});

// メールアドレス変更と Google 連携は、アクティブな (ゲストでない) メンバーだけが使える。
// better-auth のエンドポイントはセッションがあれば通るため、ここでアプリ層の条件を課す。
for (const path of [
  "/api/auth/email-otp/request-email-change",
  "/api/auth/email-otp/change-email",
  "/api/auth/link-social",
]) {
  app.on("POST", path, async (c) => {
    const session = await getAuth(c.env).api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const user = session.user as unknown as { emailVerified: boolean; status: string };
    if (!user.emailVerified || user.status === "suspended") {
      return c.json({ error: "forbidden" }, 403);
    }
    return getAuth(c.env).handler(c.req.raw);
  });
}

// OTP / Google の認証開始をファネルに記録する。記録はレスポンス後 (waitUntil) で、
// 認証自体の成否には影響させない。匿名 id は site-visit が置いた短命 cookie だけ。
for (const path of ["/api/auth/email-otp/send-verification-otp", "/api/auth/sign-in/social"]) {
  app.post(path, async (c) => {
    const response = await getAuth(c.env).handler(c.req.raw);
    if (response.status < 400) {
      scheduleFunnel(
        c,
        recordFunnelEventSafe(getDb(c.env.DB), {
          eventKey: "signup_requested",
          subjectId: funnelSubjectFromCookie(getCookie(c, FUNNEL_ANON_COOKIE)),
        }),
      );
    }
    return response;
  });
}

app.on(["GET", "POST"], "/api/auth/*", (c) => getAuth(c.env).handler(c.req.raw));

app.get("/api/me", requireSession, (c) => c.json({ user: c.get("user") }));

/** ログイン手段の連携状態。Google 連携の表示・変更 UI が使う。 */
app.get("/api/me/accounts", requireUser, async (c) => {
  const rows = await getDb(c.env.DB)
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, c.get("user").id), eq(account.providerId, "google")));
  return c.json({
    google: rows.length > 0,
    googleEnabled: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
  });
});

app.patch("/api/me", requireUser, async (c) => {
  const parsed = meSettingsInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  const { aiEnabled, name, digestFrequency, digestHour, digestWeekday, locale } = parsed.data;
  const [updated] = await getDb(c.env.DB)
    .update(user)
    .set({
      ...(aiEnabled !== undefined ? { aiEnabled } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(digestFrequency !== undefined ? { digestFrequency } : {}),
      ...(digestHour !== undefined ? { digestHour } : {}),
      ...(digestWeekday !== undefined ? { digestWeekday } : {}),
      ...(locale !== undefined ? { locale } : {}),
      updatedAt: new Date(),
    })
    .where(eq(user.id, c.get("user").id))
    .returning();
  return c.json({ user: updated });
});

app.delete("/api/me", requireUser, async (c) => {
  const me = c.get("user");
  if (me.role === "owner") return c.json({ error: "cannot_delete_owner" }, 400);

  const parsed = meDeleteInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  if (parsed.data.email.toLowerCase() !== me.email.toLowerCase()) {
    return c.json({ error: "email_mismatch" }, 400);
  }

  const db = getDb(c.env.DB);
  const [current] = await db.select().from(user).where(eq(user.id, me.id)).limit(1);
  if (!current) return c.json({ error: "not_found" }, 404);
  if (isDeletedUserEmail(current.email)) return c.json({ error: "not_found" }, 404);

  const before = {
    name: current.name,
    email: current.email,
    image: current.image,
    status: current.status,
    aiEnabled: current.aiEnabled,
  };
  const now = new Date();
  const [updated] = await db
    .update(user)
    .set({
      name: "退会したユーザー",
      email: deletedUserEmail(me.id),
      image: null,
      status: "suspended",
      aiEnabled: false,
      updatedAt: now,
    })
    .where(eq(user.id, me.id))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await db.batch([
    db.delete(session).where(eq(session.userId, me.id)),
    db.delete(account).where(eq(account.userId, me.id)),
    db.delete(notifications).where(eq(notifications.userId, me.id)),
    db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, me.id)),
    db.delete(calendarConnections).where(eq(calendarConnections.userId, me.id)),
    db.delete(calendarFeedTokens).where(eq(calendarFeedTokens.userId, me.id)),
    db.delete(userApiTokens).where(eq(userApiTokens.userId, me.id)),
    db.delete(groupMembers).where(eq(groupMembers.userId, me.id)),
    db.delete(groupMemberLevels).where(eq(groupMemberLevels.userId, me.id)),
    db.delete(taskAssignees).where(eq(taskAssignees.userId, me.id)),
  ]);
  // 旧列 tasks.assignee_id はスキーマから外れているため生 SQL で NULL に戻す。
  await db.run(sql`UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ${me.id}`);

  await recordAudit(
    db,
    me.id,
    "delete",
    "user",
    me.id,
    before,
    {
      name: updated.name,
      email: updated.email,
      image: updated.image,
      status: updated.status,
      aiEnabled: updated.aiEnabled,
    },
  );
  await broadcast(c.env, { entity: "user", id: me.id, action: "delete" });
  return c.json({ ok: true });
});

app.get("/api/ws", requireUser, async (c) => {
  if (c.req.header("upgrade") !== "websocket") {
    return c.json({ error: "upgrade_required" }, 426);
  }
  const origin = c.req.header("origin");
  if (origin) {
    const allowed = new Set<string>();
    try {
      allowed.add(new URL(c.req.url).host);
      allowed.add(new URL(c.env.BETTER_AUTH_URL).host);
    } catch {
      // ignore malformed URLs
    }
    try {
      if (!allowed.has(new URL(origin).host)) return c.json({ error: "invalid_origin" }, 403);
    } catch {
      return c.json({ error: "invalid_origin" }, 403);
    }
  }
  const room = c.env.TEAM_ROOM.get(c.env.TEAM_ROOM.idFromName("team"));
  const user = c.get("user");
  const headers = new Headers(c.req.raw.headers);
  headers.set("x-collab-user", JSON.stringify({ id: user.id, name: user.name, role: user.role }));
  return room.fetch(new Request(c.req.raw, { headers }));
});

app.route("/api/tasks", taskRoutes);
app.route("/api/agenda", agendaRoutes);
app.route("/api/templates", templateRoutes);
app.route("/api/automations", automationRoutes);
app.route("/api/views", viewRoutes);
app.route("/api/digest", digestRoutes);

// 外部 LLM 操作 API。OpenAPI スキーマは認証なしで配布する (LLM_EXT_ENABLED が無効なら封鎖)。
app.get("/api/ext/openapi.json", (c) => {
  if (!llmExtEnabled(c.env)) return c.notFound();
  let base = c.env.BETTER_AUTH_URL;
  if (!base) base = new URL(c.req.url).origin;
  return c.json(extOpenApiSchema(base));
});
app.route("/api/ext", extRoutes);
app.route("/api/me/api-tokens", apiTokenRoutes);
app.route("/api/members", memberRoutes);
app.route("/api/comments", commentRoutes);
app.route("/api/decisions", decisionRoutes);
app.route("/api/events", eventRoutes);
app.route("/api/logs", logRoutes);
app.route("/api/files", fileRoutes);
app.route("/api/funnel", funnelRoutes);
app.route("/api/go-with-me", goWithMeRoutes);
app.route("/api/history", historyRoutes);
app.route("/api/notifications", notificationRoutes);
app.route("/api/push", pushRoutes);
app.route("/api/tally", tallyRoutes);
app.route("/api/calendar", calendarFeedRoutes);
app.route("/api/calendar", calendarRoutes);
app.route("/api/export", exportRoutes);
app.route("/api/groups", groupRoutes);
app.route("/api/permissions", permissionRoutes);
app.route("/api/search", searchRoutes);
app.route("/api/surveys", surveyRoutes);
app.route("/api/news", newsRoutes);
app.route("/api/labels", labelRoutes);
app.route("/api/admin", adminRoutes);

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  console.error(JSON.stringify({ message: err.message, stack: err.stack }));
  return c.json({ error: "internal" }, 500);
});

export default {
  fetch: app.fetch,
  /** 毎時起動のメールダイジェスト。各ユーザーの設定した時刻 (JST) に送る。 */
  async scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(runDigests(env).then((result) => console.log(JSON.stringify({ event: "digest_run", ...result }))));
    // ファネルの識別子は 30 日で落とす。イベント行は週次集計のため残す。
    ctx.waitUntil(
      cleanupExpiredFunnelIdentifiers(getDb(env.DB))
        .then(() => console.log(JSON.stringify({ event: "funnel_cleanup" })))
        .catch((error) =>
          console.error(JSON.stringify({ event: "funnel_cleanup_failed", message: String(error) })),
        ),
    );
  },
} satisfies ExportedHandler<Bindings>;
