import { describe, expect, test } from "vitest";
import {
  buildFromClassification,
  candidateLines,
  cleanLine,
  extractByKeyword,
  matchAssignees,
  MAX_EXTRACT_DECISIONS,
  MAX_EXTRACT_LINES,
  MAX_EXTRACT_TASKS,
  parseDueDateFromLine,
} from "../src/shared/minute-extract";

const MEMBERS = [
  { id: "u-yamada", name: "山田" },
  { id: "u-tanaka", name: "田中" },
  { id: "u-a", name: "A" },
];

describe("cleanLine", () => {
  test("行頭の Markdown 記号と装飾を落とす", () => {
    expect(cleanLine("# 見出し")).toBe("見出し");
    expect(cleanLine("- 箇条書き")).toBe("箇条書き");
    expect(cleanLine("1. 番号付き")).toBe("番号付き");
    expect(cleanLine("> 引用")).toBe("引用");
    expect(cleanLine("**太字** の行")).toBe("太字 の行");
    expect(cleanLine("  - インデント付き")).toBe("インデント付き");
  });
});

describe("candidateLines", () => {
  test("空行・短すぎる行・長すぎる行・重複行を捨てる", () => {
    const body = ["", "abc", "x".repeat(301), "決定した", "決定した", "タスクあり"].join("\n");
    expect(candidateLines(body)).toEqual(["決定した", "タスクあり"]);
  });

  test("最大行数で打ち切る", () => {
    const body = Array.from({ length: MAX_EXTRACT_LINES + 5 }, (_, i) => `行の番号 ${i}`).join(
      "\n",
    );
    const lines = candidateLines(body);
    expect(lines).toHaveLength(MAX_EXTRACT_LINES);
    expect(lines[0]).toBe("行の番号 0");
  });
});

describe("parseDueDateFromLine", () => {
  const heldAt = "2026-12-26";

  test("ISO 形式の日付をそのまま返す", () => {
    expect(parseDueDateFromLine("2026/1/5 までに対応", heldAt)).toBe("2026-01-05");
    expect(parseDueDateFromLine("2027-03-01 までに準備", heldAt)).toBe("2027-03-01");
  });

  test("月日だけの表記は開催年で解釈し、開催日より前なら翌年に倒す", () => {
    expect(parseDueDateFromLine("12月28日までに", heldAt)).toBe("2026-12-28");
    expect(parseDueDateFromLine("3月5日までに", heldAt)).toBe("2027-03-05");
    expect(parseDueDateFromLine("12/28 までに", heldAt)).toBe("2026-12-28");
    expect(parseDueDateFromLine("1/10 までに", heldAt)).toBe("2027-01-10");
  });

  test("存在しない日付や日付を含まない行は null", () => {
    expect(parseDueDateFromLine("2月30日までに", heldAt)).toBeNull();
    expect(parseDueDateFromLine("13月1日までに", heldAt)).toBeNull();
    expect(parseDueDateFromLine("期限なしのタスク", heldAt)).toBeNull();
  });
});

describe("matchAssignees", () => {
  test("行に含まれる 2 文字以上のメンバー名を担当候補にする", () => {
    expect(matchAssignees("山田さんと田中さんが対応", MEMBERS).sort()).toEqual([
      "u-tanaka",
      "u-yamada",
    ]);
  });

  test("1 文字の名前は誤一致を避けるため候補にしない", () => {
    expect(matchAssignees("A が対応する", MEMBERS)).toEqual([]);
  });
});

describe("extractByKeyword", () => {
  test("決定・タスクのマーカー行を候補に分類する", () => {
    const body = [
      "次期プランを決定した",
      "山田さんが資料を準備する (3月5日までに)",
      "ただの議事メモ",
    ].join("\n");
    const result = extractByKeyword(body, MEMBERS, "2026-12-26");
    expect(result.source).toBe("keyword");
    expect(result.decisions).toEqual([
      { title: "次期プランを決定した", body: "次期プランを決定した" },
    ]);
    expect(result.tasks).toEqual([
      {
        title: "山田さんが資料を準備する (3月5日までに)",
        description: "山田さんが資料を準備する (3月5日までに)",
        assigneeIds: ["u-yamada"],
        dueDate: "2027-03-05",
      },
    ]);
  });

  test("件数上限を超えた候補は切り捨てる", () => {
    const body = Array.from(
      { length: MAX_EXTRACT_DECISIONS + MAX_EXTRACT_TASKS + 4 },
      (_, i) => `決定事項その ${i}`,
    ).join("\n");
    const result = extractByKeyword(body, [], "2026-12-26");
    expect(result.decisions).toHaveLength(MAX_EXTRACT_DECISIONS);
  });
});

describe("buildFromClassification", () => {
  const lines = ["プランを決定した", "山田さんが資料を準備する", "関係ないメモ"];

  test("スコアが minScore 以上の行だけを候補にし、source は ai", () => {
    const result = buildFromClassification(
      lines,
      [
        { decision: 0.9, task: 0.1 },
        { decision: 0.2, task: 0.95 },
        { decision: 0.5, task: 0.5 },
      ],
      MEMBERS,
      "2026-12-26",
      0.7,
    );
    expect(result.source).toBe("ai");
    expect(result.decisions.map((d) => d.title)).toEqual(["プランを決定した"]);
    expect(result.tasks).toEqual([
      {
        title: "山田さんが資料を準備する",
        description: "山田さんが資料を準備する",
        assigneeIds: ["u-yamada"],
        dueDate: null,
      },
    ]);
  });

  test("決定とタスクの両方が閾値を超える場合は決定を優先する", () => {
    const result = buildFromClassification(
      ["決定でありタスクでもある"],
      [{ decision: 0.9, task: 0.9 }],
      [],
      "2026-12-26",
      0.7,
    );
    expect(result.decisions).toHaveLength(1);
    expect(result.tasks).toHaveLength(0);
  });

  test("行数とスコア配列の長さが違っても安全に動く", () => {
    const result = buildFromClassification(lines, [{ decision: 0.99, task: 0 }], [], "2026-12-26", 0.7);
    expect(result.decisions).toHaveLength(1);
    expect(result.tasks).toHaveLength(0);
  });
});
