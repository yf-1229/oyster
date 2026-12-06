import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { ASSIGNEE_SELECTORS, PRIORITY_LABELS, type AssigneeSelector, type Priority } from "../shared/tasks";
import { getDb } from "./db/client";
import {
  attendance,
  calendarConnections,
  calendarFeedTokens,
  events,
  groupMemberLevels,
  groupMembers,
  tasks,
  taskAssignees,
  user,
} from "./db/schema";
import type { Bindings } from "./types";

/** Google OAuth と Calendar API v3 のエンドポイント。 */
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

/** 自分のイベントを識別する extendedProperties (private) のキー。 */
const EXT_KEY_OCLABO_USER = "oclaboUser";
const EXT_KEY_OCLABO_ID = "oclaboId";
const EXT_KEY_OCLABO_HASH = "oclaboHash";

const TASK_DURATION_MINUTES = 60;
const EVENT_DEFAULT_DURATION_MINUTES = 60;

type Db = ReturnType<typeof getDb>;

export function googleCalendarConfigured(env: Bindings): boolean {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function calendarRedirectUri(env: Bindings): string {
  return `${env.BETTER_AUTH_URL}/api/calendar/callback`;
}

export function googleConsentUrl(env: Bindings): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: calendarRedirectUri(env),
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope: CALENDAR_SCOPES,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// 純粋関数: JST 文字列 ⇄ Google カレンダーの日時表現

export type CalendarTime = { dateTime: string } | { date: string };

/** JST の "YYYY-MM-DDTHH:mm" に分を足して、同じ形式で返す。 */
export function addJstMinutes(value: string, minutes: number): string {
  const [date = "", time = ""] = value.slice(0, 16).split("T");
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  // JST の壁時計をそのまま UTC として扱えば、toISOString も同じ壁時計を返す
  const at = Date.UTC(year, month - 1, day, hour, minute) + minutes * 60000;
  return new Date(at).toISOString().slice(0, 16);
}

function endOfStartDay(value: string): string {
  return `${addJstMinutes(`${value.slice(0, 10)}T00:00`, 24 * 60).slice(0, 10)}`;
}

/** 同期対象の内容ハッシュ。UI 表示やリンクも含めて変化を検出する。 */
export function contentHash(parts: unknown[]): string {
  let hash = 5381;
  const text = JSON.stringify(parts);
  for (let i = 0; i < text.length; i += 1) {
    hash = (Math.imul(hash, 33) + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

// ---------------------------------------------------------------------------
// 純粋関数: 予定の生成

export type CalendarItem = {
  oclaboId: string;
  summary: string;
  description: string;
  location: string | null;
  start: CalendarTime;
  end: CalendarTime;
  hash: string;
  /** 最終更新。ICS フィードの DTSTAMP に使う (Google API 側では未使用)。 */
  updatedAt?: Date;
};

export type TaskSource = {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  dueDate: string | null;
};

/** 期限付きタスク → 期限の時刻イベント (1 時間)。期限なしは対象外。 */
export function taskCalendarItem(task: TaskSource, origin: string): CalendarItem | null {
  const due = task.dueDate?.slice(0, 16);
  if (!due) return null;
  const allDay = due.length === 10;
  const start = allDay ? { date: due } : { dateTime: `${due}:00+09:00` };
  const end = allDay ? { date: endOfStartDay(due) } : { dateTime: dateTimeEnd(due) };

  const priority = PRIORITY_LABELS[task.priority as Priority] ?? task.priority;
  const description = [
    `優先度: ${priority}`,
    task.description ?? "",
    `${origin}/`,
  ]
    .filter(Boolean)
    .join("\n");
  const summary = `[タスク] ${task.title}`;
  return {
    oclaboId: `task:${task.id}`,
    summary,
    description,
    location: null,
    start,
    end,
    hash: contentHash([summary, description, start, end]),
  };
}

function dateTimeEnd(due: string): string {
  return `${addJstMinutes(due.slice(0, 16), TASK_DURATION_MINUTES)}:00+09:00`;
}

export type EventSource = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  description: string | null;
};

/** 出席イベント → カレンダーイベント。終了が開始以前なら 1 時間に補正する。 */
export function eventCalendarItem(
  event: EventSource,
  status: "yes" | "maybe",
  origin: string,
): CalendarItem {
  const startRaw = event.startsAt.slice(0, 16);
  const allDay = startRaw.length === 10;
  const endRaw = event.endsAt?.slice(0, 16) ?? "";
  let start: CalendarTime;
  let end: CalendarTime;
  if (allDay) {
    start = { date: startRaw };
    end = { date: endRaw.length === 10 && endRaw > startRaw ? endRaw : endOfStartDay(startRaw) };
  } else {
    start = { dateTime: `${startRaw}:00+09:00` };
    const validEnd = endRaw.length === 16 && endRaw > startRaw;
    end = {
      dateTime: validEnd
        ? `${endRaw}:00+09:00`
        : `${addJstMinutes(startRaw, EVENT_DEFAULT_DURATION_MINUTES)}:00+09:00`,
    };
  }
  const summary = status === "maybe" ? `[未定] ${event.title}` : `[出席] ${event.title}`;
  const description = [
    event.location ? `場所: ${event.location}` : "",
    `出欠: ${status === "maybe" ? "未定" : "出席"}`,
    event.description ?? "",
    `${origin}/`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    oclaboId: `event:${event.id}`,
    summary,
    description,
    location: event.location,
    start,
    end,
    hash: contentHash([summary, description, event.location, start, end]),
  };
}

// ---------------------------------------------------------------------------
// 純粋関数: 差分計画

export type GoogleEventRef = { googleId: string; oclaboId: string | null; hash: string | null };

/** Calendar API の list レスポンスから oclabo 起因の既存イベントを取り出す。 */
export function parseGoogleEventRefs(payload: unknown): GoogleEventRef[] {
  if (!payload || typeof payload !== "object") return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const refs: GoogleEventRef[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string") continue;
    const priv = (
      (record.extendedProperties as Record<string, unknown> | undefined)?.private ?? {}
    ) as Record<string, unknown>;
    refs.push({
      googleId: record.id,
      oclaboId: typeof priv[EXT_KEY_OCLABO_ID] === "string" ? priv[EXT_KEY_OCLABO_ID] : null,
      hash: typeof priv[EXT_KEY_OCLABO_HASH] === "string" ? priv[EXT_KEY_OCLABO_HASH] : null,
    });
  }
  return refs;
}

export type SyncPlan = {
  insert: CalendarItem[];
  update: Array<{ googleId: string; item: CalendarItem }>;
  remove: string[];
};

/** 既存イベントとあるべき姿を突き合わせて、作成・更新・削除を決める。 */
export function planSync(existing: GoogleEventRef[], desired: CalendarItem[]): SyncPlan {
  const byId = new Map<string, GoogleEventRef>();
  for (const ref of existing) {
    if (ref.oclaboId) byId.set(ref.oclaboId, ref);
  }
  const insert: CalendarItem[] = [];
  const update: Array<{ googleId: string; item: CalendarItem }> = [];
  for (const item of desired) {
    const ref = byId.get(item.oclaboId);
    if (!ref) {
      insert.push(item);
    } else if (ref.hash !== item.hash) {
      update.push({ googleId: ref.googleId, item });
    }
  }
  const desiredIds = new Set(desired.map((item) => item.oclaboId));
  const remove = existing
    .filter((ref) => ref.oclaboId && !desiredIds.has(ref.oclaboId))
    .map((ref) => ref.googleId);
  return { insert, update, remove };
}

// ---------------------------------------------------------------------------
// OAuth

export type GoogleTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string | null;
};

/** id_token の payload からメールアドレスを取り出す (署名検証は行わない)。 */
export function idTokenEmail(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  const encoded = idToken.split(".")[1];
  if (!encoded) return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    const payload = JSON.parse(json) as { email?: unknown };
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

async function tokenRequest(env: Bindings, body: Record<string, string>): Promise<GoogleTokens | null> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) {
    console.error(JSON.stringify({ event: "google_token_failed", status: res.status }));
    return null;
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    id_token?: string;
  };
  if (!data.access_token || !data.expires_in) return null;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? "",
    expiresAt: Date.now() + data.expires_in * 1000,
    email: idTokenEmail(data.id_token),
  };
}

export async function exchangeGoogleCode(env: Bindings, code: string): Promise<GoogleTokens | null> {
  return tokenRequest(env, {
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
    code,
    grant_type: "authorization_code",
    redirect_uri: calendarRedirectUri(env),
  });
}

async function refreshGoogleToken(
  env: Bindings,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number } | null> {
  const tokens = await tokenRequest(env, {
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (!tokens) return null;
  return { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt };
}

type Connection = typeof calendarConnections.$inferSelect;

async function validAccessToken(db: Db, env: Bindings, connection: Connection): Promise<string | null> {
  if (Date.now() < connection.expiresAt - 60000) return connection.accessToken;
  const refreshed = await refreshGoogleToken(env, connection.refreshToken);
  if (!refreshed) return null;
  await db
    .update(calendarConnections)
    .set({
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(calendarConnections.userId, connection.userId));
  return refreshed.accessToken;
}

// ---------------------------------------------------------------------------
// 同期

function parseSelectors(value: string): AssigneeSelector[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? ASSIGNEE_SELECTORS.filter((selector) => parsed.includes(selector))
      : [];
  } catch {
    return [];
  }
}

/** ユーザーに紐づく同期対象 (担当タスク + 出席/未定イベント) を組み立てる。 */
export async function desiredCalendarItems(
  db: Db,
  env: Bindings,
  userId: string,
): Promise<CalendarItem[]> {
  const origin = env.BETTER_AUTH_URL;
  const items: CalendarItem[] = [];

  const explicitRows = await db
    .select({ taskId: taskAssignees.taskId })
    .from(taskAssignees)
    .where(eq(taskAssignees.userId, userId));
  const explicit = new Set(explicitRows.map((row) => row.taskId));

  const [account] = await db
    .select({ role: user.role })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  // 担当者のワイルドカードはグループの段階で決める (manage を Admin として扱う)。
  const memberRows = await db
    .select({ groupId: groupMembers.groupId, level: groupMemberLevels.level })
    .from(groupMembers)
    .leftJoin(
      groupMemberLevels,
      and(
        eq(groupMemberLevels.groupId, groupMembers.groupId),
        eq(groupMemberLevels.userId, groupMembers.userId),
      ),
    )
    .where(and(eq(groupMembers.userId, userId), eq(groupMembers.status, "active")));
  if (memberRows.length === 0 && account?.role !== "owner") return [];
  const selectorRole: AssigneeSelector = account?.role === "owner" ? "owner" : "member";
  const membership = new Map(
    memberRows.map((row) => [
      row.groupId,
      account?.role === "owner" ? "owner" : row.level === "manage" ? "admin" : "member",
    ]),
  );

  const taskRows = await db
    .select()
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), isNotNull(tasks.dueDate), ne(tasks.status, "done")));
  for (const row of taskRows) {
    // 担当行が残っていても、承認済みで参加しているグループのタスクだけを載せる。
    // 脱退済み・承認待ちの担当や、所属の無い旧データは owner 以外に出さない。
    if (account?.role !== "owner" && !membership.has(row.groupId ?? "")) continue;
    const selectors = parseSelectors(row.assigneeSelectors);
    const bySelector = selectors.some((selector) => {
      if (!row.groupId) return false;
      const role = membership.get(row.groupId);
      // `all` は「そのグループの全員」なので、配るのはメンバーと owner だけ。
      // ここで membership を見ないと、他グループのタスクが自分のカレンダーに入る。
      if (selector === "all") return role !== undefined || account?.role === "owner";
      return role !== undefined && selector === role;
    });
    if (!explicit.has(row.id) && !bySelector) continue;
    const item = taskCalendarItem(
      {
        id: row.id,
        title: row.title,
        description: row.description,
        priority: row.priority,
        dueDate: row.dueDate,
      },
      origin,
    );
    if (item) {
      item.updatedAt = row.updatedAt;
      items.push(item);
    }
  }

  const attending = await db
    .select({ eventId: attendance.eventId, status: attendance.status })
    .from(attendance)
    .where(and(eq(attendance.userId, userId), inArray(attendance.status, ["yes", "maybe"])));
  const byStatus = new Map(attending.map((row) => [row.eventId, row.status]));
  const eventRows = attending.length
    ? await db
        .select()
        .from(events)
        .where(
          and(
            inArray(events.id, [...byStatus.keys()]),
            isNull(events.deletedAt),
            // 出欠行が脱退後も残っている場合に備え、今も所属しているグループの
            // イベントだけを載せる (owner は従来どおり全体)。
            account?.role === "owner" ? undefined : inArray(events.groupId, [...membership.keys()]),
          ),
        )
    : [];
  for (const row of eventRows) {
    const item = eventCalendarItem(
      {
        id: row.id,
        title: row.title,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        location: row.location,
        description: row.description,
      },
      byStatus.get(row.id) === "maybe" ? "maybe" : "yes",
      origin,
    );
    item.updatedAt = row.updatedAt;
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------------------
// ICS フィードのトークン (セッションなしで GET /api/calendar/feed.ics を引く)

/** 24 バイトの乱数から base64url のトークンを作る (32 文字)。 */
export function generateFeedToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** トークンからユーザーを解決する。停止・退会済みや未確認アドレスなら null。 */
export async function feedTokenUser(db: Db, token: string): Promise<string | null> {
  if (!token) return null;
  const [row] = await db
    .select({ userId: calendarFeedTokens.userId })
    .from(calendarFeedTokens)
    .innerJoin(user, eq(user.id, calendarFeedTokens.userId))
    .where(
      and(
        eq(calendarFeedTokens.token, token),
        eq(user.status, "active"),
        eq(user.emailVerified, true),
      ),
    )
    .limit(1);
  return row?.userId ?? null;
}

/** 既存のトークンを返し、無ければ発行する (連携タブを開いただけで URL が出る)。 */
export async function ensureFeedToken(db: Db, userId: string): Promise<string> {
  const [existing] = await db
    .select({ token: calendarFeedTokens.token })
    .from(calendarFeedTokens)
    .where(eq(calendarFeedTokens.userId, userId))
    .limit(1);
  if (existing) return existing.token;
  const token = generateFeedToken();
  const now = new Date();
  await db
    .insert(calendarFeedTokens)
    .values({ userId, token, createdAt: now, updatedAt: now })
    .onConflictDoNothing();
  const [stored] = await db
    .select({ token: calendarFeedTokens.token })
    .from(calendarFeedTokens)
    .where(eq(calendarFeedTokens.userId, userId))
    .limit(1);
  return stored?.token ?? token;
}

/** トークンを再生成する。旧トークンは即座に 404 になる。 */
export async function rotateFeedToken(db: Db, userId: string): Promise<string> {
  const token = generateFeedToken();
  const now = new Date();
  await db
    .insert(calendarFeedTokens)
    .values({ userId, token, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: calendarFeedTokens.userId,
      set: { token, updatedAt: now },
    });
  return token;
}

function eventBody(userId: string, item: CalendarItem) {
  return {
    summary: item.summary,
    description: item.description,
    location: item.location,
    start: item.start,
    end: item.end,
    extendedProperties: {
      private: {
        [EXT_KEY_OCLABO_USER]: userId,
        [EXT_KEY_OCLABO_ID]: item.oclaboId,
        [EXT_KEY_OCLABO_HASH]: item.hash,
      },
    },
  };
}

async function googleApi(
  url: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  token: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  // 削除済み (404) と破棄済み (410) は「もう無い」として成功扱いにする
  return { ok: res.ok || res.status === 404 || res.status === 410, status: res.status };
}

export type SyncResult = {
  skipped?: boolean;
  failed?: boolean;
  inserted: number;
  updated: number;
  removed: number;
};

/** 1 ユーザーの Google カレンダーをあるべき姿に合わせる。 */
export async function syncUserCalendar(env: Bindings, userId: string): Promise<SyncResult> {
  const empty: SyncResult = { skipped: true, inserted: 0, updated: 0, removed: 0 };
  const db = getDb(env.DB);
  const [connection] = await db
    .select()
    .from(calendarConnections)
    .where(eq(calendarConnections.userId, userId))
    .limit(1);
  if (!connection) return empty;

  const token = await validAccessToken(db, env, connection);
  if (!token) {
    console.error(JSON.stringify({ event: "calendar_token_refresh_failed", userId }));
    return { failed: true, inserted: 0, updated: 0, removed: 0 };
  }

  const desired = await desiredCalendarItems(db, env, userId);
  const listUrl = `${GOOGLE_CALENDAR_URL}?maxResults=2500&showDeleted=false&privateExtendedProperty=${encodeURIComponent(
    `${EXT_KEY_OCLABO_USER}=${userId}`,
  )}`;
  const listRes = await fetch(listUrl, { headers: { authorization: `Bearer ${token}` } });
  if (!listRes.ok) {
    console.error(JSON.stringify({ event: "calendar_list_failed", status: listRes.status }));
    return { failed: true, inserted: 0, updated: 0, removed: 0 };
  }
  const refs = parseGoogleEventRefs(await listRes.json());
  const plan = planSync(refs, desired);

  let inserted = 0;
  let updated = 0;
  let removed = 0;
  for (const item of plan.insert) {
    const result = await googleApi(GOOGLE_CALENDAR_URL, "POST", token, eventBody(userId, item));
    if (result.ok) inserted += 1;
    else console.error(JSON.stringify({ event: "calendar_insert_failed", status: result.status }));
  }
  for (const entry of plan.update) {
    const result = await googleApi(
      `${GOOGLE_CALENDAR_URL}/${encodeURIComponent(entry.googleId)}`,
      "PATCH",
      token,
      eventBody(userId, entry.item),
    );
    if (result.ok) updated += 1;
    else console.error(JSON.stringify({ event: "calendar_update_failed", status: result.status }));
  }
  for (const googleId of plan.remove) {
    const result = await googleApi(
      `${GOOGLE_CALENDAR_URL}/${encodeURIComponent(googleId)}`,
      "DELETE",
      token,
    );
    if (result.ok) removed += 1;
    else console.error(JSON.stringify({ event: "calendar_remove_failed", status: result.status }));
  }

  await db
    .update(calendarConnections)
    .set({ syncedAt: new Date(), updatedAt: new Date() })
    .where(eq(calendarConnections.userId, userId));
  return { skipped: false, inserted, updated, removed };
}

/** 連携済みユーザー (userIds が null のときは全員) のカレンダーを同期する。失敗しても例外を投げない。 */
export async function syncUserCalendars(env: Bindings, userIds: string[] | null): Promise<void> {
  const db = getDb(env.DB);
  const rows = userIds
    ? await db
        .select({ userId: calendarConnections.userId })
        .from(calendarConnections)
        .where(inArray(calendarConnections.userId, userIds))
    : await db.select({ userId: calendarConnections.userId }).from(calendarConnections);
  for (const row of rows) {
    try {
      await syncUserCalendar(env, row.userId);
    } catch (error) {
      console.error(JSON.stringify({ event: "calendar_sync_error", userId: row.userId, message: String(error) }));
    }
  }
}

/** mutation 後の自動同期。レスポンスを遅らせないため waitUntil に乗せる。 */
export function scheduleCalendarSync(
  c: { env: Bindings; executionCtx?: unknown },
  userIds: string[] | null,
): void {
  const promise = syncUserCalendars(c.env, userIds).catch(() => undefined);
  let scheduled = false;
  try {
    const ctx = c.executionCtx as { waitUntil(promise: Promise<unknown>): void } | undefined;
    if (ctx) {
      ctx.waitUntil(promise);
      scheduled = true;
    }
  } catch {
    // executionCtx は Workers の外 (テスト等) では取れない
  }
  if (!scheduled) void promise;
}
