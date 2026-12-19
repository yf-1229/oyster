import { describe, expect, it } from "vitest";
import { ApiError } from "../src/client/api";
import { describeError } from "../src/client/errors";

describe("describeError", () => {
  it("操作をやり直せる日本語の原因を返す", () => {
    expect(describeError(new ApiError(400, "invalid_assignee"), "保存できませんでした")).toContain(
      "グループのメンバーから選び直してください",
    );
    expect(describeError(new ApiError(404, "not_found"), "保存できませんでした")).toContain(
      "読み込み直してください",
    );
    expect(describeError(new ApiError(403, "forbidden"), "保存できませんでした")).toContain(
      "権限がありません",
    );
  });

  it("未知のエラーと非 API エラーは fallback を保つ", () => {
    expect(describeError(new ApiError(500, "unknown"), "もう一度試してください")).toBe(
      "もう一度試してください",
    );
    expect(describeError(new Error("secret detail"), "もう一度試してください")).toBe(
      "もう一度試してください",
    );
  });

  it("長すぎる入力は項目名と上限を案内する", () => {
    const error = new ApiError(400, "invalid_body", [
      { path: ["title"], message: "too_big" },
    ]);
    expect(describeError(error, "保存できませんでした")).toContain("タイトルが長すぎます");
  });
});
