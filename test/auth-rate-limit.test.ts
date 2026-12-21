import { describe, expect, test } from "vitest";
import { consumeAuthRateLimit } from "../src/worker/auth-rate-limit";
import { getDb } from "../src/worker/db/client";
import { newDatabase, TestD1 } from "./d1";

function database() {
  return getDb(new TestD1(newDatabase()) as unknown as D1Database);
}

describe("D1 auth rate limit", () => {
  test("上限まで許可し、超過分は窓を延ばさずに拒否する", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    for (let index = 0; index < 5; index += 1) {
      expect((await consumeAuthRateLimit(db, "send:a@example.com", 300, 5, now)).allowed).toBe(true);
    }
    const sixth = await consumeAuthRateLimit(db, "send:a@example.com", 300, 5, now + 1000);
    expect(sixth).toMatchObject({ allowed: false, count: 6, retryAfter: 299 });
    const seventh = await consumeAuthRateLimit(db, "send:a@example.com", 300, 5, now + 2000);
    expect(seventh).toMatchObject({ allowed: false, count: 6, retryAfter: 298 });

    // 別の宛先は独立し、窓の経過後は同じ宛先も 1 から再開する。
    expect((await consumeAuthRateLimit(db, "send:b@example.com", 300, 5, now)).allowed).toBe(true);
    const reset = await consumeAuthRateLimit(db, "send:a@example.com", 300, 5, now + 301_000);
    expect(reset).toMatchObject({ allowed: true, count: 1 });
  });

  test("同時実行しても許可数が上限を超えない", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    const results = await Promise.all(
      Array.from({ length: 20 }, () => consumeAuthRateLimit(db, "verify:a@example.com", 300, 5, now)),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(5);
    expect(results.filter((result) => !result.allowed)).toHaveLength(15);
  });
});
