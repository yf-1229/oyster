/** サーバーとクライアントで共有する容量・文字数の上限。 */

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_MINUTE_BYTES = 1024 * 1024;

/** 抽出・保存する本文の最大文字数。 */
export const MAX_BODY_CHARS = 200_000;

export const TEXT_LIMITS = {
  title: 200,
  url: 2_000,
  taskDescription: 5_000,
  eventDescription: 5_000,
  attendanceComment: 500,
  decisionBody: 20_000,
  newsBody: 20_000,
  minuteBody: MAX_BODY_CHARS,
  documentBody: MAX_BODY_CHARS,
  comment: 2_000,
  checklistItem: 200,
  groupDescription: 500,
  label: 40,
  labelCount: 20,
} as const;

/** 上限を人間向けに表す (例: "25MB", "20万文字")。 */
export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))}MB`;
  return `${Math.round(bytes / 1024)}KB`;
}

export function formatChars(chars: number) {
  return chars >= 10_000 ? `${chars / 10_000}万文字` : `${chars}文字`;
}

export const MAX_SURVEY_BYTES = 5 * 1024 * 1024;
export const MAX_SURVEY_TITLE_CHARS = 200;

/**
 * クエリ文字列などの数値を整数に丸め、範囲に収める。
 *
 * 空文字・数値でない値・NaN・Infinity は fallback。`?limit=-5` のような負の値を
 * そのまま SQL の LIMIT に渡すと「全件」になってしまうため、必ず下限で止める。
 */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (value === null || value === undefined) return fallback;
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "") return fallback;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.floor(parsed), min), max);
}
