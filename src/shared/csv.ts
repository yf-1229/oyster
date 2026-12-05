/** アンケートCSVのパースとクエリビルダー集計。Worker (取り込み時の検証) とクライアント (分析) の両方から参照する純粋関数のみ。 */

export const MAX_CSV_COLUMNS = 200;

/** 先頭の UTF-8 BOM (U+FEFF) を取り除く。Excel が付ける BOM で列名がずれないようにする。 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Excel の区切り文字ヒント (`sep=,`)。1 行目にだけ現れる。 */
const SEPARATOR_HINT = /^sep=([,\t;])(?:\r\n|\r|\n)/i;

function applySeparatorHint(text: string, fallback: string): { text: string; separator: string } {
  const match = SEPARATOR_HINT.exec(text);
  if (!match) return { text, separator: fallback };
  return { text: text.slice(match[0].length), separator: match[1]! };
}

type CsvTable = { rows: string[][]; unterminatedQuote: boolean };

/**
 * RFC 4180 風のパーサー本体。ダブルクォート (エスケープ含む) と CRLF/LF、任意の区切り文字に対応する。
 *
 * - クォートはフィールドの先頭にだけ現れるものとして扱う。`3"` のような途中のクォートは
 *   文字としてそのまま残す (壊れた CSV で行全体が飲み込まれないようにするため)。
 * - 閉じられないクォートがあった場合は `unterminatedQuote` を立てる。呼び出し側が
 *   不正なファイルとして弾けるようにするため。
 */
function parseCsvTable(input: string, separator: string): CsvTable {
  const text = stripBom(input);
  const rows: string[][] = [];
  let rowCells: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const endRow = () => {
    // 完全な空行 (単一の空フィールド) は行として採らない。
    if (rowCells.length > 1 || rowCells[0] !== "") rows.push(rowCells);
    rowCells = [];
  };

  while (i < text.length) {
    const char = text[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += char;
      i++;
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (char === separator) {
      rowCells.push(field);
      field = "";
      i++;
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      rowCells.push(field);
      field = "";
      endRow();
      i++;
      continue;
    }
    field += char;
    i++;
  }
  rowCells.push(field);
  endRow();
  return { rows, unterminatedQuote: inQuotes };
}

/** RFC 4180 風のパーサー。ダブルクォート (エスケープ含む) と CRLF/LF、任意の区切り文字に対応する。 */
export function parseCsv(text: string, separator = ","): string[][] {
  return parseCsvTable(text, separator).rows;
}

export type ParsedSurvey = {
  columns: string[];
  rows: string[][];
};

function decodeWith(encoding: string, bytes: ArrayBuffer, fatal: boolean): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * 1 レコード目のクォート外にある区切り文字を数えて、カンマ / タブ / セミコロンを決める。
 * データ本体に含まれる区切り文字 (クォート内) では判定が揺れない。
 */
export function detectSeparator(text: string): string {
  const counts: Record<string, number> = { ",": 0, "\t": 0, ";": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (char === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (char === "\n" || char === "\r")) break;
    if (!inQuotes && char in counts) counts[char] = (counts[char] ?? 0) + 1;
  }
  const tabs = counts["\t"]!;
  const commas = counts[","]!;
  const semicolons = counts[";"]!;
  if (tabs > commas && tabs > semicolons) return "\t";
  if (semicolons > commas && semicolons > tabs) return ";";
  return ",";
}

/**
 * バイト列を UTF-8 (不可なら Shift-JIS) でデコードし、区切り文字を判定する。
 * Excel の UTF-16 (BOM 付き) と `sep=,` のヒントにも対応する。
 * 返す text は BOM と区切り文字ヒント行を取り除いたもの。
 */
export function decodeSurveyBytes(bytes: ArrayBuffer): { text: string; separator: string } {
  const view = new Uint8Array(bytes);
  let text: string | null = null;
  if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    text = decodeWith("utf-16le", bytes, false);
  } else if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    text = decodeWith("utf-16be", bytes, false);
  }
  if (text === null) {
    text =
      decodeWith("utf-8", bytes, true) ??
      decodeWith("shift_jis", bytes, true) ??
      decodeWith("utf-8", bytes, false) ??
      "";
  }
  const clean = stripBom(text);
  const hinted = applySeparatorHint(clean, "");
  const separator = hinted.separator || detectSeparator(hinted.text);
  return { text: hinted.separator ? hinted.text : clean, separator };
}

/** 列名を一意にする。重複した列名には `(2)`, `(3)` を付ける。 */
function uniqueColumnName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base} (${suffix})`)) suffix += 1;
  const name = `${base} (${suffix})`;
  used.add(name);
  return name;
}

export type ParseSurveyOptions = {
  /**
   * 閉じられないクォートを不正として扱う (取り込み時)。
   * 既存の保存データを表示するときは false のままにして、読めなくなるのを避ける。
   */
  rejectUnterminatedQuote?: boolean;
};

/**
 * 1行目をヘッダーとして解釈する。空ヘッダーは "列N" に置き換え、重複する列名には接尾辞を付ける。
 * separator を省略した場合は 1 レコード目から自動判定する (タブ区切りの取り込み後も同じ列数で読める)。
 */
export function parseSurveyCsv(
  text: string,
  separator?: string,
  options: ParseSurveyOptions = {},
): ParsedSurvey | null {
  const clean = stripBom(text);
  const hinted = applySeparatorHint(clean, separator ?? detectSeparator(clean));
  const table = parseCsvTable(hinted.text, hinted.separator);
  if (table.unterminatedQuote && options.rejectUnterminatedQuote) return null;
  if (table.rows.length < 2) return null;
  const header = table.rows[0]!;
  if (header.length === 0 || header.length > MAX_CSV_COLUMNS) return null;

  const used = new Set<string>();
  const columns = header.map((raw, index) => {
    const name = raw!.trim();
    return uniqueColumnName(name || `列${index + 1}`, used);
  });

  const width = header.length;
  const rows = table.rows.slice(1).filter((row) => row.some((cell) => cell.trim() !== ""));
  return { columns, rows: rows.map((row) => normalizeRow(row, width)) };
}

function normalizeRow(row: string[], width: number) {
  if (row.length === width) return row;
  if (row.length > width) return row.slice(0, width);
  return [...row, ...Array.from({ length: width - row.length }, () => "")];
}

export const FILTER_OPERATORS = [
  "eq",
  "neq",
  "contains",
  "notContains",
  "gt",
  "gte",
  "lt",
  "lte",
  "empty",
  "notEmpty",
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const FILTER_OPERATOR_LABELS: Record<FilterOperator, string> = {
  eq: "等しい",
  neq: "等しくない",
  contains: "含む",
  notContains: "含まない",
  gt: "より大きい",
  gte: "以上",
  lt: "より小さい",
  lte: "以下",
  empty: "空",
  notEmpty: "空でない",
};

export type FilterCondition = {
  column: string;
  operator: FilterOperator;
  value: string;
};

export type AggregateKind = "count" | "sum" | "avg" | "min" | "max" | "distinct";

export const AGGREGATE_LABELS: Record<AggregateKind, string> = {
  count: "件数",
  sum: "合計",
  avg: "平均",
  min: "最小",
  max: "最大",
  distinct: "ユニーク数",
};

const FULL_WIDTH_DIGITS = "０１２３４５６７８９";

/**
 * セルの数値解釈。全角数字・桁区切り・通貨記号・パーセント・会計式の負数 `(1,000)` を許す。
 * 数値でなければ null (集計から除外する)。
 */
export function parseNumeric(value: string): number | null {
  // 見えない文字 (ゼロ幅スペース・BOM) と全角の揺れは、数値の前後や途中に混ざる。
  // ここで揃えておかないと「1,234」と「１，２３４」で結果が変わってしまう。
  let text = value
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[０-９]/g, (digit) => String(FULL_WIDTH_DIGITS.indexOf(digit)))
    .replace(/．/g, ".")
    .replace(/，/g, ",")
    .replace(/[－−–]/g, "-")
    .replace(/＋/g, "+")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/\u3000/g, " ")
    .trim();
  if (!text || text === "-") return null;

  let sign = 1;
  // 会計式の負数 (1,000) / (12.5)。桁区切りを落とす前に判定する。
  // 素の (1) は選択肢の見出しのことが多いので数値とみなさない。
  // 通貨記号が括弧の外に付く会計表示 (¥(1,000) / (1,000)円) も負数として読む。
  const outer = text.replace(/^[¥￥$]\s*/, "").replace(/\s*円$/, "");
  const paren = /^\((.*)\)$/.exec(outer);
  if (paren) {
    // 通貨記号・パーセント・空白は括弧の中にあっても落として判定する。
    const inner = paren[1]!.trim().replace(/[¥￥$円%％\s]/g, "");
    if (!/^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+\.\d+$/.test(inner)) return null;
    sign = -1;
    text = paren[1]!.trim();
  }

  text = text.replace(/[¥￥$円%％]/g, "").trim();
  if (!text) return null;
  if (text.includes(",")) {
    // 桁区切りとして筋が通るものだけ数値とみなす。「1,2,3」は複数選択の回答で、
    // そのまま桁を落とすと 123 という嘘の数値になっていた。
    if (!/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return null;
    text = text.replace(/,/g, "");
  }
  // 16 進 (0x10) や 2 進 (0b11) は「数値」ではなく ID や記号のことが多い。
  if (/^[+-]?0[xXbBoO]/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed * sign : null;
}

export function applyFilter(rows: string[][], columns: string[], condition: FilterCondition): string[][] {
  const index = columns.indexOf(condition.column);
  if (index === -1) return rows;
  const target = parseNumeric(condition.value);
  return rows.filter((row) => {
    const cell = row[index] ?? "";
    const cellNumber = parseNumeric(cell);
    switch (condition.operator) {
      case "eq":
        return target !== null && cellNumber !== null ? cellNumber === target : cell.trim() === condition.value.trim();
      case "neq":
        return target !== null && cellNumber !== null
          ? cellNumber !== target
          : cell.trim() !== condition.value.trim();
      case "contains":
        return cell.includes(condition.value);
      case "notContains":
        return !cell.includes(condition.value);
      case "gt":
        return cellNumber !== null && target !== null && cellNumber > target;
      case "gte":
        return cellNumber !== null && target !== null && cellNumber >= target;
      case "lt":
        return cellNumber !== null && target !== null && cellNumber < target;
      case "lte":
        return cellNumber !== null && target !== null && cellNumber <= target;
      case "empty":
        return cell.trim() === "";
      case "notEmpty":
        return cell.trim() !== "";
    }
  });
}

export function applyFilters(
  rows: string[][],
  columns: string[],
  conditions: FilterCondition[],
): string[][] {
  return conditions.reduce((acc, condition) => applyFilter(acc, columns, condition), rows);
}

export type Aggregation = {
  /** グループ化する列 (複数可)。空なら全体を 1 グループとして集計する。 */
  groupBy: string[];
  /** 集計対象の数値列と集計方法。 */
  metrics: Array<{ column: string; kind: AggregateKind }>;
};

export type AggregationResult = {
  header: string[];
  rows: string[][];
};

/**
 * クエリビルダーの定義に従って集計する。結果は件数降順。
 *
 * 存在しない列 (列名の変更・削除後) はグループ化からも集計からも外し、
 * ヘッダーと行の幅が必ず一致するようにする。数値が 1 つも無い列の平均・最小・最大は
 * 空セルにする (0 と偽らない)。合計だけは 0 を返す。
 */
export function aggregate(
  rows: string[][],
  columns: string[],
  aggregation: Aggregation,
): AggregationResult {
  const groupEntries: Array<{ column: string; index: number }> = [];
  const seenGroups = new Set<number>();
  for (const column of aggregation.groupBy) {
    const index = columns.indexOf(column);
    if (index === -1 || seenGroups.has(index)) continue;
    seenGroups.add(index);
    groupEntries.push({ column, index });
  }

  const metricEntries: Array<{ column: string; kind: AggregateKind; index: number }> = [];
  const seenMetrics = new Set<string>();
  for (const metric of aggregation.metrics) {
    const index = columns.indexOf(metric.column);
    if (index === -1 || metric.kind === "count") continue;
    const key = `${index}:${metric.kind}`;
    if (seenMetrics.has(key)) continue;
    seenMetrics.add(key);
    metricEntries.push({ column: metric.column, kind: metric.kind, index });
  }

  const header = [
    ...groupEntries.map((entry) => entry.column),
    AGGREGATE_LABELS.count,
    ...metricEntries.map((metric) => `${metric.column} (${AGGREGATE_LABELS[metric.kind]})`),
  ];

  const groups = new Map<string, { keys: string[]; rows: string[][] }>();
  for (const row of rows) {
    const keys = groupEntries.map((entry) => row[entry.index] ?? "");
    const key = keys.join("\u0000");
    let group = groups.get(key);
    if (!group) {
      group = { keys, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }

  const result: string[][] = [];
  for (const group of groups.values()) {
    const values: string[] = [];
    for (const metric of metricEntries) {
      const numbers = group.rows
        .map((row) => parseNumeric(row[metric.index] ?? ""))
        .filter((value): value is number => value !== null);
      let computed: number | null;
      switch (metric.kind) {
        case "sum":
          computed = numbers.reduce((acc, value) => acc + value, 0);
          break;
        case "avg":
          computed = numbers.length ? numbers.reduce((acc, value) => acc + value, 0) / numbers.length : null;
          break;
        case "min":
          computed = numbers.length ? Math.min(...numbers) : null;
          break;
        case "max":
          computed = numbers.length ? Math.max(...numbers) : null;
          break;
        case "distinct":
          computed = new Set(
            group.rows.map((row) => (row[metric.index] ?? "").trim()).filter((value) => value !== ""),
          ).size;
          break;
        default:
          computed = null;
      }
      values.push(computed === null ? "" : formatNumber(computed));
    }
    result.push([...group.keys, String(group.rows.length), ...values]);
  }

  result.sort((a, b) => Number(b[groupEntries.length]) - Number(a[groupEntries.length]));
  return { header, rows: result };
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export function toCsvText(header: string[], rows: string[][]): string {
  return [header, ...rows]
    .map((row) => row.map((cell) => (/[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(","))
    .join("\r\n");
}
