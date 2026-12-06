import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { DEFAULT_LABELS, mergeLabels, pickCandidateLabels } from "../../shared/ai";
import type { SessionUser } from "../../shared/tasks";
import { getDb } from "../db/client";
import { attachments, fileChunks } from "../db/schema";
import { suggestLabelsByKeyword } from "../files/labels";
import { activeGroupIds, seesAllGroups } from "../groups";
import type { Bindings } from "../types";
import { scoreLabelsWithClef } from "./clef";

const MAX_FILES = 5;
const MAX_CANDIDATE_LABELS = 64;
const MAX_TEXT_CHARS = 2000;
const MIN_LABEL_SCORE = 0.7;
const MAX_SUGGESTED_LABELS = 5;

type Db = ReturnType<typeof getDb>;

type LabelInput = {
  groupId: string | null;
  fileIds?: string[];
  labels: string[];
  force: boolean;
};

type LabelResult = {
  processed: number;
  remaining: number;
  suggestions: Array<{ fileId: string; filename: string; labels: string[] }>;
};

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function groupFilter(
  db: Db,
  user: SessionUser,
  groupId: string | null,
): Promise<SQL> {
  if (groupId) return eq(attachments.groupId, groupId);
  if (seesAllGroups(user)) return sql`1 = 1`;
  const ids = await activeGroupIds(db, user.id);
  return ids.length ? inArray(attachments.groupId, ids) : eq(attachments.groupId, "__none__");
}

/** Group labels by frequency; ties are ordered like GET /labels. */
async function candidateLabels(
  db: Db,
  group: SQL | undefined,
  requested: string[],
): Promise<string[]> {
  if (requested.length > 0) return pickCandidateLabels(requested, []);

  const filters: SQL[] = [isNull(attachments.deletedAt)];
  if (group) filters.push(group);
  const rows = await db
    .select({ labels: attachments.labels })
    .from(attachments)
    .where(and(...filters));

  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const label of parseLabels(row.labels)) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  const frequent = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
    .slice(0, MAX_CANDIDATE_LABELS)
    .map(([label]) => label);

  return pickCandidateLabels(frequent, [...DEFAULT_LABELS]);
}

async function firstText(
  db: Db,
  file: { id: string; filename: string; bodyMarkdown: string | null },
): Promise<string> {
  const [chunk] = await db
    .select({ text: fileChunks.text })
    .from(fileChunks)
    .where(eq(fileChunks.fileId, file.id))
    .orderBy(asc(fileChunks.chunkIndex))
    .limit(1);
  const text = chunk?.text || file.bodyMarkdown || file.filename;
  return text.slice(0, MAX_TEXT_CHARS);
}

async function suggestForFile(
  env: Bindings,
  user: SessionUser,
  file: { filename: string },
  candidates: string[],
  text: string,
): Promise<string[]> {
  if (!user.aiEnabled) return suggestLabelsByKeyword(text);

  try {
    const scores = await scoreLabelsWithClef(env, file.filename, text, candidates);
    if (scores.size === 0) return suggestLabelsByKeyword(text);
    return [...scores.entries()]
      .filter(([, score]) => score >= MIN_LABEL_SCORE)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SUGGESTED_LABELS)
      .map(([label]) => label);
  } catch {
    return suggestLabelsByKeyword(text);
  }
}

export async function labelFiles(
  env: Bindings,
  user: SessionUser,
  input: LabelInput,
): Promise<LabelResult> {
  const db = getDb(env.DB);
  const group = await groupFilter(db, user, input.groupId);

  const base: SQL[] = [eq(attachments.labels, "[]"), isNull(attachments.deletedAt)];
  if (group) base.push(group);
  if (input.fileIds) {
    base.push(inArray(attachments.id, input.fileIds));
  }
  const eligible = input.force ? base : [...base, eq(attachments.suggestedLabels, "[]")];

  const candidates = await candidateLabels(db, group, input.labels);

  const files = await db
    .select({
      id: attachments.id,
      filename: attachments.filename,
      bodyMarkdown: attachments.bodyMarkdown,
      suggestedLabels: attachments.suggestedLabels,
    })
    .from(attachments)
    .where(and(...eligible))
    .orderBy(asc(sql`coalesce(${attachments.updatedAt}, ${attachments.createdAt})`))
    .limit(MAX_FILES);

  const suggestions: LabelResult["suggestions"] = [];
  for (const file of files) {
    const text = await firstText(db, file);
    const next = await suggestForFile(env, user, file, candidates, text);
    // shortcut: updatedAt を進めて空結果のファイルを後ろに回す。ラベル検査専用の列が必要になったら追加する。
    const now = new Date();
    if (next.length === 0) {
      await db.update(attachments).set({ updatedAt: now }).where(eq(attachments.id, file.id));
      continue;
    }

    const merged = mergeLabels(parseLabels(file.suggestedLabels), next);
    await db
      .update(attachments)
      .set({ suggestedLabels: JSON.stringify(merged), updatedAt: now })
      .where(eq(attachments.id, file.id));
    suggestions.push({ fileId: file.id, filename: file.filename, labels: merged });
  }

  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(attachments)
    .where(and(...eligible));

  return {
    processed: files.length,
    remaining: Number(row?.count ?? 0),
    suggestions,
  };
}
