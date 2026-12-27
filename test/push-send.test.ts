import { createECDH } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";
import { getDb } from "../src/worker/db/client";
import { pushToUser, sendWebPush } from "../src/worker/push";
import { b64urlEncode, type VapidKeys } from "../src/worker/webpush";
import type { Bindings } from "../src/worker/types";

/** テスト用の VAPID 鍵ペア (ES256) と購読側の ECDH 鍵を発行する。 */
async function testKeys() {
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = (await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey;
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", vapid.publicKey));
  const keys: VapidKeys = {
    publicKey: b64urlEncode(rawPublic),
    privateKey: jwk.d!,
    subject: "mailto:test@example.com",
  };
  const clientDh = createECDH("prime256v1");
  clientDh.generateKeys();
  const p256dh = b64urlEncode(new Uint8Array(clientDh.getPublicKey()));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { keys, p256dh, auth };
}

const ENDPOINT = "https://push.example.com/send/abc";

async function setup() {
  const { keys, p256dh, auth } = await testKeys();
  const raw = newDatabase();
  raw.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES ('u1', 'One', 'one@example.com', 1, 'guest', 'active', 1700000000, 1700000000);
  `);
  raw
    .prepare(
      'INSERT INTO "push_subscriptions" ("id", "user_id", "endpoint", "p256dh", "auth", "created_at") VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run("s1", "u1", ENDPOINT, p256dh, auth, 1700000000);
  const db = getDb(new TestD1(raw) as unknown as D1Database);
  const env = {
    DB: new TestD1(raw) as unknown as D1Database,
    BETTER_AUTH_URL: "http://localhost:5173",
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: keys.subject,
  } as unknown as Bindings;
  const countSubs = () =>
    (raw.prepare('SELECT COUNT(*) AS "n" FROM "push_subscriptions"').get() as { n: number }).n;
  return { keys, p256dh, auth, db, env, countSubs };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendWebPush の fetch 呼び出し", () => {
  test("リダイレクトを追従しない設定で POST する", async () => {
    const { keys, p256dh, auth } = await testKeys();
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendWebPush(keys, ENDPOINT, p256dh, auth, { type: "task_due", title: "t", url: "/home" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe(ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
  });
});

describe("pushToUser の応答処理", () => {
  const message = { type: "task_due", title: "期限が今日です", url: "/home" };

  test("3xx 応答は失敗として扱い購読を削除する", async () => {
    const { db, env, countSubs } = await setup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302 })));
    await pushToUser(db, env, "u1", message);
    expect(countSubs()).toBe(0);
  });

  test("404/410 応答の購読は削除する", async () => {
    for (const status of [404, 410]) {
      const { db, env, countSubs } = await setup();
      vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status })));
      await pushToUser(db, env, "u1", message);
      expect(countSubs(), `status=${status}`).toBe(0);
    }
  });

  test("2xx 応答では購読を残す", async () => {
    const { db, env, countSubs } = await setup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 201 })));
    await pushToUser(db, env, "u1", message);
    expect(countSubs()).toBe(1);
  });
});
