import { describe, expect, test } from "vitest";
import {
  AuthRequestError,
  normalizedAuthEmail,
  parseAuthRequest,
  publicOtpType,
} from "../src/worker/auth-request";

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("https://oyster.example.com/api/auth/sign-in/email-otp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(new TextEncoder().encode(body).length),
      ...headers,
    },
    body,
  });
}

async function expectStatus(promise: Promise<unknown>, status: number) {
  await expect(promise).rejects.toMatchObject({ status } satisfies Partial<AuthRequestError>);
}

describe("auth request parsing", () => {
  test("同じ JSON 本文を better-auth へ転送できる", async () => {
    const raw = JSON.stringify({ email: "USER@example.com", otp: "123456" });
    const parsed = await parseAuthRequest(request(raw));
    expect(parsed.body).toEqual({ email: "USER@example.com", otp: "123456" });
    expect(await parsed.request.text()).toBe(raw);
    expect(normalizedAuthEmail(parsed.body)).toBe("user@example.com");
  });

  test("Content-Length が無い本文も読み、上限を超えた時点で止める", async () => {
    const raw = JSON.stringify({ email: "user@example.com", otp: "123456" });
    const chunked = request(raw);
    chunked.headers.delete("content-length");
    expect((await parseAuthRequest(chunked)).body).toEqual({ email: "user@example.com", otp: "123456" });

    const oversized = request(" ".repeat(5000));
    oversized.headers.delete("content-length");
    await expectStatus(parseAuthRequest(oversized), 413);
  });

  test("sign-out だけ Content-Type の無い空 body を許す", async () => {
    const empty = new Request("https://oyster.example.com/api/auth/sign-out", { method: "POST" });
    const parsed = await parseAuthRequest(empty, { allowEmpty: true });
    expect(parsed.body).toEqual({});
    expect(await parsed.request.text()).toBe("");
    await expectStatus(parseAuthRequest(empty), 415);
  });

  test("Content-Type・Length・サイズ・JSON を fail closed で検査する", async () => {
    await expectStatus(parseAuthRequest(request("{}", { "content-type": "text/plain" })), 415);
    await expectStatus(parseAuthRequest(request("{}", { "content-length": "" })), 400);
    await expectStatus(parseAuthRequest(request(" ".repeat(5000))), 413);
    await expectStatus(parseAuthRequest(request("not-json")), 400);
  });

  test("公開 OTP type とメールアドレスを正規化する", () => {
    expect(publicOtpType({ type: "sign-in" })).toBe("sign-in");
    expect(publicOtpType({ type: "email-verification" })).toBe("email-verification");
    expect(publicOtpType({ type: "forget-password" })).toBeNull();
    expect(normalizedAuthEmail({ email: "  USER@example.com " })).toBe("user@example.com");
    expect(normalizedAuthEmail({ email: "x".repeat(321) })).toBeNull();
    expect(normalizedAuthEmail({ newEmail: " NEW@example.com " }, "newEmail")).toBe("new@example.com");
  });
});
