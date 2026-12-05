export type ChunkKind = "body" | "metadata";

export type TextChunk = {
  index: number;
  text: string;
  charCount: number;
  kind: ChunkKind;
};

export type AiChunk = TextChunk & { id: string; score: number };

export type AiFileResult = {
  id: string;
  groupId: string | null;
  filename: string;
  labels: string[];
  url: string | null;
  score: number;
  source: "manual" | "ai" | "keyword";
  truncated: boolean;
  chunks: AiChunk[];
};

export type AiSearchResponse = {
  files: AiFileResult[];
  indexStatus: { indexed: number; pending: number };
  cached: boolean;
};

export const DEFAULT_LABELS = [
  "会議",
  "議事録",
  "予算",
  "デザイン",
  "開発",
  "調査",
  "依頼",
  "締切",
] as const;

const MAX_CHUNK_CHARS = 2000;
const MAX_CHUNKS = 100;
const MIN_FRAGMENT_CHARS = 50;
const MAX_TERMS = 8;
const MAX_TERM_BYTES = 48;
const MAX_LABELS = 10;
const MAX_CANDIDATE_LABELS = 64;

const TERM_SEPARATORS = /[\s、。,.!?！？「」『』（）()\[\]【】:：;；/／]+/;
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const SENTENCE_END = ["。", "！", "？", "!", "?"];

function truncateBytes(value: string, max: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= max) return value;
  let result = "";
  let bytes = 0;
  for (const char of value) {
    const size = encoder.encode(char).length;
    if (bytes + size > max) break;
    result += char;
    bytes += size;
  }
  return result;
}

function splitLongBlock(block: string): string[] {
  const parts: string[] = [];
  let rest = block;
  while (rest.length > MAX_CHUNK_CHARS) {
    const window = rest.slice(0, MAX_CHUNK_CHARS);
    const boundary = Math.max(...SENTENCE_END.map((mark) => window.lastIndexOf(mark)));
    const cut = boundary >= 0 ? boundary + 1 : MAX_CHUNK_CHARS;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  return parts;
}

export function chunkMarkdown(text: string): { chunks: TextChunk[]; truncated: boolean } {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return { chunks: [], truncated: false };

  const blocks = normalized
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);

  const fragments = blocks.flatMap((block) =>
    block.length <= MAX_CHUNK_CHARS ? [block] : splitLongBlock(block),
  );

  const texts: string[] = [];
  for (const fragment of fragments) {
    const last = texts[texts.length - 1];
    if (last !== undefined && last.length + 2 + fragment.length <= MAX_CHUNK_CHARS) {
      texts[texts.length - 1] = `${last}\n\n${fragment}`;
    } else {
      texts.push(fragment);
    }
  }

  for (let index = texts.length - 1; index > 0; index -= 1) {
    if (texts[index]!.length >= MIN_FRAGMENT_CHARS) continue;
    const previous = texts[index - 1]!;
    if (previous.length + 2 + texts[index]!.length <= MAX_CHUNK_CHARS) {
      texts[index - 1] = `${previous}\n\n${texts[index]}`;
      texts.splice(index, 1);
    }
  }

  const truncated = texts.length > MAX_CHUNKS;
  const chunks = texts.slice(0, MAX_CHUNKS).map((chunkText, index) => ({
    index,
    text: chunkText,
    charCount: chunkText.length,
    kind: "body" as const,
  }));
  return { chunks, truncated };
}

export function metadataChunk(
  filename: string,
  labels: string[],
  url: string | null,
): TextChunk {
  const text = [filename, ...labels, url ?? ""].filter((value) => value.trim() !== "").join("\n");
  return { index: 0, text, charCount: text.length, kind: "metadata" };
}

export function searchTerms(query: string): string[] {
  const normalized = query.normalize("NFKC").toLowerCase().trim();
  if (!normalized) return [];

  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    if (terms.length >= MAX_TERMS) return;
    const term = truncateBytes(value, MAX_TERM_BYTES);
    if (!term || seen.has(term)) return;
    seen.add(term);
    terms.push(term);
  };

  for (const token of normalized.split(TERM_SEPARATORS)) {
    if (token.length < 2) continue;
    add(token);
    if (token.length >= 3 && CJK.test(token)) {
      const chars = Array.from(token);
      for (let index = 0; index + 1 < chars.length; index += 1) {
        add(chars[index]! + chars[index + 1]!);
      }
    }
  }
  return terms;
}

/**
 * 比較用の正規化。クエリだけ NFKC にすると、全角で書かれた本文
 * (「ＴＯＫＹＯ」「ﾊﾝｶｸ」) が半角のクエリに一致しない。両側を同じ規則で畳む。
 */
function fold(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

/** 見出しや 1 行の項目に改行を残すと、Markdown の構造が変わる。 */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export function scoreKeywordChunks(
  candidate: { text: string; filename: string; labels: string[] },
  terms: string[],
): number {
  const text = fold(candidate.text);
  const filename = fold(candidate.filename);
  const labels = candidate.labels.map((label) => fold(label));
  let score = 0;
  for (const raw of terms) {
    const term = fold(raw);
    if (!term) continue;
    score += countOccurrences(text, term);
    score += countOccurrences(filename, term) * 3;
    for (const label of labels) score += countOccurrences(label, term) * 5;
  }
  return score;
}

export function mergeLabels(existing: string[], next: string[]): string[] {
  const merged: string[] = [];
  for (const label of [...existing, ...next]) {
    const value = label.trim();
    if (!value || merged.includes(value)) continue;
    merged.push(value);
    if (merged.length >= MAX_LABELS) break;
  }
  return merged;
}

export function splitCandidates<T extends { labels: string[] }>(
  files: T[],
  selectedLabels: string[],
): { manual: T[]; unlabeled: T[] } {
  const unlabeled = files.filter((file) => file.labels.length === 0);
  const manual =
    selectedLabels.length === 0
      ? files.filter((file) => file.labels.length > 0)
      : files.filter((file) => file.labels.some((label) => selectedLabels.includes(label)));
  return { manual, unlabeled };
}

export function buildAiBundle(
  query: string,
  files: AiFileResult[],
  selectedChunkIds: string[],
  generatedAt: string,
): string {
  const selected = new Set(selectedChunkIds);
  const sections: string[] = [];
  let fileCount = 0;
  let chunkCount = 0;
  let chars = 0;

  for (const file of files) {
    const chunks = file.chunks.filter((chunk) => selected.has(chunk.id));
    if (chunks.length === 0) continue;
    fileCount += 1;
    chunkCount += chunks.length;
    chars += chunks.reduce((sum, chunk) => sum + chunk.charCount, 0);

    const source = file.url ?? (file.groupId ? `/groups/${file.groupId}` : `file:${file.id}`);
    const lines = [
      `## ${fileCount}. ${oneLine(file.filename)}`,
      `ラベル: ${file.labels.map(oneLine).filter(Boolean).join(", ") || "なし"}`,
      `ソース: ${oneLine(source)}`,
    ];
    chunks.forEach((chunk, index) => {
      lines.push(`### 抜粋 ${index + 1}/${chunks.length}\n\n${chunk.text}`);
    });
    sections.push(lines.join("\n\n"));
  }

  const header = [
    "# go-with-me 資料",
    `トピック: ${oneLine(query)}`,
    `生成日時: ${generatedAt}`,
    `${fileCount}ファイル / ${chunkCount}チャンク / 約${chars}文字`,
  ].join("\n\n");

  return [header, ...sections].join("\n\n---\n\n");
}

export function normalizeQuery(query: string): string {
  return query.normalize("NFKC").toLowerCase().trim();
}

export async function cacheKey(
  query: string,
  groupId: string | null,
  labels: string[],
  aiEnabled: boolean,
  scope: string,
  limit: number,
): Promise<string> {
  const payload = JSON.stringify([
    normalizeQuery(query),
    groupId ?? "global",
    [...labels].sort(),
    aiEnabled,
    scope,
    limit,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function pickCandidateLabels(existing: string[], defaults: string[]): string[] {
  const labels: string[] = [];
  for (const label of [...existing, ...defaults]) {
    const value = label.trim();
    if (!value || labels.includes(value)) continue;
    labels.push(value);
    if (labels.length >= MAX_CANDIDATE_LABELS) break;
  }
  return labels;
}
