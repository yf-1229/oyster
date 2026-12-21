import { afterEach, describe, expect, test, vi } from "vitest";
import worker from "../src/worker/index";
import type { Bindings } from "../src/worker/types";
import { newDatabase, TestD1 } from "./d1";

type Mail = { to: string; code: string };
type CallOptions = {
  method?: string;
  body?: unknown;
  cookie?: string;
  ip?: string;
  origin?: string;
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

function mockMail(status = 200) {
  const mails: Mail[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body)) as { to?: string; html?: string };
    const code = payload.html?.match(/letter-spacing: 0\.2em;">(\d{6})</)?.[1];
    if (status === 200 && !code) throw new Error("otp_not_found_in_mail");
    if (code && payload.to) mails.push({ to: payload.to, code });
    return new Response(JSON.stringify(status === 200 ? { id: "test-email" } : { error: "failed" }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }));
  return mails;
}

function latestCode(mails: Mail[], to: string) {
  const mail = [...mails].reverse().find((candidate) => candidate.to === to);
  if (!mail) throw new Error(`mail_not_found:${to}`);
  return mail.code;
}

async function call(env: Bindings, path: string, options: CallOptions = {}) {
  const method = options.method ?? "POST";
  const rawBody = options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  const headers = new Headers({
    origin: options.origin ?? new URL(env.BETTER_AUTH_URL).origin,
    "cf-connecting-ip": options.ip ?? "192.0.2.1",
  });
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
  const values = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const cookie = values.find((value) => value.includes("session_token="))?.split(";", 1)[0];
  if (!cookie) throw new Error("session_cookie_not_found");
  return cookie;
}

async function signUp(env: Bindings, email: string, mails: Mail[]) {
  const sent = await call(env, "/api/auth/email-otp/send-verification-otp", {
    body: { email, type: "sign-in" },
  });
  expect(sent.status).toBe(200);
  const response = await call(env, "/api/auth/sign-in/email-otp", {
    body: { email, otp: latestCode(mails, email) },
  });
  expect(response.status).toBe(200);
  return sessionCookie(response);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("auth HTTP security", () => {
  test("OTP ログインと /me が通り、未使用 auth API は 404", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);

    const me = await call(env, "/api/me", { method: "GET", cookie });
    expect(me.status).toBe(200);
    expect((await me.json()) as { user: { email: string } }).toMatchObject({ user: { email: "user@example.com" } });

    for (const path of [
      "/api/auth/email-otp/reset-password",
      "/api/auth/update-user",
      "/api/auth/delete-user",
      "/api/auth/change-password",
      "/api/auth/send-verification-email",
    ]) {
      expect((await call(env, path, { body: {} })).status).toBe(404);
    }
  });

  test("sign-out は空 body を通し、大きな body を制限し、POST get-session は公開しない", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);

    const postSession = await call(env, "/api/auth/get-session", { body: {}, cookie });
    expect(postSession.status).toBe(404);
    const oversized = await call(env, "/api/auth/sign-out", {
      body: " ".repeat(5000),
      cookie,
    });
    expect(oversized.status).toBe(413);

    const signedOut = await call(env, "/api/auth/sign-out", { cookie });
    expect(signedOut.status).toBe(200);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM session").get()).toEqual({ n: 0 });
  });

  test("OTP 送信は IP を変えても同一宛先の 6 回目を 429 にする", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockMail();
    const statuses: number[] = [];
    for (let index = 0; index < 6; index += 1) {
      const response = await call(env, "/api/auth/email-otp/send-verification-otp", {
        body: { email: "user@example.com", type: "sign-in" },
        ip: `192.0.2.${index + 1}`,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(mails).toHaveLength(5);
  });

  test("OTP 照合は IP を変えても同一宛先の 11 回目を 429 にし、誤照合 4 回目はロックする", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockMail();
    await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "sign-in" },
    });
    const actual = Number(latestCode(mails, "user@example.com"));
    const wrong = String((actual + 1) % 1_000_000).padStart(6, "0");
    const statuses: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      const response = await call(env, "/api/auth/sign-in/email-otp", {
        body: { email: "user@example.com", otp: wrong },
        ip: `198.51.100.${index + 1}`,
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 3)).toEqual([400, 400, 400]);
    expect(statuses[3]).toBe(403);
    expect(statuses[10]).toBe(429);
  });

  test("長すぎるメールアドレスは宛先別制限を迂回せず 400 にする", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockMail();
    const email = `${"a".repeat(310)}@example.com`;
    expect(email.length).toBeGreaterThan(320);

    const sent = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email, type: "sign-in" },
    });
    expect(sent.status).toBe(400);
    const verified = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email, otp: "123456" },
    });
    expect(verified.status).toBe(400);
    expect(mails).toHaveLength(0);
  });

  test("Resend 失敗と本番の mail 未設定を成功として返さない", async () => {
    const env = makeEnv(newDatabase());
    mockMail(500);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "sign-in" },
    });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: "otp_email_send_failed" });

    const withoutMail = makeEnv(newDatabase(), { RESEND_API_KEY: undefined });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const unconfigured = await call(withoutMail, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "sign-in" },
    });
    expect(unconfigured.status).toBe(502);
    expect(log.mock.calls.flat().join("\n")).not.toContain("verification_otp_dev");
  });

  test("guest と owner のアドレス衝突はアカウントを作らずに失敗する", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw, { GUEST_EMAIL: "owner@example.com" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await call(env, "/api/auth/guest");
    expect(response.status).toBe(500);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM user").get()).toEqual({ n: 0 });
  });

  test("停止した共有 guest には新しいセッションを発行しない", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw, { GUEST_EMAIL: "guest@example.com" });
    const first = await call(env, "/api/auth/guest");
    expect(first.status).toBe(200);
    raw.prepare("UPDATE user SET status = 'suspended' WHERE email = 'guest@example.com'").run();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const second = await call(env, "/api/auth/guest");
    expect(second.status).toBe(500);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM session").get()).toEqual({ n: 1 });
  });

  test("共有 guest はメールアドレス変更ガードで 403", async () => {
    const env = makeEnv(newDatabase(), { GUEST_EMAIL: "guest@example.com" });
    const guest = await call(env, "/api/auth/guest");
    expect(guest.status).toBe(200);
    const cookie = sessionCookie(guest);
    const changed = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: "attacker@example.com" },
      cookie,
    });
    expect(changed.status).toBe(403);
  });

  test("メール変更の制限をログインと他ユーザーから分離し、同一ユーザーの 6 回目を 429 にする", async () => {
    const env = makeEnv(newDatabase());
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);

    // 公開 sign-in の宛先 bucket を上限まで使っても、メール変更の現在アドレス確認を巻き込まない。
    for (let index = 0; index < 9; index += 1) {
      const response = await call(env, "/api/auth/sign-in/email-otp", {
        body: { email: "user@example.com", otp: "000000" },
        ip: `192.0.2.${index + 1}`,
      });
      expect(response.status).not.toBe(429);
    }

    const statuses: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      const response = await call(env, "/api/auth/email-otp/request-email-change", {
        body: { newEmail: "third@example.com", otp: "000000" },
        cookie,
        ip: `203.0.113.${index + 1}`,
      });
      statuses.push(response.status);
    }
    expect(statuses).not.toContain(429);

    // 同じ新規宛先でも、別ユーザーの bucket は独立している。
    const otherCookie = await signUp(env, "other@example.com", mails);
    const other = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: "third@example.com", otp: "000000" },
      cookie: otherCookie,
    });
    expect(other.status).not.toBe(429);

    const sixth = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: "third@example.com", otp: "000000" },
      cookie,
    });
    expect(sixth.status).toBe(429);
  });

  test("旧データの未確認アカウントも email-verification OTP で再確認できる", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);
    raw.prepare("UPDATE user SET email_verified = 0 WHERE email = 'user@example.com'").run();

    const sent = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "email-verification" },
      cookie,
    });
    expect(sent.status).toBe(200);
    const verified = await call(env, "/api/auth/email-otp/verify-email", {
      body: { email: "user@example.com", otp: latestCode(mails, "user@example.com") },
      cookie,
    });
    const verifiedBody = await verified.json();
    expect(verified.status, JSON.stringify(verifiedBody)).toBe(200);
    expect(raw.prepare("SELECT email_verified FROM user WHERE email = 'user@example.com'").get()).toEqual({ email_verified: 1 });
  });

  test("退会時に未使用 OTP を消し、旧コードでの再登録を防ぐ", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);
    const sent = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "sign-in" },
    });
    expect(sent.status).toBe(200);
    const unusedOtp = latestCode(mails, "user@example.com");
    // 旧データの大文字小文字が混在していても、OTP identifier の lowercase で削除する。
    raw.prepare("UPDATE user SET email = 'User@Example.com' WHERE email = 'user@example.com'").run();

    const deleted = await call(env, "/api/me", {
      method: "DELETE",
      body: { email: "user@example.com" },
      cookie,
    });
    expect(deleted.status).toBe(200);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM verification").get()).toEqual({ n: 0 });

    const replay = await call(env, "/api/auth/sign-in/email-otp", {
      body: { email: "user@example.com", otp: unusedOtp },
    });
    expect(replay.status).toBe(400);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM user WHERE email = 'user@example.com'").get()).toEqual({ n: 0 });
  });

  test("メール変更は現在と新規の両方の OTP を必須にする", async () => {
    const raw = newDatabase();
    const env = makeEnv(raw);
    const mails = mockMail();
    const cookie = await signUp(env, "user@example.com", mails);

    const oversized = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: `${"a".repeat(4100)}@example.com` },
      cookie,
    });
    expect(oversized.status).toBe(413);

    const missingCurrent = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: "new@example.com" },
      cookie,
    });
    expect(missingCurrent.status).toBe(400);

    const currentSent = await call(env, "/api/auth/email-otp/send-verification-otp", {
      body: { email: "user@example.com", type: "email-verification" },
      cookie,
    });
    expect(currentSent.status).toBe(200);
    const requested = await call(env, "/api/auth/email-otp/request-email-change", {
      body: { newEmail: "new@example.com", otp: latestCode(mails, "user@example.com") },
      cookie,
    });
    expect(requested.status).toBe(200);

    const changed = await call(env, "/api/auth/email-otp/change-email", {
      body: { newEmail: "new@example.com", otp: latestCode(mails, "new@example.com") },
      cookie,
    });
    expect(changed.status).toBe(200);
    expect(raw.prepare("SELECT email FROM user WHERE email = 'new@example.com'").get()).toEqual({ email: "new@example.com" });
  });
});
