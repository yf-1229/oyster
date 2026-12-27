import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

type Row = Record<string, unknown>;

/**
 * drizzle-orm/d1 の raw() は「値の位置配列」を期待するが、node:sqlite の all() は
 * 重複カラム名 (join で両テーブルの id など) を潰してしまうため Object.values が
 * 位置ずれを起こす。raw() 専用に最外層の select 句へ一意エイリアスを振り、
 * 全カラムが独立したキーを持つ結果から位置配列を復元する。
 */
function aliasOuterSelect(sql: string): string {
  const trimmed = sql.trimStart();
  const selectMatch = /^select\s+(?:distinct\s+)?/i.exec(trimmed);
  if (!selectMatch) return sql;
  let depth = 0;
  let quote: string | null = null;
  let fromIndex = -1;
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (depth === 0 && /\s/.test(char) && /^from\b/i.test(trimmed.slice(index + 1))) {
      fromIndex = index;
      break;
    }
  }
  if (fromIndex < 0) return sql;
  const list = trimmed.slice(selectMatch[0].length, fromIndex);
  const parts: string[] = [];
  let current = "";
  depth = 0;
  quote = null;
  for (const char of list) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  const aliased = parts.map((part, index) => `${part.trim()} as "oc_raw_${index}"`).join(", ");
  return `${trimmed.slice(0, selectMatch[0].length)}${aliased}${trimmed.slice(fromIndex)}`;
}

/** drizzle-orm/d1 が使う prepare/bind/all/raw だけを node:sqlite で満たす。 */
class TestStatement {
  private params: unknown[] = [];

  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}

  bind(...params: unknown[]) {
    this.params = params;
    return this;
  }

  async all() {
    const results = this.db.prepare(this.sql).all(...(this.params as never[])) as Row[];
    return { success: true, results };
  }

  async raw() {
    const aliased = aliasOuterSelect(this.sql);
    const results = this.db.prepare(aliased).all(...(this.params as never[])) as Row[];
    return results.map((row) => Object.values(row));
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...(this.params as never[]));
    return {
      success: true,
      meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) },
    };
  }
}

export class TestD1 {
  constructor(private db: DatabaseSync) {}
  prepare(sql: string) {
    return new TestStatement(this.db, sql);
  }
  async batch(statements: TestStatement[]) {
    return Promise.all(statements.map((statement) => statement.all()));
  }
}

const MIGRATIONS = join(process.cwd(), "migrations");

/** upTo を指定すると、そのファイルまで適用する (migration の差分テスト用)。 */
export function newDatabase(upTo = "9999") {
  const db = new DatabaseSync(":memory:");
  const files = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (file > upTo) break;
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  return db;
}
