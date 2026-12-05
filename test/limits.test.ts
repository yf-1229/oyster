import { describe, expect, it } from "vitest";
import { TEXT_LIMITS, clampInt } from "../src/shared/limits";
import { decisionInput, fileDocumentInput, minuteInput, taskInput } from "../src/worker/validation";

const maxOf = (schema: { safeParse: (v: unknown) => { success: boolean } }, build: (n: number) => unknown, limit: number) => {
  expect(schema.safeParse(build(limit)).success).toBe(true);
  expect(schema.safeParse(build(limit + 1)).success).toBe(false);
};

describe("validation limits match shared constants", () => {
  it("task description", () => {
    maxOf(
      taskInput,
      (n) => ({ title: "t", description: "a".repeat(n), groupId: "g1" }),
      TEXT_LIMITS.taskDescription,
    );
  });

  it("decision body", () => {
    maxOf(
      decisionInput,
      (n) => ({ title: "t", body: "a".repeat(n), decidedAt: "2026-01-01", groupId: "g1" }),
      TEXT_LIMITS.decisionBody,
    );
  });

  it("minute body", () => {
    maxOf(
      minuteInput,
      (n) => ({ title: "t", heldAt: "2026-01-01", url: "https://notion.so/a", bodyMarkdown: "a".repeat(n), groupId: "g1" }),
      TEXT_LIMITS.minuteBody,
    );
  });

  it("document body", () => {
    maxOf(
      fileDocumentInput,
      (n) => ({ filename: "f", bodyMarkdown: "a".repeat(n), groupId: "g1" }),
      TEXT_LIMITS.documentBody,
    );
  });
});

describe("clampInt", () => {
  it("範囲外は丸める (負の limit で全件返さない)", () => {
    expect(clampInt("-5", 1, 200, 50)).toBe(1);
    expect(clampInt("0", 1, 200, 50)).toBe(1);
    expect(clampInt("999", 1, 200, 50)).toBe(200);
    expect(clampInt("200", 1, 200, 50)).toBe(200);
  });

  it("数値でない値・空・未指定は既定値", () => {
    for (const value of [undefined, null, "", "  ", "abc", "10abc", Number.NaN, Infinity]) {
      expect(clampInt(value, 1, 200, 50), String(value)).toBe(50);
    }
  });

  it("小数は切り捨て、数値はそのまま扱う", () => {
    expect(clampInt("3.9", 1, 200, 50)).toBe(3);
    expect(clampInt(7, 1, 200, 50)).toBe(7);
  });
});
