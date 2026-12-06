import { and, desc, eq, inArray, isNull, or, sql, type AnyColumn } from "drizzle-orm";
import { Hono } from "hono";
import {
  COMMENT_TARGET_TYPES,
  COMMENT_TARGET_LABELS,
  commentPreview,
  commentTargetUrl,
  type CommentTargetType,
} from "../../shared/comments";
import { searchHref, searchVariants, snippetAround, type SearchResult } from "../../shared/search";
import { getDb, type AppDb } from "../db/client";
import {
  attachments,
  comments,
  decisions,
  events,
  groups,
  minutes,
  news,
  surveys,
  tasks,
} from "../db/schema";
import { activeGroupIds, orgScope, seesAllGroups } from "../groups";
import { requireUser } from "../middleware";
import type { App } from "../types";

export const searchRoutes = new Hono<App>();

searchRoutes.use("*", requireUser);

const LIMIT_PER_TYPE = 5;

/**
 * 検索できるグループ。owner は全件 (null)、他は承認済みで所属しているグループだけ。
 * 空配列は該当なし。
 */
async function searchableGroupIds(
  db: AppDb,
  user: App["Variables"]["user"],
): Promise<string[] | null> {
  if (seesAllGroups(user)) return null;
  return activeGroupIds(db, user.id);
}

function groupScope(column: AnyColumn, ids: string[] | null) {
  if (ids === null) return undefined;
  return ids.length > 0 ? inArray(column, ids) : eq(column, "__none__");
}

function contains(column: AnyColumn, needle: string) {
  return sql`instr(lower(${column}), ${needle}) > 0`;
}

/** 各列 × 各バリアント (最大6) の OR。 */
function matchesAny(columns: AnyColumn[], needles: string[]) {
  return or(...columns.flatMap((column) => needles.map((needle) => contains(column, needle))));
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

searchRoutes.get("/", async (c) => {
  const raw = (c.req.query("q") ?? "").trim();
  if (!raw) return c.json({ results: [] as SearchResult[] });
  if (raw.length > 100) return c.json({ error: "query_too_long" }, 400);

  const db = getDb(c.env.DB);
  const me = c.get("user");
  const needles = searchVariants(raw);
  const groupIds = await searchableGroupIds(db, me);

  const [groupRows, taskRows, decisionRows, eventRows, minuteRows, fileRows, surveyRows, newsRows, commentRows] =
    await Promise.all([
      groupIds === null
        ? db.select({ id: groups.id, name: groups.name }).from(groups)
        : groupIds.length > 0
          ? db
              .select({ id: groups.id, name: groups.name })
              .from(groups)
              .where(inArray(groups.id, groupIds))
          : Promise.resolve([] as Array<{ id: string; name: string }>),
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          description: tasks.description,
          groupId: tasks.groupId,
          updatedAt: tasks.updatedAt,
        })
        .from(tasks)
        .where(
          and(
            isNull(tasks.deletedAt),
            orgScope(tasks.orgId, c.get("orgIds")),
            groupScope(tasks.groupId, groupIds),
            matchesAny([tasks.title, tasks.description], needles),
          ),
        )
        .orderBy(desc(tasks.updatedAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: decisions.id,
          title: decisions.title,
          body: decisions.body,
          groupId: decisions.groupId,
          updatedAt: decisions.updatedAt,
        })
        .from(decisions)
        .where(
          and(
            isNull(decisions.deletedAt),
            orgScope(decisions.orgId, c.get("orgIds")),
            groupScope(decisions.groupId, groupIds),
            matchesAny([decisions.title, decisions.body], needles),
          ),
        )
        .orderBy(desc(decisions.decidedAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: events.id,
          title: events.title,
          location: events.location,
          description: events.description,
          groupId: events.groupId,
          updatedAt: events.updatedAt,
        })
        .from(events)
        .where(
          and(
            isNull(events.deletedAt),
            orgScope(events.orgId, c.get("orgIds")),
            groupScope(events.groupId, groupIds),
            matchesAny([events.title, events.location, events.description], needles),
          ),
        )
        .orderBy(desc(events.startsAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: minutes.id,
          title: minutes.title,
          bodyMarkdown: minutes.bodyMarkdown,
          groupId: minutes.groupId,
          updatedAt: minutes.updatedAt,
        })
        .from(minutes)
        .where(
          and(
            isNull(minutes.deletedAt),
            orgScope(minutes.orgId, c.get("orgIds")),
            groupScope(minutes.groupId, groupIds),
            matchesAny([minutes.title, minutes.bodyMarkdown], needles),
          ),
        )
        .orderBy(desc(minutes.heldAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: attachments.id,
          filename: attachments.filename,
          labels: attachments.labels,
          groupId: attachments.groupId,
          updatedAt: attachments.updatedAt,
          createdAt: attachments.createdAt,
        })
        .from(attachments)
        .where(
          and(
            isNull(attachments.deletedAt),
            orgScope(attachments.orgId, c.get("orgIds")),
            groupScope(attachments.groupId, groupIds),
            matchesAny([attachments.filename, attachments.labels], needles),
          ),
        )
        .orderBy(desc(attachments.createdAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: surveys.id,
          title: surveys.title,
          fileName: surveys.fileName,
          groupId: surveys.groupId,
          createdAt: surveys.createdAt,
        })
        .from(surveys)
        .where(
          and(
            isNull(surveys.deletedAt),
            orgScope(surveys.orgId, c.get("orgIds")),
            groupScope(surveys.groupId, groupIds),
            matchesAny([surveys.title, surveys.fileName], needles),
          ),
        )
        .orderBy(desc(surveys.createdAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: news.id,
          title: news.title,
          body: news.body,
          updatedAt: news.updatedAt,
        })
        .from(news)
        .where(
          and(
            isNull(news.deletedAt),
            orgScope(news.orgId, c.get("orgIds")),
            matchesAny([news.title, news.body], needles),
          ),
        )
        .orderBy(desc(news.createdAt))
        .limit(LIMIT_PER_TYPE),
      db
        .select({
          id: comments.id,
          targetType: comments.targetType,
          targetId: comments.targetId,
          body: comments.body,
          groupId: comments.groupId,
          createdAt: comments.createdAt,
        })
        .from(comments)
        .where(
          and(
            isNull(comments.deletedAt),
            orgScope(comments.orgId, c.get("orgIds")),
            groupScope(comments.groupId, groupIds),
            matchesAny([comments.body], needles),
          ),
        )
        .orderBy(desc(comments.createdAt))
        .limit(LIMIT_PER_TYPE),
    ]);

  const groupNames = new Map(groupRows.map((row) => [row.id, row.name]));
  const groupName = (id: string | null) => (id ? (groupNames.get(id) ?? null) : null);
  const results: SearchResult[] = [];

  const push = (result: SearchResult) => results.push(result);

  for (const row of taskRows) {
    push({
      type: "task",
      id: row.id,
      title: row.title,
      snippet: snippetAround(row.description ?? row.title, raw),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("task", row.id, row.groupId),
      updatedAt: iso(row.updatedAt),
    });
  }
  for (const row of decisionRows) {
    push({
      type: "decision",
      id: row.id,
      title: row.title,
      snippet: snippetAround(row.body, raw),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("decision", row.id, row.groupId),
      updatedAt: iso(row.updatedAt),
    });
  }
  for (const row of eventRows) {
    push({
      type: "event",
      id: row.id,
      title: row.title,
      snippet: snippetAround(row.description ?? row.location ?? row.title, raw),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("event", row.id, row.groupId),
      updatedAt: iso(row.updatedAt),
    });
  }
  for (const row of minuteRows) {
    push({
      type: "minute",
      id: row.id,
      title: row.title,
      snippet: snippetAround(row.bodyMarkdown, raw),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("minute", row.id, row.groupId),
      updatedAt: iso(row.updatedAt),
    });
  }
  for (const row of fileRows) {
    push({
      type: "attachment",
      id: row.id,
      title: row.filename,
      snippet: snippetAround(row.labels, raw),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("attachment", row.id, row.groupId),
      updatedAt: iso(row.updatedAt ?? row.createdAt),
    });
  }
  for (const row of surveyRows) {
    push({
      type: "survey",
      id: row.id,
      title: row.title,
      snippet: row.fileName,
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: searchHref("survey", row.id, row.groupId),
      updatedAt: iso(row.createdAt),
    });
  }
  for (const row of newsRows) {
    push({
      type: "news",
      id: row.id,
      title: row.title,
      snippet: snippetAround(row.body, raw),
      groupId: null,
      groupName: null,
      url: "/home",
      updatedAt: iso(row.updatedAt),
    });
  }
  for (const row of commentRows) {
    if (!COMMENT_TARGET_TYPES.includes(row.targetType as CommentTargetType)) continue;
    const targetType = row.targetType as CommentTargetType;
    push({
      type: "comment",
      id: row.id,
      title: `${COMMENT_TARGET_LABELS[targetType]}へのコメント`,
      snippet: commentPreview(row.body, 120),
      groupId: row.groupId,
      groupName: groupName(row.groupId),
      url: commentTargetUrl(targetType, row.targetId, row.groupId),
      updatedAt: iso(row.createdAt),
    });
  }

  return c.json({ query: raw, results });
});
