import { describe, expect, test } from "vitest";
import { authErrorKind } from "../src/client/auth/error";

describe("auth error classification", () => {
  test("OTP の期限と試行回数を保持する", () => {
    expect(authErrorKind({ code: "OTP_EXPIRED", status: 400 })).toBe("expired");
    expect(authErrorKind({ code: "TOO_MANY_ATTEMPTS", status: 403 })).toBe("tooMany");
  });

  test("429・5xx・ネットワーク失敗をコード誤りと混ぜない", () => {
    expect(authErrorKind({ status: 429 })).toBe("rateLimited");
    expect(authErrorKind({ status: 500 })).toBe("connection");
    expect(authErrorKind({ status: 0 })).toBe("connection");
    expect(authErrorKind(undefined)).toBe("connection");
    expect(authErrorKind({ status: 400 }, "sendFailed")).toBe("sendFailed");
    expect(authErrorKind({ status: 400 })).toBe("wrong");
  });
});
