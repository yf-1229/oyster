import { describe, expect, test } from "vitest";
import { cleanupAuthRows } from "../src/worker/auth-cleanup";
import { getDb } from "../src/worker/db/client";
import { newDatabase, TestD1 } from "./d1";

describe("auth row cleanup", () => {
  test("期限切れだけを削除し、有効な行を残す", async () => {
    const now = 1_700_000_000_000;
    const seconds = Math.floor(now / 1000);
    const raw = newDatabase();
    raw.exec(`
      INSERT INTO "user" ("id", "name", "email", "role", "status", "created_at", "updated_at")
      VALUES ('u1', 'User', 'u@example.com', 'guest', 'active', ${seconds}, ${seconds});
      INSERT INTO "session" ("id", "expires_at", "token", "user_id", "created_at", "updated_at") VALUES
        ('expired-session', ${seconds - 10}, 'expired-token', 'u1', ${seconds - 20}, ${seconds - 20}),
        ('valid-session', ${seconds + 3600}, 'valid-token', 'u1', ${seconds}, ${seconds});
      INSERT INTO "verification" ("id", "identifier", "value", "expires_at", "created_at", "updated_at") VALUES
        ('expired-otp', 'sign-in-otp-old', 'x', ${seconds - 10}, ${seconds - 20}, ${seconds - 20}),
        ('valid-otp', 'sign-in-otp-valid', 'x', ${seconds + 300}, ${seconds}, ${seconds});
      INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest") VALUES
        ('old-limit', 'old', 1, ${now - 25 * 60 * 60 * 1000}),
        ('valid-limit', 'valid', 1, ${now});
    `);

    await cleanupAuthRows(getDb(new TestD1(raw) as unknown as D1Database), now);

    expect(raw.prepare("SELECT COUNT(*) AS n FROM session WHERE id = 'expired-session'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM session WHERE id = 'valid-session'").get()).toEqual({ n: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM verification WHERE id = 'expired-otp'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM verification WHERE id = 'valid-otp'").get()).toEqual({ n: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM rateLimit WHERE id = 'old-limit'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM rateLimit WHERE id = 'valid-limit'").get()).toEqual({ n: 1 });
  });
});
