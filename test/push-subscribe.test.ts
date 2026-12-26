import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * Web Push 購読登録の結合テスト。セッション解決は `x-test-user` で差し替える。
 * エンドポイントの SSRF 検証 (https のみ・内部アドレス拒否) が登録時に効くことを確認する。
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string };
  const resolve = (c: {
    req: { header: (name: string) => string | undefined };
    env: { TEST_USER?: (id: string) => TestUser | null };
    set: (key: string, value: unknown) => void;
  }) => c.env.TEST_USER?.(c.req.header("x-test-user") ?? "") ?? null;

  return {
    requireUser: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      c.set("user", user);
      c.set("orgIds", null);
      await next();
    },
  };
});

import { pushRoutes } from "../src/worker/routes/push";

const KEYS = { p256dh: "bp256dh", auth: "authsecret" };

function setup() {
  const raw = newDatabase();
  raw.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES ('u1', 'One', 'one@example.com', 1, 'guest', 'active', 1700000000, 1700000000);
  `);
  const app = new Hono();
  app.route("/push", pushRoutes);
  const env = {
    DB: new TestD1(raw) as unknown as D1Database,
    BETTER_AUTH_URL: "http://localhost:5173",
    VAPID_PUBLIC_KEY: "BPubKey",
    VAPID_PRIVATE_KEY: "privkey",
    TEST_USER: (id: string) => (id === "u1" ? { id: "u1", role: "guest" } : null),
  };
  const subscribe = (endpoint: string) =>
    app.request(
      "/push/subscribe",
      {
        method: "POST",
        headers: { "x-test-user": "u1", "content-type": "application/json" },
        body: JSON.stringify({ endpoint, keys: KEYS }),
      },
      env,
    );
  return { raw, subscribe };
}

describe("push subscribe のエンドポイント検証 (SSRF 対策)", () => {
  test("http や内部・プライベートアドレスのエンドポイントは 400 で拒否される", async () => {
    const { subscribe } = setup();
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc", // 平文 http
      "http://127.0.0.1:8080/push", // ループバック
      "http://localhost/push",
      "https://192.168.1.10/push", // プライベート IPv4
      "https://10.0.0.5/internal", // プライベート IPv4
      "https://169.254.169.254/latest/meta-data", // クラウドメタデータ
      "https://[::1]/push", // IPv6 ループバック
      "https://[::ffff:127.0.0.1]/push", // IPv4 埋め込み IPv6
      "https://printer.local/push", // mDNS
    ]) {
      const res = await subscribe(endpoint);
      expect(res.status, endpoint).toBe(400);
      expect(((await res.json()) as { error: string }).error, endpoint).toBe("invalid_endpoint");
    }
  });

  test("拒否されたエンドポイントは購読テーブルに残らない", async () => {
    const { raw, subscribe } = setup();
    await subscribe("http://169.254.169.254/latest/meta-data");
    const rows = raw.prepare('SELECT COUNT(*) AS "n" FROM "push_subscriptions"').get() as { n: number };
    expect(rows.n).toBe(0);
  });

  test("正規の https エンドポイントは登録できる", async () => {
    const { raw, subscribe } = setup();
    const res = await subscribe("https://fcm.googleapis.com/fcm/send/abc123");
    expect(res.status).toBe(201);
    const row = raw
      .prepare('SELECT "user_id", "endpoint" FROM "push_subscriptions" WHERE "endpoint" = ?')
      .get("https://fcm.googleapis.com/fcm/send/abc123") as { user_id: string; endpoint: string };
    expect(row).toEqual({ user_id: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/abc123" });
  });
});
