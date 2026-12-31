import { Hono } from "hono";
import { afterEach, describe, expect, test, vi } from "vitest";
import worker from "../src/worker/index";
import { newDatabase, TestD1 } from "./d1";
import { requireApiToken } from "../src/worker/middleware";
import { generateApiToken, hashApiToken } from "../src/worker/tokens";
import { newInviteCode } from "../src/worker/orgs";
import type { Bindings } from "../src/worker/types";

/**
 * フェーズ3 敵対的テスト (観点3: 認証・OTP・セッション・トークン、観点4: レート制限・コスト増幅)。
 * - OTP の再利用・別宛先への流用・形式不正・期限切れ・試行上限後の正コード拒否
 * - セッション cookie の改竄・期限切れ・失効後の再利用、アカウント状態変化と既存セッション
 * - API トークンの失効・改竄・アカウント状態、一覧への平文/ハッシュ非混入
 * - 招待コード経由の参加は pending の間アクセス不可、コードの形式と試行制限
 * - 認証系/アップロード系/参加のレート制限、OTP 全体上限の fail-closed、
 *   分散ヘッダでも宛先別制限が回避できないこと、AI コスト上限、1 リクエストの書き込み量上限
 *
 * NOTE: テスト名・コメントには脆弱性の詳細・再現手順・生値を書かない。
 * ペイロードはすべて無害なマーカー文字列とする。
 */

type Mail = { to: string; code: string };
type CallOptions = {
  method?: string;
  body?: unknown;
  cookie?: string;
  ip?: string;
  forwardedFor?: string;
  rawBody?: string;
  extraHeaders?: Record<string, string>;
};

const executionCtx = {
  waitUntil(promise: Promise<unknown>) {
    void promise.catch(() => {});
  },
  passThroughOnException() {},
} as unknown as ExecutionContext;

function makeEnv(raw: ReturnType<typeof newDatabase>, overrides: Record<string, unknown> = {}) {
  return {
    DB: new TestD1(raw),
    BETTER_AUTH_URL: "https://oyster.example.com",
    BETTER_AUTH_SECRET: "x".repeat(32),
    OWNER_EMAIL: "owner@example.com",
    RESEND_API_KEY: "test-resend-key",
    EMAIL_FROM: "Oyster <otp@example.com>",
    GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
    UPLOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    ...overrides,
  } as unknown as Bindings;
}

/** Resend へのメール送信を捕捉する。llmUrl があればそちらへの呼び出し回数も数える。 */
function mockFetch(opts: { llmUrl?: string; llmCalls?: { n: number } } = {}) {
  const mails: Mail[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (opts.llmUrl && url.startsWith(opts.llmUrl)) {
        if (opts.llmCalls) opts.llmCalls.n += 1;
        return new Response(JSON.stringify({ labels: ["test-label"] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const payload = JSON.parse(String(init?.body)) as { to?: string; html?: string };
      const code = payload.html?.match(/letter-spacing: 0\.2em;">(\d{6})</)?.[1];
      if (code && payload.to) mails.push({ to: payload.to, code });
      return new Response(JSON.stringify({ id: "test-email" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return mails;
}

function latestCode(mails: Mail[], to: string) {
  const mail = [...mails].reverse().find((candidate) => candidate.to === to);
  if (!mail) throw new Error(`mail_not_found:${to}`);
  return mail.code;
}

async function call(env: Bindings, path: string, options: CallOptions = {}) {
  const method = options.method ?? (options.body === undefined && !options.rawBody ? "GET" : "POST");
  const rawBody =
    options.rawBody ??
    (options.body === undefined
      ? undefined
      : typeof options.body === "string"
        ? options.body
        : JSON.stringify(options.body));
  const headers = new Headers({
    origin: new URL(env.BETTER_AUTH_URL).origin,
    "cf-connecting-ip": options.ip ?? "192.0.2.1",
  });
  if (options.forwardedFor) headers.set("x-forwarded-for", options.forwardedFor);
  for (const [name, value] of Object.entries(options.extraHeaders ?? {})) headers.set(name, value);
  if (rawBody !== undefined) {
    headers.set("content-type", "application/json");
    headers.set("content-length", String(new TextEncoder().encode(rawBody).length));
  }
  if (options.cookie) headers.set("cookie", options.cookie);
  return worker.fetch(
    new Request(new URL(path, env.BETTER_AUTH_URL), { method, headers, body: rawBody }),
    env,
    executionCtx,
  );
}

function sessionCookie(response: Response) {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const cookie = values.find((value) => value.includes("session_token="))?.split(";", 1)[0];
  if (!cookie) throw new Error("session_cookie_not_found");
  return cookie;
}

async function sendOtp(env: Bindings, email: string, mails: Mail[], type = "sign-in") {
  const sent = await call(env, "/api/auth/email-otp/send-verification-otp", { body: { email, type } });
  expect(sent.status).toBe(200);
  return latestCode(mails, email);
}

async function signUp(env: Bindings, email: string, mails: Mail[]) {
  const code = await sendOtp(env, email, mails);
  const response = await call(env, "/api/auth/sign-in/email-otp", { body: { email, otp: code } });
  expect(response.status).toBe(200);
  return sessionCookie(response);
}

function sessionCount(raw: ReturnType<typeof newDatabase>) {
  return Number(
    (raw.prepare("SELECT COUNT(*) AS n FROM session").get() as { n: number }).n,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("観点3: OTP のライフサイクルと悪用耐性", () => {
  test("成功済み OTP の再利用は拒否され新しいセッションを作らない", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const code = await sendOtp(env, "user@example.com", mails);
    const first = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: code },
    });
    expect(first.status).toBe(200);
    expect(sessionCount(raw)).toBe(1);

    const replay = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: code },
    });
    expect([400, 403]).toContain(replay.status);
    expect(sessionCookieSafe(replay)).toBeNull();
    expect(sessionCount(raw)).toBe(1);
  });

  test("ある宛先の OTP は別メールアドレスのログインに流用できない", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const code = await sendOtp(env, "alice@example.com", mails);

    const cross = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "bob@example.com", otp: code },
    });
    expect([400, 403]).toContain(cross.status);
    expect(sessionCount(raw)).toBe(0);
    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM session").get(),
    ).toEqual({ n: 0 });
  });

  test("形式不正の OTP は拒否されセッションを作らない", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    await sendOtp(env, "user@example.com", mails);

    const malformed: unknown[] = ["12345", "1234567", "abcdef", "", 123456, ["123456"], "0".repeat(1000)];
    for (const otp of malformed) {
      const response = await call(env, "/api/auth/sign-in/email-otp", {
        body: { email: "user@example.com", otp },
      });
      expect([400, 403]).toContain(response.status);
      expect(sessionCookieSafe(response)).toBeNull();
    }
    expect(sessionCount(raw)).toBe(0);
  });

  test("OTP は平文でなくハッシュとして保存され、試行回数が記録される", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const code = await sendOtp(env, "user@example.com", mails);

    const row = raw
      .prepare("SELECT value FROM verification WHERE identifier LIKE ?")
      .get("%user@example.com%") as { value: string };
    expect(row.value).toMatch(/^[0-9a-f]{64,}:\d+$/);
    expect(row.value).not.toContain(code);

    await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: "12345" },
    });
    const after = raw
      .prepare("SELECT value FROM verification WHERE identifier LIKE ?")
      .get("%user@example.com%") as { value: string };
    expect(after.value).toMatch(/:[1-9]\d*$/);
  });

  test("期限切れの OTP は拒否される", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const code = await sendOtp(env, "user@example.com", mails);
    raw.prepare("UPDATE verification SET expires_at = ? WHERE identifier LIKE ?").run(
      1_000_000_000,
      "%user@example.com%",
    );

    const response = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: code },
    });
    expect([400, 403]).toContain(response.status);
    expect(sessionCount(raw)).toBe(0);
  });

  test("誤照合が試行上限に達すると正しいコードも拒否される", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const actual = Number(await sendOtp(env, "user@example.com", mails));
    const wrong = String((actual + 1) % 1_000_000).padStart(6, "0");

    for (let index = 0; index < 3; index += 1) {
      const response = await call(env, "/api/auth/sign-in/email-otp", {
        body: { email: "user@example.com", otp: wrong },
      });
      expect(response.status).toBe(400);
    }
    const correct = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: String(actual).padStart(6, "0") },
    });
    expect([400, 403]).toContain(correct.status);
    expect(sessionCount(raw)).toBe(0);
  });
});

function sessionCookieSafe(response: Response): string | null {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values.find((value) => value.includes("session_token="))?.split(";", 1)[0] ?? null;
}

describe("観点3: セッションの改竄・期限・失効・アカウント状態", () => {
  test("改竄したセッション cookie は 401", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);
    const [name, value] = cookie.split("=");
    const tampered = `${name}=${value!.slice(0, -2)}XX`;

    const response = await call(env, "/api/me", { cookie: tampered });
    expect(response.status).toBe(401);
  });

  test("期限切れのセッションは 401", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);
    raw.prepare("UPDATE session SET expires_at = ?").run(1_000_000_000);

    expect((await call(env, "/api/me", { cookie })).status).toBe(401);
  });

  test("サインアウトで失効した cookie の再利用は 401", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);
    expect((await call(env, "/api/auth/sign-out", { method: "POST", cookie })).status).toBe(200);

    expect((await call(env, "/api/me", { cookie })).status).toBe(401);
  });

  test("停止・未確認になったアカウントの既存セッションはアプリ API で 403", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);
    expect((await call(env, "/api/groups", { cookie })).status).toBe(200);

    raw.prepare("UPDATE \"user\" SET status = 'suspended' WHERE email = 'user@example.com'").run();
    expect((await call(env, "/api/groups", { cookie })).status).toBe(403);

    raw.prepare(
      "UPDATE \"user\" SET status = 'active', email_verified = 0 WHERE email = 'user@example.com'",
    ).run();
    expect((await call(env, "/api/groups", { cookie })).status).toBe(403);
  });
});

describe("観点3: 招待コード経由の権限昇格とコードの耐性", () => {
  test("招待コード参加は承認までグループ資源にアクセスできず、承認後に読める", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockFetch();
    const manager = await signUp(env, "manager@example.com", mails);

    const created = await call(env, "/api/groups", {
      method: "POST",
      cookie: manager,
      body: { name: "test-招待グループ", description: null },
    });
    expect(created.status).toBe(201);
    const group = (await created.json()) as { group: { id: string } };
    const detail = await call(env, `/api/groups/${group.group.id}`, { cookie: manager });
    const inviteCode = ((await detail.json()) as { group: { inviteCode: string } }).group.inviteCode;

    const guest = await signUp(env, "joiner@example.com", mails);
    const joined = await call(env, "/api/groups/join", {
      method: "POST",
      cookie: guest,
      body: { inviteCode },
    });
    expect(joined.status).toBe(201);
    expect(((await joined.json()) as { status: string }).status).toBe("pending");

    const before = await call(env, `/api/tasks?groupId=${group.group.id}`, { cookie: guest });
    expect(before.status).toBe(403);

    const me = (await (await call(env, "/api/me", { cookie: guest })).json()) as {
      user: { id: string };
    };
    const approved = await call(
      env,
      `/api/groups/${group.group.id}/members/${me.user.id}/approve`,
      { method: "POST", cookie: manager },
    );
    expect([200, 204]).toContain(approved.status);

    const after = await call(env, `/api/tasks?groupId=${group.group.id}`, { cookie: guest });
    expect(after.status).toBe(200);
  });

  test("招待コードの形式は固定長・限定文字種で、生成ごとに一意", () => {
    const codes = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const code = newInviteCode();
      expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
      codes.add(code);
    }
    expect(codes.size).toBe(200);
  });

  test("招待コードの総当たりはレート制限で止まり、形式超過は 400・不明は 404", async () => {
    const raw = newDatabase();
    raw.exec(`
      INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
      VALUES ('g-phase3-test', 'テスト用グループ', 'org-phase3-test', 0, 'AAAAAAAAAA', 1700000000, 1700000000);
    `);
    const limited = makeEnv(raw, {
      GUEST_RATE_LIMIT: { limit: async () => ({ success: false }) },
    });
    const mails = mockFetch();
    const cookie = await signUp(limited, "joiner@example.com", mails);
    expect(
      (await call(limited, "/api/groups/join", { method: "POST", cookie, body: { inviteCode: "AAAAAAAAAA" } })).status,
    ).toBe(429);

    const env = makeEnv(raw);
    const tooLong = await call(env, "/api/groups/join", {
      method: "POST",
      cookie,
      body: { inviteCode: "A".repeat(41) },
    });
    expect(tooLong.status).toBe(400);
    const unknown = await call(env, "/api/groups/join", {
      method: "POST",
      cookie,
      body: { inviteCode: "ZZZZZZZZZZ" },
    });
    expect(unknown.status).toBe(404);
  });
});

describe("観点3: API トークンの失効・改竄・アカウント状態", () => {
  const NOW = 1_700_000_000;

  async function tokenSetup(userStatus: string, emailVerified: 0 | 1, withToken = true) {
    const db = newDatabase();
    db.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES ('u1', '本人', 'u1@example.com', ${emailVerified}, 'guest', '${userStatus}', ${NOW}, ${NOW});
    `);
    const secret = generateApiToken();
    if (withToken) {
      db.prepare(
        `INSERT INTO "user_api_tokens" ("id", "user_id", "name", "token_hash", "created_at")
         VALUES ('tok1', 'u1', 'テスト用', ?, ?)`,
      ).run(await hashApiToken(secret), NOW);
    }
    const app = new Hono();
    app.use("*", requireApiToken);
    app.get("/ping", (c) => c.json({ ok: true, userId: c.get("user").id }));
    const env = { DB: new TestD1(db) as unknown as D1Database } as Bindings;
    const ping = (token?: string) =>
      app.request(
        "/ping",
        { method: "GET", headers: token ? { authorization: `Bearer ${token}` } : {} },
        env,
      );
    return { db, secret, ping };
  }

  test("失効 (削除) 済みトークンは 401", async () => {
    const { db, secret, ping } = await tokenSetup("active", 1);
    expect((await ping(secret)).status).toBe(200);
    db.prepare("DELETE FROM user_api_tokens WHERE id = 'tok1'").run();
    expect((await ping(secret)).status).toBe(401);
  });

  test("形式は正しいが未知のトークン・1 文字改竄したトークンは 401", async () => {
    const { secret, ping } = await tokenSetup("active", 1);
    const flipped = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;
    expect((await ping(flipped)).status).toBe(401);
    expect((await ping(`oclabo_${"A".repeat(43)}`)).status).toBe(401);
    expect((await ping(secret)).status).toBe(200);
  });

  test("停止・未確認アカウントのトークンは 403", async () => {
    const suspended = await tokenSetup("suspended", 1);
    expect((await suspended.ping(suspended.secret)).status).toBe(403);
    const unverified = await tokenSetup("active", 0);
    expect((await unverified.ping(unverified.secret)).status).toBe(403);
  });

  test("一覧 API は平文トークンもハッシュも返さず、失効後は使えない", async () => {
    const env = makeEnv(newDatabase(), { LLM_EXT_ENABLED: "true" });
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);

    const created = await call(env, "/api/me/api-tokens", {
      method: "POST",
      cookie,
      body: { name: "test-token" },
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { secret: string };
    const secret = createdBody.secret;
    expect(secret).toMatch(/^oclabo_[A-Za-z0-9_-]{43}$/);

    const list = await call(env, "/api/me/api-tokens", { cookie });
    const listBody = (await list.json()) as { tokens: Array<{ id: string }> };
    const bodyText = JSON.stringify(listBody);
    expect(list.status).toBe(200);
    expect(bodyText).not.toContain(secret);
    expect(bodyText).not.toMatch(/token_?hash/i);

    // 有効な間は ext API をトークンで叩ける。
    const ok = await call(env, "/api/ext/me", { extraHeaders: { authorization: `Bearer ${secret}` } });
    expect(ok.status).toBe(200);

    const deleted = await call(env, `/api/me/api-tokens/${listBody.tokens[0]!.id}`, {
      method: "DELETE",
      cookie,
    });
    expect(deleted.status).toBe(204);
    const revoked = await call(env, "/api/ext/me", {
      extraHeaders: { authorization: `Bearer ${secret}` },
    });
    expect(revoked.status).toBe(401);
  });
});

describe("観点4: レート制限・コスト増幅", () => {
  test("ゲストセッション発行は IP レート制限で 429", async () => {
    const env = makeEnv(newDatabase(), {
      GUEST_RATE_LIMIT: { limit: async () => ({ success: false }) },
    });
    expect((await call(env, "/api/auth/guest", { method: "POST", body: {} })).status).toBe(429);
  });

  test("OTP メール全体上限が 0 なら送信は fail-closed で 429 (キルスイッチ)", async () => {
    const env = makeEnv(newDatabase(), { COST_LIMIT_OTP_EMAILS_GLOBAL_PER_DAY: "0" });
    const mails = mockFetch();
    const response = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "sign-in" },
    });
    expect(response.status).toBe(429);
    expect(mails).toHaveLength(0);
  });

  test("IP と転送ヘッダを回転させても宛先別の OTP 送信制限は回避できない", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockFetch();
    const statuses: number[] = [];
    for (let index = 0; index < 6; index += 1) {
      const response = await call(env, "/api/auth/email-otp/send-verification-otp", {
        body: { email: "user@example.com", type: "sign-in" },
        ip: `192.0.2.${index + 1}`,
        forwardedFor: `203.0.113.${index + 1}`,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(mails).toHaveLength(5);
  });

  test("AI コスト上限が尽きると LLM は呼ばれずフォールバックになる", async () => {
    const llmCalls = { n: 0 };
    const env = makeEnv(newDatabase(), {
      LLM_API_URL: "https://llm.example.com/",
      COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY: "0",
    });
    const mails = mockFetch({ llmUrl: "https://llm.example.com/", llmCalls });
    const cookie = await signUp(env, "user@example.com", mails);

    const response = await call(env, "/api/labels/suggest", {
      method: "POST",
      cookie,
      body: { text: "test-打ち合わせのメモ" },
    });
    expect(response.status).toBe(200);
    expect(llmCalls.n).toBe(0);

    // 上限を外すと LLM が呼ばれる (同じエンドポイントで上限のみが違うことを確認)。
    const uncapped = makeEnv(newDatabase(), { LLM_API_URL: "https://llm.example.com/" });
    const mails2 = mockFetch({ llmUrl: "https://llm.example.com/", llmCalls });
    const cookie2 = await signUp(uncapped, "user2@example.com", mails2);
    const response2 = await call(uncapped, "/api/labels/suggest", {
      method: "POST",
      cookie: cookie2,
      body: { text: "test-打ち合わせのメモ" },
    });
    expect(response2.status).toBe(200);
    expect(llmCalls.n).toBe(1);
  });

  test("1 リクエストあたりの書き込み量上限 (並べ替え ids 501 件) は 400", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockFetch();
    const cookie = await signUp(env, "user@example.com", mails);
    const ids = Array.from({ length: 501 }, (_, index) => `id-${index}`);
    const response = await call(env, "/api/files/order", {
      method: "PATCH",
      cookie,
      body: { status: "todo", ids },
    });
    expect(response.status).toBe(400);
  });
});
