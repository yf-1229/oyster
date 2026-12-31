import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { newDatabase, TestD1 } from "./d1";
import { requireApiToken } from "../src/worker/middleware";
import { generateApiToken, hashApiToken } from "../src/worker/tokens";

/**
 * 外部 LLM 操作 API (requireApiToken) の認証回帰テスト。
 * - クエリの ?token= は一切受け付けない (URL はログ・履歴・Referer に残るため)
 * - Authorization: Bearer ヘッダーのみ受理する
 * - ヘッダーが無い・不正なトークンは 401
 */
const NOW = 1_700_000_000;

async function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES ('u1', '本人', 'u1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});
  `);
  const secret = generateApiToken();
  db.prepare(
    `INSERT INTO "user_api_tokens" ("id", "user_id", "name", "token_hash", "created_at")
     VALUES ('tok1', 'u1', 'テスト用', ?, ?)`,
  ).run(await hashApiToken(secret), NOW);

  const app = new Hono();
  app.use("*", requireApiToken);
  app.get("/ping", (c) => c.json({ ok: true, userId: c.get("user").id }));

  const env = { DB: new TestD1(db) as unknown as D1Database };
  const call = (path: string, headers: Record<string, string> = {}) =>
    app.request(path, { method: "GET", headers }, env);
  return { call, secret };
}

describe("requireApiToken: クエリトークン拒否 / ヘッダ受理", () => {
  test("?token= に有効なトークンがあってもヘッダー無しでは 401", async () => {
    const { call, secret } = await setup();
    const response = await call(`/ping?token=${encodeURIComponent(secret)}`);
    expect(response.status).toBe(401);
  });

  test("Authorization: Bearer ヘッダーの有効なトークンは受理される", async () => {
    const { call, secret } = await setup();
    const response = await call("/ping", { authorization: `Bearer ${secret}` });
    expect(response.status).toBe(200);
    expect((await response.json()) as { ok: boolean; userId: string }).toMatchObject({
      ok: true,
      userId: "u1",
    });
  });

  test("クエリにトークンが付いていてもヘッダーが正しければ 200 (クエリは無視される)", async () => {
    const { call, secret } = await setup();
    const response = await call(`/ping?token=${encodeURIComponent(secret)}`, {
      authorization: `Bearer ${secret}`,
    });
    expect(response.status).toBe(200);
  });

  test("ヘッダーのトークンが無効なら 401、認証無しも 401", async () => {
    const { call, secret } = await setup();
    const wrong = `oclabo_${"A".repeat(43)}`;
    expect(wrong).not.toBe(secret);
    expect((await call("/ping", { authorization: `Bearer ${wrong}` })).status).toBe(401);
    expect((await call("/ping")).status).toBe(401);
    expect((await call("/ping", { authorization: "Bearer not-a-token" })).status).toBe(401);
  });
});
