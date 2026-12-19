import { describe, expect, test } from "vitest";
import {
  EMPTY_BOARD_FILTER,
  collectBoardLabels,
  filterBoardFiles,
  readFilterParams,
  writeFilterParams,
  type BoardFilter,
} from "../src/shared/views";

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

const files = [
  { id: "f1", filename: "議事録", labels: ["会議"], url: null, uploadedBy: "u1" },
  {
    id: "f2",
    filename: "予算",
    labels: ["会計"],
    url: "https://example.com/budget",
    uploadedBy: "u2",
  },
];

const fileFilter = (patch: Partial<BoardFilter>): BoardFilter => ({
  ...EMPTY_BOARD_FILTER,
  ...patch,
});

describe("ファイルのボード絞り込み", () => {
  test("検索語・ラベル・アップロード者で絞れる", () => {
    expect(filterBoardFiles(files, fileFilter({ text: "議事" })).map((file) => file.id)).toEqual(["f1"]);
    expect(filterBoardFiles(files, fileFilter({ label: "会計" })).map((file) => file.id)).toEqual(["f2"]);
    expect(filterBoardFiles(files, fileFilter({ assigneeId: "u2" })).map((file) => file.id)).toEqual(["f2"]);
    expect(filterBoardFiles(files, fileFilter({ text: "example.com" })).map((file) => file.id)).toEqual(["f2"]);
  });

  test("ファイルに無い優先度・期限の条件では対象外として除外する", () => {
    expect(filterBoardFiles(files, fileFilter({ priority: "high" }))).toEqual([]);
    expect(filterBoardFiles(files, fileFilter({ overdueOnly: true }))).toEqual([]);
  });

  test("ラベル候補はタスクとファイルから重複なく集める", () => {
    const labels = collectBoardLabels(
      [{ labels: ["会議", "設計"] }],
      [{ labels: ["会議"] }, { labels: ["会計"] }],
    );
    expect(labels).toHaveLength(3);
    expect(new Set(labels)).toEqual(new Set(["会議", "設計", "会計"]));
  });
});
