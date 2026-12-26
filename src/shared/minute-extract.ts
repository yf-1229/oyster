/**
 * 議事録からの決定事項・タスク候補の抽出 (Issue #56)。
 *
 * LLM (Workers AI clef-flash) が行の分類だけを担当し、期限日や担当者の
 * 決定はこのモジュールの純粋関数が行の文字列から決定的に取り出す。
 * 抽出結果は必ず人の確認を経てから登録される (サーバーは登録しない)。
 */

export type ExtractedDecisionCandidate = {
  title: string;
  body: string;
};

export type ExtractedTaskCandidate = {
  title: string;
  description: string;
  assigneeIds: string[];
  /** JST の日付のみ (YYYY-MM-DD)。なしは null。 */
  dueDate: string | null;
};

export type MinuteExtractionSource = "ai" | "keyword";

export type MinuteExtraction = {
  source: MinuteExtractionSource;
  decisions: ExtractedDecisionCandidate[];
  tasks: ExtractedTaskCandidate[];
};

export type ExtractMember = { id: string; name: string };

export const MAX_EXTRACT_DECISIONS = 10;
export const MAX_EXTRACT_TASKS = 10;
/** LLM に渡す行数の上限。長い議事録は先頭から優先する。 */
export const MAX_EXTRACT_LINES = 16;
const MAX_LINE_CHARS = 300;
const MIN_LINE_CHARS = 4;
const MAX_TITLE_CHARS = 120;

const DECISION_MARKERS = ["決定", "決まりました", "決定事項", "承認されました", "合意した", "ことになった"];
const TASK_MARKERS = ["todo", "タスク", "宿題", "やること", "対応", "準備", "調整", "依頼", "持ち帰り", "次回までに", "までに"];

/** Markdown の行頭記号を落として 1 行の候補文字列にする。 */
export function cleanLine(raw: string): string {
  return raw
    .replace(/^\s{0,3}(?:#{1,6}\s*|[-*+]\s+|\d+[.)]\s*|>\s*)/, "")
    .replace(/[*_`~]/g, "")
    .trim();
}

/** 抽出対象にする行。空行・短すぎる行・長すぎる行は捨てる。 */
export function candidateLines(bodyMarkdown: string): string[] {
  const lines: string[] = [];
  for (const raw of bodyMarkdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = cleanLine(raw);
    if (line.length < MIN_LINE_CHARS || line.length > MAX_LINE_CHARS) continue;
    if (lines.includes(line)) continue;
    lines.push(line);
    if (lines.length >= MAX_EXTRACT_LINES) break;
  }
  return lines;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function validDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * 行から期限日を拾う。heldAt (YYYY-MM-DD) を基準に、月日だけの表記は
 * 開催年で解釈し、開催日より前なら翌年に倒す。
 */
export function parseDueDateFromLine(line: string, heldAt: string): string | null {
  const baseYear = Number(heldAt.slice(0, 4)) || new Date().getFullYear();
  const base = heldAt.length === 10 ? heldAt : `${heldAt.slice(0, 10)}`;

  const iso = line.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const parsed = validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (parsed) return parsed;
  }

  const jp = line.match(/(\d{1,2})月(\d{1,2})日/);
  if (jp) {
    const month = Number(jp[1]);
    const day = Number(jp[2]);
    const thisYear = validDate(baseYear, month, day);
    if (thisYear && thisYear >= base) return thisYear;
    return validDate(baseYear + 1, month, day);
  }

  const md = line.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/);
  if (md) {
    const month = Number(md[1]);
    const day = Number(md[2]);
    const thisYear = validDate(baseYear, month, day);
    if (thisYear && thisYear >= base) return thisYear;
    return validDate(baseYear + 1, month, day);
  }

  return null;
}

/** 行に含まれるメンバー名を担当候補にする。短い名前の誤一致を避けるため 2 文字以上。 */
export function matchAssignees(line: string, members: ExtractMember[]): string[] {
  const ids: string[] = [];
  for (const member of members) {
    const name = member.name.trim();
    if (name.length < 2) continue;
    if (line.includes(name) && !ids.includes(member.id)) ids.push(member.id);
  }
  return ids;
}

function isDecisionLine(line: string): boolean {
  const lower = line.toLowerCase();
  return DECISION_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
}

function isTaskLine(line: string): boolean {
  const lower = line.toLowerCase();
  return TASK_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
}

function toTitle(line: string): string {
  return line.length > MAX_TITLE_CHARS ? `${line.slice(0, MAX_TITLE_CHARS - 1)}…` : line;
}

/**
 * キーワードのみのフォールバック抽出。LLM が使えない環境・aiEnabled=false でも
 * 候補を出す。LLM と違って行の分類精度は低いことを source で示す。
 */
export function extractByKeyword(
  bodyMarkdown: string,
  members: ExtractMember[],
  heldAt: string,
): MinuteExtraction {
  const decisions: ExtractedDecisionCandidate[] = [];
  const tasks: ExtractedTaskCandidate[] = [];
  for (const line of candidateLines(bodyMarkdown)) {
    if (isDecisionLine(line)) {
      decisions.push({ title: toTitle(line), body: line });
    } else if (isTaskLine(line)) {
      tasks.push({
        title: toTitle(line),
        description: line,
        assigneeIds: matchAssignees(line, members),
        dueDate: parseDueDateFromLine(line, heldAt),
      });
    }
    if (decisions.length >= MAX_EXTRACT_DECISIONS && tasks.length >= MAX_EXTRACT_TASKS) break;
  }
  return {
    source: "keyword",
    decisions: decisions.slice(0, MAX_EXTRACT_DECISIONS),
    tasks: tasks.slice(0, MAX_EXTRACT_TASKS),
  };
}

/**
 * clef の分類結果 (行 index -> {decision, task}) から候補を組み立てる。
 * 期限・担当は行の文字列から決定的に拾う。
 */
export function buildFromClassification(
  lines: string[],
  scores: Array<{ decision: number; task: number }>,
  members: ExtractMember[],
  heldAt: string,
  minScore: number,
): MinuteExtraction {
  const decisions: ExtractedDecisionCandidate[] = [];
  const tasks: ExtractedTaskCandidate[] = [];
  lines.forEach((line, index) => {
    const score = scores[index];
    if (!score) return;
    if (score.decision >= minScore) {
      decisions.push({ title: toTitle(line), body: line });
    } else if (score.task >= minScore) {
      tasks.push({
        title: toTitle(line),
        description: line,
        assigneeIds: matchAssignees(line, members),
        dueDate: parseDueDateFromLine(line, heldAt),
      });
    }
  });
  return {
    source: "ai",
    decisions: decisions.slice(0, MAX_EXTRACT_DECISIONS),
    tasks: tasks.slice(0, MAX_EXTRACT_TASKS),
  };
}
