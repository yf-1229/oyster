import { and, asc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { Hono } from "hono";
import type { AgendaEvent, AgendaResponse, AgendaTask } from "../../shared/calendar";
import { getDb } from "../db/client";
import { attendance, events, tasks } from "../db/schema";
import {
  activeGroupIds,
  canAccessGroup,
  orgScope,
  parseGroupId,
  seesAllGroups,
} from "../groups";
import { requireUser } from "../middleware";
import type { App } from "../types";

export const agendaRoutes = new Hono<App>();

agendaRoutes.use("*", requireUser);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateOrNull(value: string | undefined): string | null {
  if (!value || !DATE.test(value)) return null;
  return value;
}

/** 今日 (JST) の YYYY-MM-DD。 */
function todayJst(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days))
    .toISOString()
    .slice(0, 10);
}

/** カレンダー/タイムライン用に、期間内の予定と期限タスクをまとめて返す。 */
agendaRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const current = c.get("user");
  const groupId = parseGroupId(c.req.query("groupId"));
  if (groupId && !(await canAccessGroup(db, current, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const from = dateOrNull(c.req.query("from")) ?? todayJst();
  const to = dateOrNull(c.req.query("to")) ?? addDays(from, 41);
  if (to < from) return c.json({ error: "invalid_range" }, 400);

  // owner は全グループ (null で絞らない)、他は承認済みで所属しているグループだけ。
  const visibleGroups = seesAllGroups(current) ? null : await activeGroupIds(db, current.id);
  const scopeIds = groupId ? [groupId] : visibleGroups;
  if (scopeIds && scopeIds.length === 0) {
    return c.json({ from, to, events: [], tasks: [] } satisfies AgendaResponse);
  }

  const scopeEvents = groupId
    ? eq(events.groupId, groupId)
    : scopeIds
      ? inArray(events.groupId, scopeIds)
      : undefined;
  const eventRows = await db
    .select()
    .from(events)
    .where(
      and(
        isNull(events.deletedAt),
        orgScope(events.orgId, c.get("orgIds")),
        gte(events.startsAt, `${from}T00:00`),
        lte(events.startsAt, `${to}T23:59`),
        scopeEvents,
      ),
    )
    .orderBy(asc(events.startsAt));

  const eventIds = eventRows.map((row) => row.id);
  const answers = eventIds.length
    ? await db.select().from(attendance).where(inArray(attendance.eventId, eventIds))
    : [];
  const attending = new Map<string, number>();
  const mine = new Map<string, "yes" | "no" | "maybe">();
  for (const answer of answers) {
    if (answer.status === "yes") {
      attending.set(answer.eventId, (attending.get(answer.eventId) ?? 0) + 1);
    }
    if (answer.userId === current.id) mine.set(answer.eventId, answer.status);
  }
  const agendaEvents: AgendaEvent[] = eventRows.map((row) => ({
    id: row.id,
    title: row.title,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    location: row.location,
    groupId: row.groupId,
    attending: attending.get(row.id) ?? 0,
    myStatus: mine.get(row.id) ?? null,
  }));

  const scopeTasks = groupId
    ? eq(tasks.groupId, groupId)
    : scopeIds
      ? inArray(tasks.groupId, scopeIds)
      : undefined;
  const taskRows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      dueDate: tasks.dueDate,
      status: tasks.status,
      priority: tasks.priority,
      groupId: tasks.groupId,
    })
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        orgScope(tasks.orgId, c.get("orgIds")),
        isNotNull(tasks.dueDate),
        gte(tasks.dueDate, `${from}T00:00`),
        lte(tasks.dueDate, `${to}T23:59`),
        scopeTasks,
      ),
    )
    .orderBy(asc(tasks.dueDate));
  const agendaTasks: AgendaTask[] = taskRows.flatMap((row) =>
    row.dueDate
      ? [
          {
            id: row.id,
            title: row.title,
            dueDate: row.dueDate,
            status: row.status,
            priority: row.priority,
            groupId: row.groupId,
          },
        ]
      : [],
  );

  return c.json({ from, to, events: agendaEvents, tasks: agendaTasks } satisfies AgendaResponse);
});
