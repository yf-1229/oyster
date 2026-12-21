import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

type Row = Record<string, unknown>;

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
    return (await this.all()).results.map((row) => Object.values(row));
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
