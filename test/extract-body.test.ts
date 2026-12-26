import { describe, expect, test } from "vitest";
import { extractBody } from "../src/worker/files/extract";

/**
 * extractBody の回帰テスト。cMapUrl は必須化された (型レベルで強制され、唯一の呼び出し
 * src/worker/routes/files.ts は自配信 cmaps を渡す)。ここでは実行時の挙動を確認する。
 */
describe("extractBody", () => {
  test("テキストファイルは cMapUrl とは無関係に本文を取り出す", async () => {
    const file = new File(["# 見出し\n本文です"], "notes.md", { type: "text/markdown" });
    const result = await extractBody(file, "https://app.example.com/cmaps/");
    expect(result).toEqual({ bodyMarkdown: "# 見出し\n本文です", truncated: false });
  });

  test("画像・スプレッドシートは null (cMapUrl は使われない)", async () => {
    const image = new File(["x"], "photo.png", { type: "image/png" });
    expect(await extractBody(image, "https://app.example.com/cmaps/")).toEqual({
      bodyMarkdown: null,
      truncated: false,
    });
    const sheet = new File(["a,b"], "data.csv", { type: "text/csv" });
    expect(await extractBody(sheet, "https://app.example.com/cmaps/")).toEqual({
      bodyMarkdown: null,
      truncated: false,
    });
  });
});
