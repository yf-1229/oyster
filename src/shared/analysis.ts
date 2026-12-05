/** テンプレート集計と分析用フィルタ。クライアント分析画面用の純粋関数。 */

import { toDate, toNumber } from "./labels";

export type { ColumnLabel } from "./labels";

// ---------------------------------------------------------------------------
// 条件 (分析画面の下部シートで編集する)
// ---------------------------------------------------------------------------

export type StudyFilter =
  | { kind: "category"; column: string; values: string[] }
  | { kind: "range"; column: string; min: number; max: number }
  | { kind: "period"; column: string; days: number | null; from: string; to: string }
  | { kind: "excludeShortSeconds"; column: string; seconds: number };

export const FILTER_KIND_LABELS: Record<StudyFilter["kind"], string> = {
  category: "カテゴリ",
  range: "範囲",
  period: "期間",
  excludeShortSeconds: "除外",
};

/** フィルタが1行にもマッチするか。 */
function matchFilter(
  row: string[],
  indexOf: (column: string) => number,
  filter: StudyFilter,
  boundTime: number | null,
): boolean {
  const index = indexOf(filter.column);
  if (index === -1) return true;
  const cell = (row as unknown as string[])[index] ?? "";
  switch (filter.kind) {
    case "category": {
      if (filter.values.length === 0) return true;
      return filter.values.includes(cell.trim());
    }
    case "range": {
      const value = toNumber(cell);
      return value === null || (value >= filter.min && value <= filter.max);
    }
    case "period": {
      const time = toDate(cell);
      if (time === null) return true;
      if (filter.from && time < Date.parse(filter.from)) return false;
      if (filter.to && time > Date.parse(filter.to) + 86_399_000) return false;
      if (filter.days !== null && boundTime !== null && time < boundTime - (filter.days - 1) * 86_400_000) {
        return false;
      }
      return true;
    }
    case "excludeShortSeconds": {
      const seconds = toNumber(cell);
      return seconds === null || seconds >= filter.seconds;
    }
  }
}

/** 全フィルタを適用した行を返す。boundTime は期間チップ「過去N日」の基準時刻 (UTC ms)。 */
export function applyStudyFilters(
  rows: string[][],
  columns: string[],
  filters: StudyFilter[],
  boundTime: number | null = null,
): string[][] {
  if (filters.length === 0) return rows;
  const cache = new Map<string, number>();
  const indexOf = (column: string) => {
    let index = cache.get(column);
    if (index === undefined) {
      index = columns.indexOf(column);
      cache.set(column, index);
    }
    return index;
  };
  return rows.filter((row) =>
    filters.every((filter) => matchFilter(row, indexOf, filter, boundTime)),
  );}

// ---------------------------------------------------------------------------
// テンプレート集計
// ---------------------------------------------------------------------------

export type CompositionRow = { label: string; count: number; ratio: number };

/** 単一選択 (カテゴリ) の構成比。欠損は「(無回答)」にまとめる。 */
export function composition(rows: string[][], index: number): CompositionRow[] {
  const counts = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const cell = (row[index] ?? "").trim();
    const label = cell === "" ? "(無回答)" : cell;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    total++;
  }
  const result = [...counts.entries()].map(([label, count]) => ({
    label,
    count,
    ratio: total > 0 ? count / total : 0,
  }));
  const unanswered = result.find((item) => item.label === "(無回答)");
  const answered = result
    .filter((item) => item.label !== "(無回答)")
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ja"));
  return unanswered ? [...answered, unanswered] : answered;
}

export type ScaleRow = { label: string; count: number; ratio: number };
export type ScaleResult = {
  rows: ScaleRow[];
  average: number | null;
  answered: number;
};

/** 尺度 (5段階等) の度数分布 + 平均。数値は昇順、テキストは辞書順に並べる。 */
export function scaleDistribution(rows: string[][], index: number): ScaleResult {
  const counts = new Map<string, number>();
  let numericSum = 0;
  let numericCount = 0;
  let answered = 0;
  for (const row of rows) {
    const cell = (row[index] ?? "").trim();
    if (cell === "") continue;
    answered++;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
    const numeric = toNumber(cell);
    if (numeric !== null) {
      numericSum += numeric;
      numericCount++;
    }
  }
  const keys = [...counts.keys()].sort((a, b) => {
    const na = toNumber(a);
    const nb = toNumber(b);
    if (na !== null && nb !== null) return na - nb;
    return a.localeCompare(b, "ja");
  });
  return {
    rows: keys.map((label) => ({
      label,
      count: counts.get(label)!,
      ratio: answered > 0 ? (counts.get(label) ?? 0) / answered : 0,
    })),
    average: numericCount > 0 ? numericSum / numericCount : null,
    answered,
  };
}

export type MultiRow = { label: string; count: number; rate: number };

/** 複数選択の回答率 (MA)。回答者数 = 空でない行数。区切りは ;、|。 */
export function multiResponse(rows: string[][], index: number): { rows: MultiRow[]; answered: number } {
  const counts = new Map<string, number>();
  let answered = 0;
  for (const row of rows) {
    const cell = (row[index] ?? "").trim();
    if (cell === "") continue;
    answered++;
    for (const token of cell.split(/[;、|]/)) {
      const label = token.trim();
      if (!label) continue;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  const result = [...counts.entries()]
    .map(([label, count]) => ({ label, count, rate: answered > 0 ? count / answered : 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ja"));
  return { rows: result, answered };
}

export type NumericSummary = {
  count: number;
  min: number;
  max: number;
  average: number;
  median: number;
};

export type Bin = { label: string; count: number };

/** 数値列の要約 + ヒストグラム。 */
export function numericSummary(
  rows: string[][],
  index: number,
  binCount = 8,
): { summary: NumericSummary; bins: Bin[] } {
  // ビンの数が 0 以下・小数・巨大だと、幅が Infinity になったりループが 0 回になったりする。
  const bucketCount = Math.max(1, Math.min(50, Math.floor(binCount) || 1));
  const numbers: number[] = [];
  for (const row of rows) {
    const value = toNumber(row[index] ?? "");
    if (value !== null) numbers.push(value);
  }
  if (numbers.length === 0) {
    return {
      summary: { count: 0, min: 0, max: 0, average: 0, median: 0 },
      bins: [],
    };
  }
  const sorted = [...numbers].sort((a, b) => a - b);
  const summary: NumericSummary = {
    count: numbers.length,
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
    average: numbers.reduce((acc, value) => acc + value, 0) / numbers.length,
    // 偶数個の中央値は真ん中 2 つの平均 (表計算ソフトの MEDIAN と同じ)。
    median:
      sorted.length % 2 === 1
        ? sorted[(sorted.length - 1) / 2]!
        : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2,
  };
  const bins: Bin[] = [];
  if (summary.max > summary.min) {
    const width = (summary.max - summary.min) / bucketCount;
    const last = bucketCount - 1;
    for (let i = 0; i < bucketCount; i++) {
      // 境目は「最小 + 幅 × 位置」で毎回作り直す。前のビンの high に足すと
      // 浮動小数の誤差で隙間ができ、その値がどのビンにも入らない (合計が件数より減る)。
      const low = summary.min + width * i;
      const high = i === last ? summary.max : summary.min + width * (i + 1);
      const count = numbers.filter(
        (value) => value >= low && (i === last ? value <= high : value < high),
      ).length;
      bins.push({
        label: `${formatNumber(low)}〜${formatNumber(high)}`,
        count,
      });
    }
  } else {
    bins.push({ label: formatNumber(summary.min), count: numbers.length });
  }
  return { summary, bins };
}

export type TextResult = {
  answered: number;
  averageLength: number;
  maxLength: number;
  keywords: Array<{ word: string; count: number }>;
};

/** フリーテキストの簡易分析: 文字数分布 + 頻出キーワード上位。 */
export function textAnalysis(rows: string[][], index: number): TextResult {
  const texts: string[] = [];
  for (const row of rows) {
    const cell = (row[index] ?? "").trim();
    if (cell !== "") texts.push(cell);
  }
  const lengths = texts.map((text) => text.length);
  const counts = new Map<string, number>();
  for (const text of texts) {
    // CJK 連続区間の 2〜4 文字 gram と、欧文の 3 文字以上の単語を数える。
    const segments = text.match(/[A-Za-z][A-Za-z0-9'-]*|[\u4e00-\u9fffぁ-んァ-ヶー]+/g) ?? [];
    for (const segment of segments) {
      if (/^[A-Za-z]/.test(segment)) {
        if (segment.length >= 3) counts.set(segment.toLowerCase(), (counts.get(segment.toLowerCase()) ?? 0) + 1);
        continue;
      }
      for (let size = 2; size <= 4; size++) {
        for (let i = 0; i + size <= segment.length; i++) {
          const gram = segment.slice(i, i + size);
          counts.set(gram, (counts.get(gram) ?? 0) + 1);
        }
      }
    }
  }
  // 頻出 gram の中から、他の採用語に含まれないものだけキーワードとして採用する。
  const ranked = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60);
  const keywords: Array<{ word: string; count: number }> = [];
  for (const [word, count] of ranked) {
    if (keywords.some((item) => item.word.includes(word))) continue;
    keywords.push({ word, count });
    if (keywords.length >= 8) break;
  }
  return {
    answered: texts.length,
    averageLength: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0,
    maxLength: lengths.length ? Math.max(...lengths) : 0,
    keywords,
  };
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "-";
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

// ---------------------------------------------------------------------------
// 日付系列
// ---------------------------------------------------------------------------

export type TimePoint = { label: string; count: number };

/** 日付列を月次 (または日次) 件数に集計する。粒度は行数から決める。 */
export function timeSeries(rows: string[][], index: number): { points: TimePoint[]; granularity: "day" | "month" } {
  const times: number[] = [];
  for (const row of rows) {
    const time = toDate(row[index] ?? "");
    if (time !== null) times.push(time);
  }
  if (times.length === 0) return { points: [], granularity: "day" };
  times.sort((a, b) => a - b);
  const spanDays = (times[times.length - 1]! - times[0]!) / 86_400_000;
  const granularity: "day" | "month" = spanDays > 93 ? "month" : "day";
  const counts = new Map<string, number>();
  for (const time of times) {
    const date = new Date(time);
    const label =
      granularity === "month"
        ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
        : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return {
    points: [...counts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    granularity,
  };
}

/** 期間の最初と最後 (YYYY-MM-DD)。回答期間の表示に使う。 */
export function periodRange(rows: string[][], index: number): { from: string; to: string } | null {
  const times: number[] = [];
  for (const row of rows) {
    const time = toDate(row[index] ?? "");
    if (time !== null) times.push(time);
  }
  if (times.length === 0) return null;
  times.sort((a, b) => a - b);
  return {
    from: new Date(times[0]!).toISOString().slice(0, 10),
    to: new Date(times[times.length - 1]!).toISOString().slice(0, 10),
  };
}
