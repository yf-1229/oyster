import { describe, expect, test } from "vitest";
import {
  applyStudyFilters,
  composition,
  multiResponse,
  numericSummary,
  periodRange,
  scaleDistribution,
  textAnalysis,
  timeSeries,
  type StudyFilter,
} from "../src/shared/analysis";

const rows = [
  ["1", "2024-01-01", "男性", "3", "SNS;友人", "使いにくい", "30", "満足"],
  ["2", "2024-01-02", "女性", "4", "SNS", "良かった", "45", "満足"],
  ["3", "2024-01-03", "男性", "2", "友人", "また使いたい", "600", "不満"],
  ["4", "2024-01-04", "女性", "5", "", "", "12", "満足"],
  ["5", "2024-01-05", "その他", "1", "TV;SNS", "改善点は特になし", "8", "不満"],
];
const columns = ["id", "回答日", "性別", "満足度", "きっかけ", "コメント", "所要秒", "総合評価"];
const idx = (name: string) => columns.indexOf(name);

describe("composition", () => {
  test("件数降順で無回答は最後", () => {
    const result = composition(rows, idx("総合評価"));
    expect(result[0]!.label).toBe("満足");
    expect(result.map((item) => item.label)).toEqual(["満足", "不満"]);
    expect(result[0]!.count).toBe(3);
    expect(result[0]!.ratio).toBe(0.6);
  });

  test("欠損は (無回答) にまとめる", () => {
    const result = composition(rows, idx("コメント"));
    expect(result.some((item) => item.label === "(無回答)" && item.count === 1)).toBe(true);
  });
});

describe("scaleDistribution", () => {
  test("度数分布と平均", () => {
    const result = scaleDistribution(rows, idx("満足度"));
    expect(result.answered).toBe(5);
    expect(result.rows.map((row) => row.label)).toEqual(["1", "2", "3", "4", "5"]);
    expect(result.average).toBe(3);
  });
});

describe("multiResponse", () => {
  test("回答率 (MA) は回答者数が分母", () => {
    const result = multiResponse(rows, idx("きっかけ"));
    expect(result.answered).toBe(4);
    const sns = result.rows.find((row) => row.label === "SNS")!;
    expect(sns.count).toBe(3);
    expect(sns.rate).toBe(3 / 4);
  });
});

describe("numericSummary", () => {
  test("要約とヒストグラム", () => {
    const { summary } = numericSummary(rows, idx("所要秒"), 4);
    expect(summary.count).toBe(5);
    expect(summary.min).toBe(8);
    expect(summary.max).toBe(600);
    expect(summary.median).toBe(30);
  });

  test("偶数個の中央値は真ん中 2 つの平均", () => {
    const even = [["1"], ["2"], ["3"], ["4"]];
    expect(numericSummary(even, 0).summary.median).toBe(2.5);
  });

  test("ビンの数が変でも壊れない", () => {
    const values = [["1"], ["2"], ["3"]];
    expect(numericSummary(values, 0, 0).bins).toHaveLength(1);
    expect(numericSummary(values, 0, -5).bins).toHaveLength(1);
    expect(numericSummary(values, 0, 2.7).bins).toHaveLength(2);
    // すべて同じ値ならビンは 1 つにまとめる
    expect(numericSummary([["5"], ["5"]], 0, 8).bins).toHaveLength(1);
    // 上限 50 と NaN も安全
    expect(numericSummary(values, 0, 200).bins).toHaveLength(50);
    expect(numericSummary(values, 0, Number.NaN).bins).toHaveLength(1);
    // ビンの合計は件数と一致する (取りこぼしなし)
    const wide = Array.from({ length: 30 }, (_, i) => [String(i)]);
    for (const count of [1, 3, 8, 50]) {
      const bins = numericSummary(wide, 0, count).bins;
      expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(30);
    }
  });

  test("数値が無い列は 0 件として返す", () => {
    const empty = numericSummary([[""], ["abc"]], 0);
    expect(empty.summary).toEqual({ count: 0, min: 0, max: 0, average: 0, median: 0 });
    expect(empty.bins).toEqual([]);
  });
});

describe("textAnalysis", () => {
  test("回答数・文字数・キーワード", () => {
    const result = textAnalysis(rows, idx("コメント"));
    expect(result.answered).toBe(4);
    expect(result.averageLength).toBeGreaterThan(0);
    expect(result.keywords.length).toBeLessThanOrEqual(8);
  });
});

describe("timeSeries / periodRange", () => {
  test("日次と回収期間", () => {
    const series = timeSeries(rows, idx("回答日"));
    expect(series.granularity).toBe("day");
    expect(series.points).toHaveLength(5);
    const range = periodRange(rows, idx("回答日"))!;
    expect(range).toEqual({ from: "2024-01-01", to: "2024-01-05" });
  });
});

describe("applyStudyFilters", () => {
  test("カテゴリチップ (複数選択)", () => {
    const filter: StudyFilter = { kind: "category", column: "性別", values: ["男性"] };
    const filtered = applyStudyFilters(rows, columns, [filter]);
    expect(filtered).toHaveLength(2);
    expect(filtered.every((row) => row[idx("性別")] === "男性")).toBe(true);
  });

  test("値が空 (全選択) なら絞り込まない", () => {
    const filtered = applyStudyFilters(rows, columns, [
      { kind: "category", column: "性別", values: [] },
    ]);
    expect(filtered).toHaveLength(rows.length);
  });

  test("範囲スライダー", () => {
    const filtered = applyStudyFilters(rows, columns, [
      { kind: "range", column: "所要秒", min: 10, max: 100 },
    ]);
    expect(filtered).toHaveLength(3);
  });

  test("期間チップ (過去N日)", () => {
    const bound = Date.UTC(2024, 0, 5);
    const filtered = applyStudyFilters(
      rows,
      columns,
      [{ kind: "period", column: "回答日", days: 2, from: "", to: "" }],
      bound,
    );
    expect(filtered.map((row) => row[idx("id")])).toEqual(["4", "5"]);
  });

  test("直回答の除外", () => {
    const filtered = applyStudyFilters(rows, columns, [
      { kind: "excludeShortSeconds", column: "所要秒", seconds: 10 },
    ]);
    expect(filtered).toHaveLength(4);
    const excluded = rows.length - filtered.length;
    expect(excluded).toBe(1);
  });

  test("複数条件の AND", () => {
    const filtered = applyStudyFilters(rows, columns, [
      { kind: "category", column: "総合評価", values: ["満足"] },
      { kind: "range", column: "所要秒", min: 0, max: 60 },
    ]);
    expect(filtered).toHaveLength(3);
  });
});
