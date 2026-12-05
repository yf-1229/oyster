import { describe, expect, it } from "vitest";
import {
  buildAiBundle,
  cacheKey,
  chunkMarkdown,
  mergeLabels,
  metadataChunk,
  pickCandidateLabels,
  scoreKeywordChunks,
  searchTerms,
  splitCandidates,
} from "../src/shared/ai";

describe("chunkMarkdown", () => {
  it("returns one chunk for short text", () => {
    const result = chunkMarkdown("短い本文です。");
    expect(result.truncated).toBe(false);
    expect(result.chunks).toHaveLength(1);
    expect(result.chunks[0]).toMatchObject({ index: 0, text: "短い本文です。", kind: "body" });
  });

  it("splits long text at or below 2000 chars", () => {
    const result = chunkMarkdown("あ".repeat(4500));
    expect(result.chunks.length).toBeGreaterThan(1);
    expect(result.chunks.every((chunk) => chunk.charCount <= 2000)).toBe(true);
  });

  it("caps at 100 chunks and marks truncated", () => {
    const text = Array.from({ length: 120 }, () => "あ".repeat(1900)).join("\n\n");
    const result = chunkMarkdown(text);
    expect(result.chunks).toHaveLength(100);
    expect(result.truncated).toBe(true);
  });

  it("returns no chunks for empty text", () => {
    expect(chunkMarkdown("   ").chunks).toEqual([]);
  });
});

describe("metadataChunk", () => {
  it("includes filename, labels and url", () => {
    const chunk = metadataChunk("予算.md", ["予算"], "https://example.com");
    expect(chunk.text).toContain("予算.md");
    expect(chunk.text).toContain("予算");
    expect(chunk.text).toContain("https://example.com");
    expect(chunk.kind).toBe("metadata");
  });
});

describe("searchTerms", () => {
  it("splits on spaces and punctuation", () => {
    expect(searchTerms("予算 会議、資料")).toEqual(["予算", "会議", "資料"]);
  });

  it("adds CJK 2-grams", () => {
    expect(searchTerms("予算会議")).toEqual(expect.arrayContaining(["予算", "算会", "会議"]));
  });

  it("caps at 8 terms and 48 bytes", () => {
    const terms = searchTerms(
      "あ".repeat(100) + " " + Array.from({ length: 20 }, (_, i) => `語${i}語`).join(" "),
    );
    expect(terms.length).toBeLessThanOrEqual(8);
    expect(terms.every((term) => new TextEncoder().encode(term).length <= 48)).toBe(true);
  });
});

describe("scoreKeywordChunks", () => {
  it("ranks label and filename matches above body matches", () => {
    const terms = ["予算"];
    const body = scoreKeywordChunks({ text: "予算の話", filename: "a.md", labels: [] }, terms);
    const filename = scoreKeywordChunks({ text: "関係なし", filename: "予算.md", labels: [] }, terms);
    const label = scoreKeywordChunks({ text: "関係なし", filename: "a.md", labels: ["予算"] }, terms);
    expect(filename).toBeGreaterThan(body);
    expect(label).toBeGreaterThan(filename);
  });

  it("全角・半角の揺れを吸収する (NFKC)", () => {
    const terms = searchTerms("tokyo");
    const fullWidth = scoreKeywordChunks({ text: "ＴＯＫＹＯ の資料", filename: "a.md", labels: [] }, terms);
    const halfWidth = scoreKeywordChunks({ text: "tokyo の資料", filename: "a.md", labels: [] }, terms);
    expect(fullWidth).toBe(halfWidth);
    // 半角カナのクエリも全角カナの本文に当たる
    expect(
      scoreKeywordChunks({ text: "ハンカク", filename: "a.md", labels: [] }, searchTerms("ﾊﾝｶｸ")),
    ).toBeGreaterThan(0);
  });
});

describe("mergeLabels", () => {
  it("dedupes and caps at 10", () => {
    expect(mergeLabels(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(mergeLabels(Array.from({ length: 10 }, (_, i) => `l${i}`), ["x"])).toHaveLength(10);
  });
});

describe("splitCandidates", () => {
  it("returns manual matches and unlabeled files", () => {
    const files = [
      { id: "1", labels: ["予算"] },
      { id: "2", labels: [] },
      { id: "3", labels: ["会議"] },
    ];
    expect(splitCandidates(files, ["予算"])).toEqual({
      manual: [files[0]],
      unlabeled: [files[1]],
    });
  });

  it("returns all manual files when no labels are selected", () => {
    const files = [
      { id: "1", labels: ["予算"] },
      { id: "2", labels: [] },
    ];
    expect(splitCandidates(files, [])).toEqual({ manual: [files[0]], unlabeled: [files[1]] });
  });
});

describe("buildAiBundle", () => {
  it("題名やクエリの改行で見出しを壊さない", () => {
    const markdown = buildAiBundle(
      "予算\n## 偽の見出し",
      [
        {
          id: "f1",
          groupId: null,
          filename: "a\nb.md",
          labels: ["ラベル\n2"],
          url: null,
          score: 1,
          source: "manual" as const,
          truncated: false,
          chunks: [{ id: "c1", index: 0, text: "本文", charCount: 2, kind: "body" as const, score: 1 }],
        },
      ],
      ["c1"],
      "2026-11-03T10:00",
    );
    expect(markdown).toContain("## 1. a b.md");
    expect(markdown).toContain("トピック: 予算 ## 偽の見出し");
    expect(markdown).not.toContain("\n## 偽の見出し");
  });

  it("includes only selected chunks and source info", () => {
    const files = [
      {
        id: "f1",
        groupId: "g1",
        filename: "予算.md",
        labels: ["予算"],
        url: null,
        score: 0.9,
        source: "manual" as const,
        truncated: false,
        chunks: [
          { id: "f1:0", index: 0, text: "本文A", charCount: 3, kind: "body" as const, score: 0.9 },
          { id: "f1:1", index: 1, text: "本文B", charCount: 3, kind: "body" as const, score: 0.8 },
        ],
      },
    ];
    const bundle = buildAiBundle("予算", files, ["f1:1"], "2026-11-08T00:00:00.000Z");
    expect(bundle).toContain("本文B");
    expect(bundle).not.toContain("本文A");
    expect(bundle).toContain("予算.md");
    expect(bundle).toContain("/groups/g1");
    expect(bundle).toContain("1ファイル / 1チャンク");
  });
});

describe("cacheKey", () => {
  it("changes when labels or aiEnabled change", async () => {
    const base = await cacheKey("予算", "g1", [], true, "g1", 20);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await cacheKey("予算", "g1", ["会議"], true, "g1", 20)).not.toBe(base);
    expect(await cacheKey("予算", "g1", [], false, "g1", 20)).not.toBe(base);
    expect(await cacheKey("予算", "g1", [], true, "g2", 20)).not.toBe(base);
    expect(await cacheKey("予算", "g1", [], true, "g1", 10)).not.toBe(base);
  });
});

describe("pickCandidateLabels", () => {
  it("dedupes and caps at 64", () => {
    expect(pickCandidateLabels(["会議"], ["会議", "予算"])).toEqual(["会議", "予算"]);
    expect(pickCandidateLabels(Array.from({ length: 70 }, (_, i) => `l${i}`), [])).toHaveLength(64);
  });
});
