import { describe, expect, test } from "vitest";
import { buildSessionUser } from "../src/worker/middleware";
import type { Bindings } from "../src/worker/types";

/**
 * セッションユーザーの既定値 (0045導入分)。
 * aiFeaturesEnabled (AI検索・議事録抽出) は既定オフ、aiEnabled (ラベリング) は既定オン。
 */
const env = { GUEST_EMAIL: "guest@example.com" } as unknown as Bindings;

const baseRaw = {
  id: "u1",
  email: "u1@example.com",
  name: "User",
  role: "guest",
  status: "active",
  emailVerified: true,
} as const;

describe("buildSessionUser の AI フラグ既定値", () => {
  test("未設定なら aiFeaturesEnabled=false (既定オフ) で aiEnabled=true (ラベリング既定オン)", async () => {
    const user = await buildSessionUser(env, { ...baseRaw });
    expect(user.aiFeaturesEnabled).toBe(false);
    expect(user.aiEnabled).toBe(true);
  });

  test("DB の値はそのまま反映される (オプトイン後はオン)", async () => {
    const user = await buildSessionUser(env, {
      ...baseRaw,
      aiFeaturesEnabled: true,
      aiEnabled: false,
    });
    expect(user.aiFeaturesEnabled).toBe(true);
    expect(user.aiEnabled).toBe(false);
  });
});
