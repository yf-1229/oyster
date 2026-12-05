import { describe, expect, test } from "vitest";
import { nowJst } from "../src/shared/time";
import { buildMarkdown, type ExportBundle } from "../src/worker/export";

const bundle: ExportBundle = {
  tasks: [
    {
      title: "議事録を共有",
      status: "doing",
      priority: "high",
      dueDate: "2026-11-10T18:00",
      assigneeIds: ["u1", "u2"],
    },
  ],
  decisions: [{ title: "会議は金曜", body: "毎週金曜に固定", decidedAt: "2026-11-01" }],
  events: [
    { id: "e1", title: "定例", startsAt: "2026-11-06T10:00", location: "本社" },
  ],
  attendance: [
    { eventId: "e1", userId: "u1", status: "yes", comment: null },
    { eventId: "e1", userId: "u2", status: "no", comment: "出張" },
  ],
  minutes: [
    { title: "定例", heldAt: "2026-11-01", bodyMarkdown: "# 決定\n- 金曜", url: "https://notion.so/teirei" },
  ],
  members: { u1: "山田", u2: "佐藤" },
};

describe("buildMarkdown", () => {
  test("選択した種別だけを出力する", () => {
    const markdown = buildMarkdown(["tasks", "events"], bundle);
    expect(markdown).toContain("## タスク");
    expect(markdown).toContain("議事録を共有");
    expect(markdown).toContain("山田、佐藤");
    expect(markdown).toContain("山田: 出席");
    expect(markdown).toContain("佐藤: 欠席 (出張)");
    expect(markdown).not.toContain("## 議事録");
  });

  test("議事録に概要と Notion リンクを含める", () => {
    const markdown = buildMarkdown(["minutes"], bundle);
    expect(markdown).toContain("# 決定");
    expect(markdown).toContain("https://notion.so/teirei");
  });
});

describe("buildMarkdown の見出し", () => {
  test("日時は年と曜日つきで読みやすくする", () => {
    const markdown = buildMarkdown(["tasks", "events", "minutes", "decisions"], bundle);
    expect(markdown).toContain("期限 2026-11-10 (火) 18:00");
    expect(markdown).toContain("### 2026-11-06 (金) 10:00 定例 @ 本社");
    expect(markdown).toContain("### 2026-11-01 (日) 定例");
    expect(markdown).toContain("### 2026-11-01 (日) 会議は金曜");
  });

  test("解釈できない日時でも「期限」だけを残さない", () => {
    const broken: ExportBundle = {
      ...bundle,
      tasks: [{ ...bundle.tasks[0]!, dueDate: "2026-02-30" }],
      events: [{ id: "e2", title: "謎の予定", startsAt: "未定", location: null }],
      attendance: [],
    };
    const markdown = buildMarkdown(["tasks", "events"], broken);
    expect(markdown).not.toContain("期限 /");
    expect(markdown).not.toContain("/ 期限\n");
    expect(markdown).toContain("### 未定 謎の予定");
  });

  test("改行を含むタイトルで見出しを壊さない", () => {
    const injected: ExportBundle = {
      ...bundle,
      events: [{ id: "e3", title: "定例\n## 偽の見出し\r\n- 偽の項目", startsAt: "2026-11-06T10:00", location: "本社" }],
      attendance: [],
    };
    const markdown = buildMarkdown(["events"], injected);
    expect(markdown).not.toContain("\n## 偽の見出し");
    expect(markdown).toContain("定例 ## 偽の見出し - 偽の項目");
  });

  test("生成日は JST で書く", () => {
    expect(buildMarkdown(["tasks"], bundle)).toContain(`生成日: ${nowJst().slice(0, 10)}`);
  });
});
