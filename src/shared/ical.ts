/**
 * iCal (RFC 5545) フィードの生成。クライアントと Worker で共通の純粋関数。
 * 日時はアプリの保存形式 (JST の "YYYY-MM-DDTHH:mm") を受け取り、
 * フィード上は UTC (末尾 Z) に変換する。
 */

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** フィードに含める期間: 過去 30 日 〜 未来 1 年。 */
export const FEED_WINDOW_PAST_MS = 30 * 24 * 60 * 60 * 1000;
export const FEED_WINDOW_FUTURE_MS = 365 * 24 * 60 * 60 * 1000;
/** フィードの件数上限 (多すぎると購読側のカレンダーが重くなるため)。 */
export const FEED_MAX_EVENTS = 500;

export type IcalEvent = {
  id: string;
  title: string;
  /** JST の "YYYY-MM-DDTHH:mm"。 */
  startsAt: string;
  /** JST の "YYYY-MM-DDTHH:mm" または null (開始 + 1 時間として扱う)。 */
  endsAt: string | null;
  location: string | null;
  description: string | null;
  groupName: string | null;
};

/** RFC 5545 の TEXT エスケープ。バックスラッシュ・カンマ・セミコロン・改行を対象にする。 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\\n")
    .replace(/[\r\n]/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/**
 * 1 行を 75 オクテットで折り返す。続きの行は先頭にスペースを 1 つ付ける
 * (実質 74 オクテット)。マルチバイト文字の途中で折らないよう、文字境界まで戻す。
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  // 先頭行は 75 オクテットまで、続きの行はスペース分を除いて 74 オクテットまで。
  let limit = 75;
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (currentBytes + width > limit) {
      chunks.push(current);
      current = "";
      currentBytes = 0;
      limit = 74;
    }
    current += char;
    currentBytes += width;
  }
  chunks.push(current);
  return chunks.join("\r\n ");
}

/** 月ごとの日数。うるう年の 2 月は 29 日。 */
function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  // month は呼び出し側で 1-12 に検証済み。
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

/** JST の "YYYY-MM-DDTHH:mm" を UTC の iCal 形式 "YYYYMMDDTHHMMSSZ" にする。解釈できなければ null。 */
export function jstToIcsUtc(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "00");
  // Date.UTC は範囲外の値を繰り上げて別の日にしてしまうため、範囲と日付の妥当性を明示的に検める。
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const millis = Date.UTC(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(millis)) return null;
  const utc = new Date(millis - JST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${utc.getUTCFullYear()}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}${pad(utc.getUTCSeconds())}Z`
  );
}

/** JST の "YYYY-MM-DDTHH:mm" を epoch ms にする (フィード期間の判定用)。解釈できなければ null。 */
export function jstToEpochMs(value: string | null | undefined): number | null {
  const utc = jstToIcsUtc(value);
  if (!utc) return null;
  return Date.parse(
    `${utc.slice(0, 4)}-${utc.slice(4, 6)}-${utc.slice(6, 8)}T${utc.slice(9, 11)}:${utc.slice(11, 13)}:${utc.slice(13, 15)}Z`,
  );
}

/** フィード期間 [過去30日, 未来1年] とイベント [start, end] が重なるか。end は endsAt ?? start+1h。 */
export function eventOverlapsFeedWindow(
  event: Pick<IcalEvent, "startsAt" | "endsAt">,
  nowMs: number,
): boolean {
  const start = jstToEpochMs(event.startsAt);
  if (start === null) return false;
  const end = jstToEpochMs(event.endsAt) ?? start + 60 * 60 * 1000;
  return start <= nowMs + FEED_WINDOW_FUTURE_MS && end >= nowMs - FEED_WINDOW_PAST_MS;
}

function property(name: string, value: string): string {
  return foldIcsLine(`${name}:${value}`);
}

/**
 * VEVENT 群から VCALENDAR 全体のテキストを作る (CRLF 区切り)。
 * UID はイベント ID 由来で安定。DTSTAMP は生成時刻 (必須)。
 * 出欠の個人別回答やメールアドレスは含めない。
 */
export function buildIcsFeed(events: IcalEvent[], nowMs = Date.now()): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//oclabo//Oyster Calendar Feed//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  const dtstamp = toIcsStamp(nowMs);
  for (const event of events) {
    const start = jstToIcsUtc(event.startsAt);
    if (!start) continue;
    const end = jstToIcsUtc(event.endsAt) ?? jstToIcsUtc(addOneHourJst(event.startsAt));
    lines.push("BEGIN:VEVENT");
    lines.push(property("UID", `${event.id}@oyster.branchead.com`));
    lines.push(property("DTSTAMP", dtstamp));
    lines.push(property("DTSTART", start));
    if (end) lines.push(property("DTEND", end));
    lines.push(property("SUMMARY", escapeIcsText(event.title)));
    if (event.location) lines.push(property("LOCATION", escapeIcsText(event.location)));
    if (event.description) lines.push(property("DESCRIPTION", escapeIcsText(event.description)));
    if (event.groupName) lines.push(property("X-OCLABO-GROUP", escapeIcsText(event.groupName)));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

function toIcsStamp(ms: number): string {
  const utc = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${utc.getUTCFullYear()}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}${pad(utc.getUTCSeconds())}Z`
  );
}

/** JST の "YYYY-MM-DDTHH:mm" に 1 時間足す。解釈できなければ null。 */
function addOneHourJst(value: string): string | null {
  const epoch = jstToEpochMs(value);
  if (epoch === null) return null;
  return new Date(epoch + JST_OFFSET_MS + 60 * 60 * 1000).toISOString().slice(0, 16);
}
