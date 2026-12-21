export type AuthErrorKind = "expired" | "tooMany" | "rateLimited" | "connection" | "wrong" | "sendFailed";

export function authErrorMessageKey(value: unknown, fallback: "wrong" | "sendFailed" = "wrong") {
  switch (authErrorKind(value, fallback)) {
    case "expired": return "auth.expired" as const;
    case "tooMany": return "auth.tooMany" as const;
    case "rateLimited": return "auth.rateLimited" as const;
    case "connection": return "auth.connectionFailed" as const;
    case "sendFailed": return "auth.sendFailed" as const;
    default: return "auth.wrongCode" as const;
  }
}

/** better-auth のエラーを、誤ったコードと制限・通信失敗を混ぜない表示種別に分ける。 */
export function authErrorKind(
  value: unknown,
  fallback: "wrong" | "sendFailed" = "wrong",
): AuthErrorKind {
  if (!value || typeof value !== "object") return "connection";
  const error = value as { status?: unknown; code?: unknown };
  if (error.code === "OTP_EXPIRED") return "expired";
  if (error.code === "TOO_MANY_ATTEMPTS") return "tooMany";
  if (error.status === 429) return "rateLimited";
  if (typeof error.status !== "number" || error.status === 0 || error.status === 408 || error.status >= 500) {
    return "connection";
  }
  return fallback;
}
