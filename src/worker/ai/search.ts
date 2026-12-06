import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import {
  cacheKey,
  metadataChunk,
  scoreKeywordChunks,
  searchTerms,
  splitCandidates,
  type AiChunk,
  type AiFileResult,
  type AiSearchResponse,
} from "../../shared/ai";
import type { SessionUser } from "../../shared/tasks";
import { getDb } from "../db/client";
import { attachments, fileChunks, searchCache } from "../db/schema";
import { activeGroupIds, canAccessGroup, seesAllGroups } from "../groups";
import type { Bindings } from "../types";
import { scoreChunksWithClef, type ClefChunkScore } from "./clef";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CANDIDATE_ROWS = 200;
const MIN_CANDIDATE_ROWS = 5;
const MAX_CHUNKS_PER_FILE = 5;
const CLEF_CHUNK_LIMIT = 10;
const CLEF_LABEL_CHUNK_LIMIT = 5;
const CLEF_CHUNK_CHARS = 1000;
const AI_SCORE_THRESHOLD = 0.5;
const LABEL_SCORE_THRESHOLD = 0.7;
const FALLBACK_CHUNKS = 50;
const MAX_LIKE_PATTERN_BYTES = 50;

type CandidateRow = {
  fileId: string;
  groupId: string | null;
  filename: string;
  labels: string;
  url: string | null;
  chunkId: string;
  chunkIndex: number;
  text: string;
  charCount: number;
  kind: "body" | "metadata";
};

type CandidateFile = {
  id: string;
  groupId: string | null;
  filename: string;
  labels: string[];
  url: string | null;
  truncated: boolean;
  score: number;
  chunks: AiChunk[];
};

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** D1 caps LIKE patterns at 50 bytes, so escape and trim before adding the wildcards. */
function likePattern(term: string): string {
  const encoder = new TextEncoder();
  let escaped = "";
  for (const char of term) {
    const piece = char === "\\" || char === "%" || char === "_" ? `\\${char}` : char;
    if (encoder.encode(`%${escaped}${piece}%`).length > MAX_LIKE_PATTERN_BYTES) break;
    escaped += piece;
  }
  return `%${escaped}%`;
}

function like(column: SQLWrapper, pattern: string): SQL {
  return sql`${column} LIKE ${pattern} ESCAPE '\\'`;
}

function chunkGroupFilter(groupId: string | null, groupIds: string[] | null): SQL | undefined {
  if (groupId) return eq(fileChunks.groupId, groupId);
  if (groupIds === null) return undefined;
  return groupIds.length ? inArray(fileChunks.groupId, groupIds) : eq(fileChunks.groupId, "");
}

function attachmentGroupFilter(
  groupId: string | null,
  groupIds: string[] | null,
): SQL | undefined {
  if (groupId) return eq(attachments.groupId, groupId);
  if (groupIds === null) return undefined;
  return groupIds.length ? inArray(attachments.groupId, groupIds) : eq(attachments.groupId, "");
}

function termConditions(terms: string[]): SQL[] {
  return terms.map((term) => {
    const pattern = likePattern(term);
    return or(
      like(fileChunks.text, pattern),
      like(attachments.filename, pattern),
      like(attachments.labels, pattern),
    )!;
  });
}

function labelConditions(labels: string[]): SQL[] {
  return labels.map((label) => like(attachments.labels, likePattern(label)));
}

function attachmentMatchConditions(terms: string[], labels: string[]): SQL[] {
  const conditions = terms.flatMap((term) => {
    const pattern = likePattern(term);
    return [like(attachments.filename, pattern), like(attachments.labels, pattern)];
  });
  return [...conditions, ...labelConditions(labels)];
}

function toChunk(row: CandidateRow, labels: string[], terms: string[]): AiChunk {
  return {
    id: row.chunkId,
    index: row.chunkIndex,
    text: row.text,
    charCount: row.charCount,
    kind: row.kind,
    score: scoreKeywordChunks({ text: row.text, filename: row.filename, labels }, terms),
  };
}

function newFile(row: CandidateRow): CandidateFile {
  return {
    id: row.fileId,
    groupId: row.groupId,
    filename: row.filename,
    labels: parseLabels(row.labels),
    url: row.url,
    truncated: false,
    score: 0,
    chunks: [],
  };
}

function sortChunks(chunks: AiChunk[]): AiChunk[] {
  return [...chunks].sort((a, b) => b.score - a.score || a.index - b.index);
}

async function indexStatus(
  db: ReturnType<typeof getDb>,
  groupId: string | null,
  groupIds: string[] | null,
): Promise<{ indexed: number; pending: number }> {
  const filters = [isNull(attachments.deletedAt)];
  const group = attachmentGroupFilter(groupId, groupIds);
  if (group) filters.push(group);

  const [indexed] = await db
    .select({ count: sql<number>`count(*)` })
    .from(attachments)
    .where(and(...filters, isNotNull(attachments.indexedAt)));
  const [pending] = await db
    .select({ count: sql<number>`count(*)` })
    .from(attachments)
    .where(and(...filters, isNull(attachments.indexedAt)));

  return { indexed: Number(indexed?.count ?? 0), pending: Number(pending?.count ?? 0) };
}

export async function searchGoWithMe(
  env: Bindings,
  user: SessionUser,
  input: { query: string; groupId: string | null; labels: string[]; limit: number },
): Promise<AiSearchResponse> {
  const db = getDb(env.DB);
  if (input.groupId && !(await canAccessGroup(db, user, input.groupId))) {
    throw new Error("forbidden");
  }

  const groupIds = seesAllGroups(user) ? null : await activeGroupIds(db, user.id);
  const scope = input.groupId ?? (groupIds === null ? "all" : [...groupIds].sort().join(","));
  const key = await cacheKey(
    input.query,
    input.groupId,
    input.labels,
    user.aiEnabled,
    scope,
    input.limit,
  );

  const now = Date.now();
  const [cached] = await db
    .select({ payload: searchCache.payload, createdAt: searchCache.createdAt })
    .from(searchCache)
    .where(eq(searchCache.key, key))
    .limit(1);
  if (cached && cached.createdAt.getTime() > now - CACHE_TTL_MS) {
    try {
      return { ...(JSON.parse(cached.payload) as AiSearchResponse), cached: true };
    } catch {
      // fall through to a fresh search
    }
  }

  const terms = searchTerms(input.query);
  const matches = [...termConditions(terms), ...labelConditions(input.labels)];
  const conditions = [isNull(attachments.deletedAt)];
  const chunkGroup = chunkGroupFilter(input.groupId, groupIds);
  if (chunkGroup) conditions.push(chunkGroup);
  const attachmentGroup = attachmentGroupFilter(input.groupId, groupIds);
  if (attachmentGroup) conditions.push(attachmentGroup);
  if (matches.length > 0) conditions.push(or(...matches)!);
  else conditions.push(sql`0 = 1`);

  const selection = {
    fileId: attachments.id,
    groupId: attachments.groupId,
    filename: attachments.filename,
    labels: attachments.labels,
    url: attachments.url,
    chunkId: fileChunks.id,
    chunkIndex: fileChunks.chunkIndex,
    text: fileChunks.text,
    charCount: fileChunks.charCount,
    kind: fileChunks.kind,
  };

  const rows = await db
    .select(selection)
    .from(fileChunks)
    .innerJoin(attachments, eq(fileChunks.fileId, attachments.id))
    .where(and(...conditions))
    .orderBy(asc(fileChunks.chunkIndex), desc(attachments.createdAt))
    .limit(MAX_CANDIDATE_ROWS);

  const byChunk = new Map<string, CandidateRow>(rows.map((row) => [row.chunkId, row]));

  // Natural-language questions often miss every LIKE term; widen to recent chunks.
  if (rows.length < MIN_CANDIDATE_ROWS && input.query.trim().length > 0) {
    const fallbackConditions = [isNull(attachments.deletedAt)];
    if (chunkGroup) fallbackConditions.push(chunkGroup);
    if (attachmentGroup) fallbackConditions.push(attachmentGroup);
    const fallback = await db
      .select(selection)
      .from(fileChunks)
      .innerJoin(attachments, eq(fileChunks.fileId, attachments.id))
      .where(and(...fallbackConditions))
      .orderBy(desc(fileChunks.createdAt), asc(fileChunks.chunkIndex))
      .limit(FALLBACK_CHUNKS);
    for (const row of fallback) {
      if (!byChunk.has(row.chunkId)) byChunk.set(row.chunkId, row);
    }
  }

  const files = new Map<string, CandidateFile>();
  const rowsByFile = new Map<string, CandidateRow[]>();
  for (const row of byChunk.values()) {
    const rows = rowsByFile.get(row.fileId);
    if (rows) rows.push(row);
    else rowsByFile.set(row.fileId, [row]);
  }
  for (const [fileId, rows] of rowsByFile) {
    const file = newFile(rows[0]!);
    const chunks = rows.map((row) => toChunk(row, file.labels, terms));
    file.chunks = sortChunks(chunks).slice(0, MAX_CHUNKS_PER_FILE);
    file.truncated = chunks.length > MAX_CHUNKS_PER_FILE;
    files.set(fileId, file);
  }

  // Manual-labeled files that have not been indexed yet still match by filename or label.
  const manualMatches = attachmentMatchConditions(terms, input.labels);
  if (manualMatches.length > 0) {
    const manualConditions = [
      isNull(attachments.deletedAt),
      ne(attachments.labels, "[]"),
      or(...manualMatches)!,
      notExists(
        db.select({ id: sql`1` }).from(fileChunks).where(eq(fileChunks.fileId, attachments.id)),
      ),
    ];
    if (attachmentGroup) manualConditions.push(attachmentGroup);
    const manualRows = await db
      .select({
        id: attachments.id,
        groupId: attachments.groupId,
        filename: attachments.filename,
        labels: attachments.labels,
        url: attachments.url,
      })
      .from(attachments)
      .where(and(...manualConditions))
      .orderBy(desc(attachments.createdAt))
      .limit(MAX_CANDIDATE_ROWS);
    for (const row of manualRows) {
      if (files.has(row.id)) continue;
      const labels = parseLabels(row.labels);
      const chunk = metadataChunk(row.filename, labels, row.url);
      files.set(row.id, {
        id: row.id,
        groupId: row.groupId,
        filename: row.filename,
        labels,
        url: row.url,
        truncated: false,
        score: 0,
        chunks: [
          {
            id: `${row.id}:0`,
            index: chunk.index,
            text: chunk.text,
            charCount: chunk.charCount,
            kind: chunk.kind,
            score: scoreKeywordChunks(
              { text: chunk.text, filename: row.filename, labels },
              terms,
            ),
          },
        ],
      });
    }
  }

  for (const file of files.values()) {
    file.score = file.chunks.reduce((max, chunk) => Math.max(max, chunk.score), 0);
  }

  const { manual, unlabeled } = splitCandidates([...files.values()], input.labels);
  const labelsSelected = input.labels.length > 0;

  const manualResults: AiFileResult[] = manual
    .filter((file) => labelsSelected || file.score > 0)
    .map((file) => ({
      id: file.id,
      groupId: file.groupId,
      filename: file.filename,
      labels: file.labels,
      url: file.url,
      score: labelsSelected ? Math.max(file.score, 1) : file.score,
      source: labelsSelected ? "manual" : "keyword",
      truncated: file.truncated,
      chunks: sortChunks(file.chunks),
    }));

  const unlabeledChunks = unlabeled.flatMap((file) =>
    file.chunks.map((chunk) => ({ file, chunk })),
  );
  unlabeledChunks.sort((a, b) => b.chunk.score - a.chunk.score || a.chunk.index - b.chunk.index);
  const clefLimit = labelsSelected ? CLEF_LABEL_CHUNK_LIMIT : CLEF_CHUNK_LIMIT;
  const clefChunks = unlabeledChunks.slice(0, clefLimit);

  let aiScores: Map<string, ClefChunkScore> | null = null;
  if (user.aiEnabled && clefChunks.length > 0) {
    try {
      const scores = await scoreChunksWithClef(
        env,
        input.query,
        clefChunks.map(({ chunk }) => ({
          id: chunk.id,
          text: chunk.text.slice(0, CLEF_CHUNK_CHARS),
        })),
        input.labels,
      );
      if (scores.size > 0) aiScores = scores;
    } catch {
      // keyword scores are the fallback
    }
  }

  let unlabeledResults: AiFileResult[];
  if (aiScores) {
    const byFile = new Map<string, AiFileResult>();
    for (const { file, chunk } of clefChunks) {
      const scored = aiScores.get(chunk.id);
      if (!scored || scored.relevance < AI_SCORE_THRESHOLD) continue;
      if (
        labelsSelected &&
        !input.labels.some((label) => (scored.labels[label] ?? 0) >= LABEL_SCORE_THRESHOLD)
      ) {
        continue;
      }
      const score = scored.relevance;
      let result = byFile.get(file.id);
      if (!result) {
        result = {
          id: file.id,
          groupId: file.groupId,
          filename: file.filename,
          labels: file.labels,
          url: file.url,
          score: 0,
          source: "ai",
          truncated: file.truncated,
          chunks: [],
        };
        byFile.set(file.id, result);
      }
      result.chunks.push({ ...chunk, score });
      result.score = Math.max(result.score, score);
    }
    unlabeledResults = [...byFile.values()].map((result) => ({
      ...result,
      chunks: sortChunks(result.chunks),
    }));
  } else {
    unlabeledResults = unlabeled.flatMap((file) => {
      const chunks = sortChunks(file.chunks.filter((chunk) => chunk.score > 0));
      if (chunks.length === 0) return [];
      return [
        {
          id: file.id,
          groupId: file.groupId,
          filename: file.filename,
          labels: file.labels,
          url: file.url,
          score: chunks.reduce((max, chunk) => Math.max(max, chunk.score), 0),
          source: "keyword" as const,
          truncated: file.truncated,
          chunks,
        },
      ];
    });
  }

  const response: AiSearchResponse = {
    files: [...manualResults, ...unlabeledResults]
      .sort((a, b) => b.score - a.score)
      .slice(0, input.limit),
    indexStatus: await indexStatus(db, input.groupId, groupIds),
    cached: false,
  };

  try {
    const payload = JSON.stringify(response);
    const createdAt = new Date();
    await db
      .insert(searchCache)
      .values({ key, groupId: input.groupId, payload, createdAt })
      .onConflictDoUpdate({
        target: searchCache.key,
        set: { groupId: input.groupId, payload, createdAt },
      });
    await db.delete(searchCache).where(lt(searchCache.createdAt, new Date(now - CACHE_TTL_MS)));
  } catch (error) {
    console.error(
      JSON.stringify({ event: "search_cache_write_failed", message: String(error) }),
    );
  }

  return response;
}
