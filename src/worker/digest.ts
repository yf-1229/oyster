import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import { PRODUCT_NAME } from "../shared/brand";
import {
  digestAlreadySent,
  digestSchedule,
  renderDigest,
  shouldSendDigest,
  type DigestContent,
  type DigestFrequency,
} from "../shared/digest";
import { nowJst } from "../shared/time";
import { getDb } from "./db/client";
import {
  attendance,
  decisions,
  events,
  groups,
  taskAssignees,
  tasks,
  user,
} from "./db/schema";
import { activeGroupIds, seesAllGroups } from "./groups";
import type { Bindings } from "./types";

type Db = ReturnType<typeof getDb>;
type UserRow = typeof user.$inferSelect;

function addDays(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 配信対象のグループ。owner は全件 (null)、他は承認済みで所属しているグループ全部。 */
async function groupScope(db: Db, row: UserRow): Promise<string[] | null> {
  if (seesAllGroups(row)) return null;
  return activeGroupIds(db, row.id);
}

/** ダイジェストに載せる、期限タスク・7日以内のイベント・新しい決定事項。 */
export async function collectDigest(
  db: Db,
  row: UserRow,
  now = new Date(),
): Promise<DigestContent> {
  const today = nowJst(now.getTime()).slice(0, 10);
  const soon = addDays(today, 7);
  const past = addDays(today, -7);
  const scope = await groupScope(db, row);

  const groupRows = await db.select({ id: groups.id, name: groups.name }).from(groups);
  const groupNames = new Map(groupRows.map((group) => [group.id, group.name]));

  const taskRows =
    scope && scope.length === 0
      ? []
      : await db
          .select({
            id: tasks.id,
            title: tasks.title,
            dueDate: tasks.dueDate,
            groupId: tasks.groupId,
          })
          .from(tasks)
          .where(
            and(
              inArray(
                tasks.id,
                db
                  .select({ taskId: taskAssignees.taskId })
                  .from(taskAssignees)
                  .where(eq(taskAssignees.userId, row.id)),
              ),
              isNull(tasks.deletedAt),
              ne(tasks.status, "done"),
              isNotNull(tasks.dueDate),
              gte(tasks.dueDate, `${today}T00:00`),
              lte(tasks.dueDate, `${soon}T23:59`),
              scope ? inArray(tasks.groupId, scope) : undefined,
            ),
          )
          .orderBy(tasks.dueDate);

  const eventRows =
    scope && scope.length === 0
      ? []
      : await db
          .select({
            id: events.id,
            title: events.title,
            startsAt: events.startsAt,
            groupId: events.groupId,
          })
          .from(events)
          .where(
            and(
              isNull(events.deletedAt),
              gte(events.startsAt, `${today}T00:00`),
              lte(events.startsAt, `${soon}T23:59`),
              scope ? inArray(events.groupId, scope) : undefined,
            ),
          )
          .orderBy(events.startsAt);
  const eventIds = eventRows.map((event) => event.id);
  const answers = eventIds.length
    ? await db
        .select({ eventId: attendance.eventId, status: attendance.status })
        .from(attendance)
        .where(
          and(inArray(attendance.eventId, eventIds), eq(attendance.userId, row.id)),
        )
    : [];
  const answered = new Set(answers.filter((answer) => answer.status !== "maybe").map((a) => a.eventId));

  const decisionRows =
    scope && scope.length === 0
      ? []
      : await db
          .select({
            id: decisions.id,
            title: decisions.title,
            decidedAt: decisions.decidedAt,
            groupId: decisions.groupId,
          })
          .from(decisions)
          .where(
            and(
              isNull(decisions.deletedAt),
              gte(decisions.decidedAt, past),
              scope ? inArray(decisions.groupId, scope) : undefined,
            ),
          )
          .orderBy(decisions.decidedAt);

  return {
    tasks: taskRows.map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
      groupName: task.groupId ? (groupNames.get(task.groupId) ?? null) : null,
    })),
    events: eventRows.map((event) => ({
      id: event.id,
      title: event.title,
      startsAt: event.startsAt,
      groupName: event.groupId ? (groupNames.get(event.groupId) ?? null) : null,
      answered: answered.has(event.id),
    })),
    decisions: decisionRows.map((decision) => ({
      id: decision.id,
      title: decision.title,
      decidedAt: decision.decidedAt,
      groupName: decision.groupId ? (groupNames.get(decision.groupId) ?? null) : null,
    })),
  };
}

async function deliver(
  env: Bindings,
  to: string,
  subject: string,
  text: string,
  html: string,
): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.log(JSON.stringify({ event: "digest_dev", to, subject, text }));
    return true;
  }
  const base = env.BETTER_AUTH_URL?.startsWith("http") ? env.BETTER_AUTH_URL : "";
  const body = html.replaceAll('href="/home"', `href="${base}/home"`);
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
        html: body,
        text,
      }),
    });
    if (!res.ok) {
      console.error(
        JSON.stringify({
          event: "digest_email_failed",
          status: res.status,
          body: await res.text(),
        }),
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error(JSON.stringify({ event: "digest_email_error", message: String(error) }));
    return false;
  }
}

export type DigestResult = {
  sent: boolean;
  reason?: string;
  subject?: string;
  counts?: { tasks: number; events: number; decisions: number };
  content?: DigestContent;
};

/** 1 人分のダイジェストを送る。force はテスト送信 (設定や送信済みを無視)。 */
export async function sendDigestForUser(
  env: Bindings,
  userId: string,
  now = new Date(),
  options: { force?: boolean } = {},
): Promise<DigestResult> {
  const db = getDb(env.DB);
  const [row] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
  if (!row) return { sent: false, reason: "not_found" };

  const frequency = row.digestFrequency as DigestFrequency;
  if (!options.force) {
    if (frequency === "off") return { sent: false, reason: "off" };
    if (!shouldSendDigest(frequency, now, row.digestHour, row.digestWeekday)) {
      return { sent: false, reason: "not_scheduled" };
    }
    if (digestAlreadySent(frequency, row.digestLastSentAt, now)) {
      return { sent: false, reason: "already_sent" };
    }
  }

  const content = await collectDigest(db, row, now);
  const locale = row.locale === "en" ? "en" : "ja";
  const { subject, text, html } = renderDigest(content, now, locale);
  const ok = await deliver(env, row.email, subject, text, html);
  if (!ok) return { sent: false, reason: "delivery_failed", subject, content };
  if (!options.force) {
    await db
      .update(user)
      .set({ digestLastSentAt: now, updatedAt: new Date() })
      .where(eq(user.id, userId));
  }
  return {
    sent: true,
    subject,
    counts: {
      tasks: content.tasks.length,
      events: content.events.length,
      decisions: content.decisions.length,
    },
    content,
  };
}

/** cron から呼ぶ。配信対象のユーザーを順に処理し、1 人の失敗で全体を止めない。 */
export async function runDigests(env: Bindings, now = new Date()): Promise<{ sent: number }> {
  const db = getDb(env.DB);
  const { hour, weekday } = digestSchedule(now);
  // 毎時実行なので、対象は D1 のクエリ 1 本で時刻・曜日まで絞る。
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        ne(user.digestFrequency, "off"),
        eq(user.status, "active"),
        eq(user.emailVerified, true),
        eq(user.digestHour, hour),
        or(
          eq(user.digestFrequency, "daily"),
          and(eq(user.digestFrequency, "weekly"), eq(user.digestWeekday, weekday)),
        ),
      ),
    );
  let sent = 0;
  for (const row of rows) {
    try {
      const result = await sendDigestForUser(env, row.id, now);
      if (result.sent) sent += 1;
    } catch (error) {
      console.error(
        JSON.stringify({ event: "digest_failed", userId: row.id, message: String(error) }),
      );
    }
  }
  return { sent };
}
