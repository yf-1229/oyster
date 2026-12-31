import { eq, like, or, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { getAuth, handleAuthRequest, signInGuest } from "./auth";
import { cleanupAuthRows } from "./auth-cleanup";
import { consumeAuthRateLimit } from "./auth-rate-limit";
import { consumeOtpEmailGlobal } from "./cost-limits";
import {
  authRequestErrorResponse,
  normalizedAuthEmail,
  parseAuthRequest,
  publicOtpType,
  type ParsedAuthRequest,
} from "./auth-request";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import {
  account,
  calendarFeedTokens,
  groupMemberLevels,
  groupMembers,
  notifications,
  pushSubscriptions,
  session,
  taskAssignees,
  user,
  userApiTokens,
  verification,
} from "./db/schema";
import { requireSession, requireUser } from "./middleware";
import { broadcast } from "./realtime";
import { llmExtEnabled, tallyEnabled } from "./features";
import { extOpenApiSchema } from "./openapi";
import { securityHeaders, verifyOrigin } from "./security";
import { apiTokenRoutes } from "./routes/api-tokens";
import { calendarFeedIcsHandler, calendarFeedRoutes } from "./routes/calendar-feed";
import { extRoutes } from "./routes/ext";
import { adminRoutes } from "./routes/admin";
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
import type { App, Bindings } from "./types";
import { runDigests } from "./digest";
import { applyWithdrawal } from "./withdrawal";
import {
  cleanupExpiredFunnelIdentifiers,
  recordFunnelEventSafe,
  scheduleFunnel,
} from "./funnel";
import { meDeleteInput, meSettingsInput } from "./validation";
import { deletedUserEmail, isDeletedUserEmail } from "../shared/domain";

export { TeamRoom } from "./room";

const app = new Hono<App>();

async function withAuthBody(
  c: Context<App>,
  handler: (parsed: ParsedAuthRequest) => Promise<Response>,
  options: { allowEmpty?: boolean } = {},
): Promise<Response> {
  try {
    return await handler(await parseAuthRequest(c.req.raw, options));
  } catch (error) {
    const response = authRequestErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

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

// メールアドレス変更は、アクティブな (ゲストでない) メンバーだけが使える。
// better-auth のエンドポイントはセッションがあれば通るため、ここでアプリ層の条件を課す。
for (const path of [
  "/api/auth/email-otp/request-email-change",
  "/api/auth/email-otp/change-email",
]) {
  app.on("POST", path, async (c) =>
    withAuthBody(c, async ({ request, body }) => {
      const session = await getAuth(c.env).api.getSession({ headers: request.headers });
      if (!session) return c.json({ error: "unauthorized" }, 401);
      const user = session.user as unknown as { email: string; emailVerified: boolean; status: string };
      const guestEmail = (c.env.GUEST_EMAIL ?? "guest@example.com").trim().toLowerCase();
      const preview = user.email.trim().toLowerCase() === guestEmail;
      if (!user.emailVerified || user.status !== "active" || preview) {
        return c.json({ error: "forbidden" }, 403);
      }
      const newEmail = normalizedAuthEmail(body, "newEmail");
      if (!newEmail) return c.json({ error: "invalid_email" }, 400);
      const check = async (key: string, max: number) => {
        const limit = await consumeAuthRateLimit(getDb(c.env.DB), key, 300, max);
        return limit.allowed
          ? null
          : c.json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
      };
      if (path.endsWith("request-email-change")) {
        const currentEmail = user.email.trim().toLowerCase();
        const currentLimited = await check(`otp-verify:email-change-current:${session.user.id}:${currentEmail}`, 10);
        if (currentLimited) return currentLimited;
        const sendLimited = await check(`otp-send:change-email:${session.user.id}:${newEmail}`, 5);
        if (sendLimited) return sendLimited;
        // 宛先別制限を通った後に、全体の OTP メール上限でも止める。
        const global = await consumeOtpEmailGlobal(c.env);
        if (!global.allowed) {
          return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(global.retryAfter) });
        }
      } else {
        const verifyLimited = await check(`otp-verify:change-email:${session.user.id}:${newEmail}`, 10);
        if (verifyLimited) return verifyLimited;
      }
      return handleAuthRequest(c.env, request);
    }),
  );
}

// OTP 送信は宛先別にも D1 で制限する。IP を分散しても同じ宛先への連打を止める。
// 公開する type はパスワードを復活させない sign-in / email-verification だけ。
app.post("/api/auth/email-otp/send-verification-otp", async (c) =>
  withAuthBody(c, async ({ request, body }) => {
    const type = publicOtpType(body);
    if (!type) return c.json({ error: "invalid_otp_type" }, 400);
    const email = normalizedAuthEmail(body);
    if (!email) return c.json({ error: "invalid_email" }, 400);
    const limit = await consumeAuthRateLimit(getDb(c.env.DB), `otp-send:${type}:${email}`, 300, 5);
    if (!limit.allowed) {
      return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
    }
    // 宛先別制限を通った後に、全体の OTP メール上限でも止める。
    const global = await consumeOtpEmailGlobal(c.env);
    if (!global.allowed) {
      return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(global.retryAfter) });
    }
    const response = await handleAuthRequest(c.env, request);
    // 認証開始をファネルに記録する。記録はレスポンス後 (waitUntil) で、認証自体の成否には影響させない。
    if (type === "sign-in" && response.status < 400) {
      scheduleFunnel(
        c,
        recordFunnelEventSafe(getDb(c.env.DB), {
          eventKey: "signup_requested",
          // トラッキング Cookie 廃止に伴い、cookie 由来の識別子は付けない。
          subjectId: null,
        }),
      );
    }
    return response;
  }),
);

// 照合も宛先別に制限し、分散 IP でも同じアカウントへ 10 回 / 5 分を超えさせない。
// verify-email は旧データの未確認アカウントが StatusPage で使う。sign-in とは OTP の type が違う。
for (const path of ["/api/auth/sign-in/email-otp", "/api/auth/email-otp/verify-email"]) {
  app.post(path, async (c) =>
    withAuthBody(c, async ({ request, body }) => {
      const email = normalizedAuthEmail(body);
      if (!email) return c.json({ error: "invalid_email" }, 400);
      const limit = await consumeAuthRateLimit(getDb(c.env.DB), `otp-verify:${email}`, 300, 10);
      if (!limit.allowed) {
        return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
      }
      return handleAuthRequest(c.env, request);
    }),
  );
}

// 画面が使う経路だけを公開し、未使用の password reset / 汎用 account API を露出しない。
app.get("/api/auth/get-session", (c) => handleAuthRequest(c.env, c.req.raw));
app.post("/api/auth/sign-out", (c) =>
  withAuthBody(c, ({ request }) => handleAuthRequest(c.env, request), { allowEmpty: true }),
);

app.get("/api/me", requireSession, (c) => c.json({ user: c.get("user") }));

app.patch("/api/me", requireUser, async (c) => {
  const parsed = meSettingsInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  const { aiEnabled, aiFeaturesEnabled, name, digestFrequency, digestHour, digestWeekday, locale } =
    parsed.data;
  const [updated] = await getDb(c.env.DB)
    .update(user)
    .set({
      ...(aiEnabled !== undefined ? { aiEnabled } : {}),
      ...(aiFeaturesEnabled !== undefined ? { aiFeaturesEnabled } : {}),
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

  const dataDeletion = parsed.data.dataDeletion ?? "keep";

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
    aiFeaturesEnabled: current.aiFeaturesEnabled,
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
      aiFeaturesEnabled: false,
      updatedAt: now,
    })
    .where(eq(user.id, me.id))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  // 退会に伴うデータ削除。対象はサーバー側で本人の作成物と唯一メンバー/唯一管理者の
  // グループに限定し、メンバー行を消す前に broadcast まで済ませる。
  const withdrawal = await applyWithdrawal(db, c.env, me.id, dataDeletion);

  // OTP identifier は依頼時の lowercase email で作られる。旧データの大文字小文字にも合わせる。
  const otpEmail = current.email.trim().toLowerCase();
  await db.batch([
    db.delete(session).where(eq(session.userId, me.id)),
    db.delete(verification).where(or(
      eq(verification.identifier, `sign-in-otp-${otpEmail}`),
      eq(verification.identifier, `email-verification-otp-${otpEmail}`),
      eq(verification.identifier, `forget-password-otp-${otpEmail}`),
      like(verification.identifier, `change-email-otp-${me.id}:%`),
    )),
    db.delete(account).where(eq(account.userId, me.id)),
    db.delete(notifications).where(eq(notifications.userId, me.id)),
    db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, me.id)),
    db.delete(userApiTokens).where(eq(userApiTokens.userId, me.id)),
    db.delete(calendarFeedTokens).where(eq(calendarFeedTokens.userId, me.id)),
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
      aiFeaturesEnabled: updated.aiFeaturesEnabled,
    },
  );
  await broadcast(c.env, { entity: "user", id: me.id, action: "delete", userId: me.id });
  return c.json({ ok: true, withdrawal });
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
app.route("/api/me/calendar-feed", calendarFeedRoutes);
// iCal 購読フィード本体。認証不要 (トークン照合のみ) なので requireUser はかけない。
app.get("/api/calendar-feed/:token", calendarFeedIcsHandler);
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
    ctx.waitUntil(
      cleanupAuthRows(getDb(env.DB))
        .then(() => console.log(JSON.stringify({ event: "auth_cleanup" })))
        .catch((error) =>
          console.error(JSON.stringify({ event: "auth_cleanup_failed", message: String(error) })),
        ),
    );
  },
} satisfies ExportedHandler<Bindings>;
