import { describe, expect, test } from "vitest";
import { authErrorKind } from "../src/client/auth/error";

describe("auth error classification", () => {
  test("OTP の期限と試行回数を保持する", () => {
    expect(authErrorKind({ code: "OTP_EXPIRED", status: 400 })).toBe("expired");
    expect(authErrorKind({ code: "TOO_MANY_ATTEMPTS", status: 403 })).toBe("tooMany");
  });

  test("429・5xx・ネットワーク失敗をコード誤りと混ぜない", () => {
    expect(authErrorKind({ status: 429 })).toBe("rateLimited");
    // 5xx はサーバーまで届いてサーバー側で失敗した = 接続問題ではなくサーバー障害。
    expect(authErrorKind({ status: 500 })).toBe("serverError");
    expect(authErrorKind({ status: 502 })).toBe("serverError");
    // ステータス無し・0・408 はサーバーに届いていない = 利用者側の接続問題。
    expect(authErrorKind({ status: 0 })).toBe("connection");
    expect(authErrorKind({ status: 408 })).toBe("connection");
    expect(authErrorKind(undefined)).toBe("connection");
    expect(authErrorKind({ status: 400 }, "sendFailed")).toBe("sendFailed");
    expect(authErrorKind({ status: 400 })).toBe("wrong");
  });
});
