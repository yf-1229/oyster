import { describe, expect, test } from "vitest";
import { EMPTY_BOARD_FILTER, readFilterParams, writeFilterParams } from "../src/shared/views";

describe("ボードの絞り込みと URL", () => {
  test("空の絞り込みはクエリを汚さない", () => {
    const params = writeFilterParams(EMPTY_BOARD_FILTER, new URLSearchParams("tab=board&q=残る"));
    expect(params.get("tab")).toBe("board");
    expect(params.get("q")).toBeNull();
    expect(params.get("priority")).toBeNull();
    expect(params.get("overdue")).toBeNull();
  });

  test("書いた絞り込みをそのまま読み戻せる", () => {
    const filter = {
      text: "議事録",
      assigneeId: "u1",
      priority: "high" as const,
      label: "依頼",
      overdueOnly: true,
    };
    const params = writeFilterParams(filter, new URLSearchParams());
    expect(params.get("q")).toBe("議事録");
    expect(params.get("overdue")).toBe("1");
    expect(readFilterParams(params)).toEqual(filter);
  });

  test("知らない優先度は all に落とす", () => {
    const params = new URLSearchParams("priority=urgent");
    expect(readFilterParams(params).priority).toBe("all");
    expect(readFilterParams(new URLSearchParams("priority=low")).priority).toBe("low");
  });
});
