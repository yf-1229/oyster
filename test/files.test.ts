import { describe, expect, it } from "vitest";
import {
  buildMarkdownBundle,
  isSpreadsheetFile,
  isTextualFile,
  parseDelimited,
  reorderIds,
  surveyShareIdForClient,
  surveyShareIdFromPath,
} from "../src/shared/files";

describe("buildMarkdownBundle", () => {
  it("returns empty markdown when nothing is includable", () => {
    expect(buildMarkdownBundle([{ filename: "a.png", bodyMarkdown: null, url: null }])).toEqual({
      markdown: "",
      included: 0,
      skipped: 1,
    });
  });

  it("joins bodies with a markdown rule", () => {
    const result = buildMarkdownBundle([
      { filename: "a.md", bodyMarkdown: "AAA", url: null },
      { filename: "b.md", bodyMarkdown: "BBB", url: null },
    ]);
    expect(result.included).toBe(2);
    expect(result.markdown).toBe("## a.md\n\nAAA\n\n---\n\n## b.md\n\nBBB");
  });

  it("includes links as title plus URL", () => {
    const result = buildMarkdownBundle([
      { filename: "予算", bodyMarkdown: null, url: "https://docs.google.com/spreadsheets/d/x" },
    ]);
    expect(result.markdown).toBe(
      "## 予算\n\nURL: https://docs.google.com/spreadsheets/d/x",
    );
    expect(result.skipped).toBe(0);
  });
});

describe("parseDelimited", () => {
  it("handles quotes, embedded commas and newlines", () => {
    expect(parseDelimited('a,"b,c","d\n e"\r\n1,2,3', ",")).toEqual([
      ["a", "b,c", "d\n e"],
      ["1", "2", "3"],
    ]);
  });
});

describe("reorderIds", () => {
  it("moves an id before another id", () => {
    expect(reorderIds(["a", "b", "c"], "c", "b")).toEqual(["a", "c", "b"]);
  });

  it("appends when beforeId is null or unknown", () => {
    expect(reorderIds(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(reorderIds(["a", "b"], "a", "zzz")).toEqual(["b", "a"]);
  });
});

describe("file classification", () => {
  it("marks images and spreadsheets as not textual", () => {
    expect(isTextualFile("photo.png", "image/png")).toBe(false);
    expect(
      isTextualFile(
        "book.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toBe(false);
    expect(isTextualFile("notes.md", "text/markdown")).toBe(true);
    expect(isTextualFile("paper.pdf", "application/pdf")).toBe(false);
  });

  it("recognises spreadsheets", () => {
    expect(isSpreadsheetFile("book.xlsx", "")).toBe(true);
    expect(isSpreadsheetFile("data.csv", "text/csv")).toBe(true);
    expect(isSpreadsheetFile("notes.md", "text/markdown")).toBe(false);
  });
});

describe("surveyShareIdFromPath", () => {
  it("オリジンが変わっても同じグループの共有 ID を取り出す", () => {
    expect(surveyShareIdFromPath("/groups/g1?survey=s1", "g1")).toBe("s1");
    expect(
      surveyShareIdFromPath("https://old.example.com/groups/g1?survey=s1&download=1", "g1"),
    ).toBe("s1");
    expect(surveyShareIdFromPath("https://app.example.com/groups/g1/?survey=s2", "g1")).toBe("s2");
  });

  it("別グループ・無関係なパス・不正な URL は共有リンクとみなさない", () => {
    expect(surveyShareIdFromPath("https://old.example.com/groups/g2?survey=s1", "g1")).toBeNull();
    expect(surveyShareIdFromPath("https://example.com/survey?survey=s1", "g1")).toBeNull();
    expect(surveyShareIdFromPath("https://app.example.com/files/g1?survey=s1", "g1")).toBeNull();
    expect(surveyShareIdFromPath("not a url", "g1")).toBeNull();
    expect(surveyShareIdFromPath(null, "g1")).toBeNull();
    expect(surveyShareIdFromPath("/groups/g1?survey=s1", "")).toBeNull();
  });
});

describe("surveyShareIdForClient", () => {
  const origin = "https://app.example.com";

  it("新形式 ID は旧オリジンでも共有カードとして追従する", () => {
    expect(
      surveyShareIdForClient(
        "https://old.example.com/groups/g1?survey=s1",
        "survey-0123456789abcdef",
        "g1",
        origin,
      ),
    ).toBe("s1");
  });

  it("旧形式は同一オリジンだけを共有カードとみなし、外部の似た URL を除外する", () => {
    expect(surveyShareIdForClient("/groups/g1?survey=s1", "legacy-id", "g1", origin)).toBe("s1");
    expect(
      surveyShareIdForClient(
        "https://outside.example.com/groups/g1?survey=s1",
        "manual-lookalike",
        "g1",
        origin,
      ),
    ).toBeNull();
  });
});
