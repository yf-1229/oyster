/** アンケートCSVの列ラベリング（役割・品質・意味の推定）。純粋関数のみ。 */

import { parseNumeric } from "./csv";

export type ColumnRole =
  | "id"
  | "date"
  | "category"
  | "amount"
  | "quantity"
  | "scale"
  | "multi"
  | "freetext";

export const COLUMN_ROLES: ColumnRole[] = [
  "id",
  "date",
  "category",
  "amount",
  "quantity",
  "scale",
  "multi",
  "freetext",
];

export const ROLE_LABELS: Record<ColumnRole, string> = {
  id: "ID",
  date: "日付",
  category: "カテゴリ",
  amount: "数値(金額)",
  quantity: "数値(数量)",
  scale: "尺度",
  multi: "複数選択",
  freetext: "フリーテキスト",
};

export type QualityFlag = "missing" | "duplicate" | "formatMismatch";

export const QUALITY_FLAGS: QualityFlag[] = ["missing", "duplicate", "formatMismatch"];

export const QUALITY_LABELS: Record<QualityFlag, string> = {
  missing: "欠損あり",
  duplicate: "重複あり",
  formatMismatch: "型ゆれ",
};

export type ColumnLabel = {
  name: string;
  role: ColumnRole;
  quality: QualityFlag[];
};

const SAMPLE_ROWS = 200;

const DATE_PATTERNS = [
  /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(\s|T|$)/,
  /^\d{4}年\d{1,2}月\d{1,2}日/,
  /^\d{1,2}[-/.]\d{1,2}[-/.]\d{1,4}\s/,
];

const MULTI_SEPARATORS = [";", "、", "|", "\t"];

export function toDate(cell: string): number | null {
  const trimmed = cell.trim();
  if (!trimmed) return null;
  for (const pattern of DATE_PATTERNS) {
    if (!pattern.test(trimmed)) continue;
    const normalized = trimmed.replace(/年|月/g, "-").replace(/日/g, "");
    const match = normalized.match(/^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/);
    if (!match) continue;
    let year = Number(match[1]);
    let month = Number(match[2]);
    let day = Number(match[3]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const at = Date.UTC(year, month - 1, day);
    // 2 月 30 日のような存在しない日付は、Date.UTC が 3 月 2 日に繰り上げてしまう。
    // 集計の月がずれるので、書かれたとおりの日付にならなければ日付とみなさない。
    const check = new Date(at);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      continue;
    }
    return at;
  }
  return null;
}

/**
 * セルの数値解釈。集計 (`aggregate`) と同じ規則を使う。
 * 全角数字・桁区切り・通貨記号 (`¥` / `￥` / `$` / `円`)・パーセント・`(1,000)` の負数を許す。
 */
export function toNumber(value: string): number | null {
  return parseNumeric(value);
}

function sample(rows: string[][], index: number): string[] {
  const values: string[] = [];
  const limit = Math.min(rows.length, SAMPLE_ROWS);
  for (let i = 0; i < limit; i++) values.push(rows[i]![index] ?? "");
  return values;
}

const ID_NAME = /^(.*[^a-zA-Z0-9]|)(id|no|number|code|key|uuid|番号|連番|コード)$/i;
const DATE_NAME = /(date|time|day|created|updated|日付|日時|時刻|回答日|登録日|更新日)/i;
const AMOUNT_NAME = /(price|amount|cost|fee|sales|revenue|金額|価格|単価|円|税|売上|料金|支払)/i;
const QUANTITY_NAME = /(count|qty|quantity|num(ber)?_?of|枚数|人数|回数|個数|件数|数量|回)/i;
const SCALE_NAME = /(満足|評価|スコア|score|rating|段階|尺度|level)/i;
const FREE_TEXT_NAME = /(自由|記述|意見|feedback|comment|メモ|備考|詳細)/i;

/** 列名と値のサンプリングから役割を推定する。誤判定はプレビュー画面でユーザーが修正する前提。 */
export function inferRole(
  name: string,
  values: string[],
  rowsCount: number,
): ColumnRole {
  const filled = values.filter((value) => value.trim() !== "");
  if (filled.length === 0) return "freetext";
  const nonEmpty = filled.length;

  const idLike = ID_NAME.test(name.trim()) && filled.length === new Set(filled).size;  if (idLike && (rowsCount < 20 || nonEmpty >= rowsCount * 0.9)) return "id";

  if (DATE_NAME.test(name) && filled.filter((v) => toDate(v) !== null).length >= nonEmpty * 0.6) {
    return "date";
  }
  if (filled.filter((v) => toDate(v) !== null).length >= nonEmpty * 0.8) return "date";

  const multiHits = filled.filter(
    (value) => MULTI_SEPARATORS.some((sep) => value.includes(sep)) && value.split(/[;、|]/).length > 1,
  ).length;
  if (multiHits >= nonEmpty * 0.2) return "multi";

  const numbers = filled.map((v) => toNumber(v)).filter((v): v is number => v !== null);
  const numericRatio = nonEmpty > 0 ? numbers.length / nonEmpty : 0;
  const distinct = new Set(filled).size;

  if (numericRatio >= 0.8 && distinct <= 10 && Math.max(...numbers) <= 10 && Math.min(...numbers) >= 0) {
    return "scale";
  }
  if (numericRatio >= 0.8 && AMOUNT_NAME.test(name)) return "amount";
  if (numericRatio >= 0.8 && (QUANTITY_NAME.test(name) || distinct <= 12)) return "quantity";
  if (numericRatio >= 0.8) return "quantity";

  const avgLength = filled.reduce((acc, v) => acc + v.length, 0) / nonEmpty;
  if (FREE_TEXT_NAME.test(name) || avgLength > 25) return "freetext";
  if (SCALE_NAME.test(name) && distinct <= 10) return "scale";
  if (distinct <= Math.max(30, nonEmpty * 0.3)) return "category";

  return "freetext";
}

/** 列ラベル（役割 + 品質フラグ）を全列について推定する。 */
export function inferColumnLabels(columns: string[], rows: string[][]): ColumnLabel[] {
  return columns.map((name, index) => {
    const values = sample(rows, index);
    const role = inferRole(name, values, rows.length);
    const filled = values.filter((value) => value.trim() !== "");
    const quality: QualityFlag[] = [];

    if (values.length > filled.length) quality.push("missing");

    const counts = new Map<string, number>();
    for (const value of filled) counts.set(value, (counts.get(value) ?? 0) + 1);
    if (filled.length > 2 && counts.size < filled.length * 0.5 && role !== "category" && role !== "scale" && role !== "multi") {
      quality.push("duplicate");
    }
    if (role === "date") {
      const dated = filled.filter((v) => toDate(v) !== null).length;
      if (dated > 0 && dated < filled.length) quality.push("formatMismatch");
    } else {
      const numbered = filled.filter((v) => toNumber(v) !== null).length;
      // 過半数が数値なのに一部非数値が混ざる列は型ゆれ (金額列に「非数字」等)。
      if (numbered >= filled.length * 0.5 && numbered < filled.length) quality.push("formatMismatch");
    }

    return { name, role, quality };
  });
}

/**
 * 保存されてきた列ラベルを検証し、正規化して返す。壊れていれば null。
 *
 * - name はアンケートの実在する列名でなければならない (列の削除後に古いラベルを保存しない)
 * - name は重複できない (同じ列に 2 つの役割が付かない)
 * - role は既知の役割のみ、quality は既知のフラグのみ (重複は畳む)
 * - ラベル数は列数を超えられない
 */
export function validateColumnLabels(value: unknown, columns: string[]): ColumnLabel[] | null {
  if (!Array.isArray(value) || value.length > columns.length) return null;
  const known = new Set(columns);
  const seen = new Set<string>();
  const labels: ColumnLabel[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const label = item as Record<string, unknown>;
    if (typeof label.name !== "string") return null;
    const name = label.name.trim();
    if (!name || !known.has(name) || seen.has(name)) return null;
    if (!COLUMN_ROLES.includes(label.role as ColumnRole)) return null;
    const quality = label.quality ?? [];
    if (!Array.isArray(quality) || quality.length > QUALITY_FLAGS.length) return null;
    const flags: QualityFlag[] = [];
    for (const flag of quality) {
      if (!QUALITY_FLAGS.includes(flag as QualityFlag)) return null;
      if (!flags.includes(flag as QualityFlag)) flags.push(flag as QualityFlag);
    }
    seen.add(name);
    labels.push({ name, role: label.role as ColumnRole, quality: flags });
  }
  return labels;
}

/**
 * 保存済みラベルの列名を、現在の列 (同じ順序・同じ数) に付け替える。
 *
 * 古い取り込みで列名の付き方が変わっていても (重複名の採番が変わった等)、位置が同じなら
 * 役割と品質を保ったまま保存できる。数が違う・配列でない場合はそのまま返し、
 * `validateColumnLabels` の検証 (和集合) に任せる。
 */
export function alignColumnLabels(value: unknown, columns: string[]): unknown {
  if (!Array.isArray(value) || value.length !== columns.length) return value;
  const names = value.map((item) =>
    item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string"
      ? (item as { name: string }).name.trim()
      : null,
  );
  // 名前が現在の列と同じ集合なら、順序が違ってもそのまま (並べ替えると役割が別の列に移る)。
  if (names.every((name) => name !== null)) {
    const current = [...(names as string[])].sort();
    const target = [...columns].sort();
    if (current.length === target.length && current.every((name, i) => name === target[i])) {
      return value;
    }
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object") return item;
    return { ...(item as Record<string, unknown>), name: columns[index] };
  });
}

/**
 * 保存済みラベルと、いまの列 (CSV の読み直し結果) を突き合わせる。
 * 名前が一致する列はそのまま、名前がずれた列は位置で引き継ぎ、足りない列は推定で埋める。
 */
export function mergeColumnLabels(
  columns: string[],
  rows: string[][],
  stored: ColumnLabel[],
): ColumnLabel[] {
  const inferred = inferColumnLabels(columns, rows);
  if (stored.length === 0) return inferred;
  const byName = new Map(stored.map((label) => [label.name, label]));
  return columns.map((name, index) => {
    const exact = byName.get(name);
    if (exact) return { ...exact, name };
    const positional = stored[index];
    if (positional) return { ...positional, name };
    return inferred[index] ?? { name, role: "freetext", quality: [] };
  });
}
