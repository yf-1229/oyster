import { PRODUCT_NAME } from "../shared/brand";
import { ATTENDANCE_LABELS, type AttendanceStatus, type ExportType } from "../shared/domain";
import { PRIORITY_LABELS, TASK_STATUS_LABELS, type Priority, type TaskStatus } from "../shared/tasks";
import { formatDateTime, nowJst } from "../shared/time";

export type ExportBundle = {
  tasks: Array<{
    title: string;
    status: TaskStatus;
    priority: Priority;
    dueDate: string | null;
    assigneeIds: string[];
  }>;
  decisions: Array<{ title: string; body: string; decidedAt: string }>;
  events: Array<{ id: string; title: string; startsAt: string; location: string | null }>;
  attendance: Array<{ eventId: string; userId: string; status: AttendanceStatus; comment: string | null }>;
  minutes: Array<{ title: string; heldAt: string; bodyMarkdown: string; url: string | null }>;
  members: Record<string, string>;
};

// 見出しや 1 行の項目に改行が混ざると、Markdown の構造が壊れて別の見出しになる。
const line = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

function taskSection(bundle: ExportBundle) {
  const heading = "## タスク";
  if (bundle.tasks.length === 0) return `${heading}\n\nなし\n`;
  return [
    heading,
    "",
    ...bundle.tasks.map((task) => {
      const assignees =
        task.assigneeIds.map((id) => bundle.members[id] ?? "不明").join("、") || "未割当";
      // 解釈できない期限は何も書かない (「期限 」だけが残らないように)。
      const dueAt = formatDateTime(task.dueDate);
      const due = dueAt ? ` / 期限 ${dueAt}` : "";
      return `- [${TASK_STATUS_LABELS[task.status]}] ${line(task.title)} (${PRIORITY_LABELS[task.priority]} / ${assignees}${due})`;
    }),
    "",
  ].join("\n");
}

function decisionSection(bundle: ExportBundle) {
  const heading = "## 決定事項";
  if (bundle.decisions.length === 0) return `${heading}\n\nなし\n`;
  return [
    heading,
    "",
    ...bundle.decisions.map(
      (decision) =>
        `### ${formatDateTime(decision.decidedAt) || line(decision.decidedAt)} ${line(decision.title)}\n\n${decision.body}\n`,
    ),
  ].join("\n");
}

function eventSection(bundle: ExportBundle) {
  const heading = "## イベント・出欠";
  if (bundle.events.length === 0) return `${heading}\n\nなし\n`;
  return [
    heading,
    "",
    ...bundle.events.map((event) => {
      const answers = bundle.attendance.filter((row) => row.eventId === event.id);
      const summary = answers
        .map((row) => {
          const name = bundle.members[row.userId] ?? "不明";
          return `${name}: ${ATTENDANCE_LABELS[row.status]}${row.comment ? ` (${line(row.comment)})` : ""}`;
        })
        .join(" / ");
      const startsAt = formatDateTime(event.startsAt) || line(event.startsAt);
      return `### ${startsAt} ${line(event.title)}${event.location ? ` @ ${line(event.location)}` : ""}\n\n${summary || "回答なし"}\n`;
    }),
  ].join("\n");
}

function minuteSection(bundle: ExportBundle) {
  const heading = "## 議事録";
  if (bundle.minutes.length === 0) return `${heading}\n\nなし\n`;
  return [
    heading,
    "",
    ...bundle.minutes.map(
      (minute) =>
        `### ${formatDateTime(minute.heldAt) || line(minute.heldAt)} ${line(minute.title)}\n${minute.url ? `\n${minute.url}\n` : ""}\n${minute.bodyMarkdown}\n`,
    ),
  ].join("\n");
}

export function buildMarkdown(types: ExportType[], bundle: ExportBundle): string {
  // 生成日は JST で書く (UTC だと 0〜9 時に前日になる)。
  const sections: string[] = [`# ${PRODUCT_NAME} エクスポート\n\n生成日: ${nowJst().slice(0, 10)}\n`];
  if (types.includes("tasks")) sections.push(taskSection(bundle));
  if (types.includes("decisions")) sections.push(decisionSection(bundle));
  if (types.includes("events")) sections.push(eventSection(bundle));
  if (types.includes("minutes")) sections.push(minuteSection(bundle));
  return sections.join("\n---\n\n");
}
