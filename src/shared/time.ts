/** 期限日時の表示・比較。JST 固定で扱い、値は "YYYY-MM-DDTHH:mm" 形式。 */

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 日時 (時刻は省略可)。区切りは T か半角空白。
 * 末尾はタイムゾーン接尾辞 (Z / +09:00) だけを許し、`18:00junk` のような値を弾く。
 */
const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** 実在する日付か (2026-02-30 や 2026-13-01 を弾く)。 */
function isRealDate(year: number, month: number, day: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
  );
}

/**
 * 保存されている日時を "YYYY-MM-DDTHH:mm" に正規化する。
 *
 * - 日付だけの値はその日の終わり (23:59) とみなす。
 * - 秒は切り捨てる。
 * - タイムゾーン接尾辞 (Z / +09:00) は無視する。保存値は JST の壁時計として扱うため、
 *   ここで UTC へ変換すると表示 (`formatDue`) と編集 (`toDateTimeInput`) がずれる。
 * - 解釈できない値 (空文字・不正な日付・25 時など) は null。
 */
export function normalizeDue(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = DATE_TIME_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isRealDate(year, month, day)) return null;
  const hour = match[4] === undefined ? 23 : Number(match[4]);
  const minute = match[5] === undefined ? 59 : Number(match[5]);
  if (hour > 23 || minute > 59) return null;
  return `${match[1]}-${match[2]}-${match[3]}T${pad(hour)}:${pad(minute)}`;
}

/** 現在時刻を JST の "YYYY-MM-DDTHH:mm" で返す。 */
export function nowJst(at = Date.now()): string {
  const millis = Number.isFinite(at) ? at : 0;
  return new Date(millis + JST_OFFSET_MS).toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:mm" を "M/D HH:mm" にする。23:59 は日付だけ。解釈できなければ空文字。 */
export function formatDue(value: string | null | undefined): string {
  const normalized = normalizeDue(value);
  if (!normalized) return "";
  const [date, time] = normalized.split("T") as [string, string];
  const [, month, day] = date.split("-");
  const base = `${Number(month)}/${Number(day)}`;
  return time === "23:59" ? base : `${base} ${time}`;
}

/** "YYYY-MM-DD..." の曜日を JST 基準で "日" 〜 "土" で返す。解釈できなければ空文字。 */
export function weekdayJst(value: string | null | undefined): string {
  const normalized = normalizeDue(value);
  if (!normalized) return "";
  const [year = 0, month = 0, day = 0] = normalized.slice(0, 10).split("-").map(Number);
  const index = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return ["日", "月", "火", "水", "木", "金", "土"][index] ?? "";
}

/** "YYYY-MM-DDTHH:mm" を "YYYY-MM-DD (曜) HH:mm" にする。年を落とさない書き出し用。 */
export function formatDateTime(value: string | null | undefined): string {
  const normalized = normalizeDue(value);
  if (!normalized) return "";
  const [date = "", time = ""] = normalized.split("T");
  const weekday = weekdayJst(normalized);
  const base = weekday ? `${date} (${weekday})` : date;
  return time === "23:59" ? base : `${base} ${time}`;
}

/** "YYYY-MM-DDTHH:mm" を "M/D (曜) HH:mm" にする。23:59 は日付だけ。 */
export function formatDueWithWeekday(value: string | null | undefined): string {
  const normalized = normalizeDue(value);
  if (!normalized) return "";
  return formatDue(normalized).replace(/^(\d+\/\d+)/, `$1 (${weekdayJst(normalized)})`);
}

/** 期限切れか。日付だけの期限はその日の 23:59 とみなす。解釈できない値は false。 */
export function isOverdue(dueDate: string | null, now = nowJst()): boolean {
  const due = normalizeDue(dueDate);
  const reference = normalizeDue(now);
  if (!due || !reference) return false;
  return due < reference;
}

/** 日付のみの値には T23:59 を補い、datetime-local の値にする。解釈できなければ空文字。 */
export function toDateTimeInput(value: string | null): string {
  return normalizeDue(value) ?? "";
}

/**
 * 今日/明日/今週末/来週の日付を JST の now 基準で作り、時刻は current から引き継ぐ (既定 18:00)。
 * 今週末は直近の土曜 (土曜なら当日)、来週は今日と同じ曜日の翌週。
 * current の時刻が不正なら 18:00 にフォールバックする。
 */
export function quickDue(
  kind: "today" | "tomorrow" | "weekend" | "nextweek",
  current: string,
  now = nowJst(),
): string {
  const timeMatch = /[T ](\d{2}):(\d{2})/.exec(current);
  const hour = Number(timeMatch?.[1]);
  const minute = Number(timeMatch?.[2]);
  const time =
    timeMatch && hour <= 23 && minute <= 59 ? `${pad(hour)}:${pad(minute)}` : "18:00";

  const base = normalizeDue(now) ?? normalizeDue(nowJst()) ?? "1970-01-01T00:00";
  const [year = 0, month = 0, day = 0] = base.slice(0, 10).split("-").map(Number);
  const at = new Date(Date.UTC(year, month - 1, day));
  const add =
    kind === "today"
      ? 0
      : kind === "tomorrow"
        ? 1
        : kind === "weekend"
          ? (6 - at.getUTCDay() + 7) % 7
          : 7;
  at.setUTCDate(at.getUTCDate() + add);
  return `${at.toISOString().slice(0, 10)}T${time}`;
}
