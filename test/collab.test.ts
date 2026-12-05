import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { bytesToBase64, base64ToBytes } from "../src/shared/base64";
import { parseBlocks, serializeBlocks } from "../src/shared/docblocks";
import { blockFromYMap, clearBlockExtras, newYBlock } from "../src/shared/yblocks";
import { markdownFromYdoc, ydocFromMarkdown } from "../src/worker/collab";

describe("collab document", () => {
  test("markdown を Y ドキュメントに変換して復元する", () => {
    const markdown = "# 見出し\n本文\n- 箇条書き";
    const doc = ydocFromMarkdown(markdown);
    expect(markdownFromYdoc(doc)).toBe(markdown);
  });

  test("空のドキュメントは空の段落 1 ブロックになる", () => {
    const doc = ydocFromMarkdown("");
    const blocks = doc.getArray("blocks");
    expect(blocks.length).toBe(1);
    expect(blockFromYMap(blocks.get(0)).type).toBe("paragraph");
  });

  test("別々のクライアントの編集がブロック単位・文字単位でマージされる", () => {
    const doc1 = ydocFromMarkdown("# 予定\n議事メモ");
    const doc2 = new Y.Doc();
    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));

    const blocks1 = doc1.getArray("blocks");
    const blocks2 = doc2.getArray("blocks");

    // doc1: 既存ブロックのテキストを更新
    const text1 = blocks1.get(0).get("text") as Y.Text;
    text1.insert(text1.length, "を更新");

    // doc2: 同じブロックの先頭に挿入 + 新しいブロックを追加
    const text2 = blocks2.get(0).get("text") as Y.Text;
    text2.insert(0, "【重要】");
    doc2.transact(() => blocks2.push([newYBlock("bullet")]));

    Y.applyUpdate(doc1, Y.encodeStateAsUpdate(doc2));
    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));

    const merged = markdownFromYdoc(doc1);
    expect(merged).toContain("# 【重要】予定を更新");
    expect(merged).toContain("- ");
    expect(markdownFromYdoc(doc2)).toBe(merged);
  });

  test("base64 の往復変換が壊れない", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255]);
    const text = bytesToBase64(bytes);
    expect(Array.from(base64ToBytes(text))).toEqual(Array.from(bytes));
  });

  test("ブロックの解析とシリアライズが対になる", () => {
    const markdown = "### 見出し3\n- [ ] タスク\n> 引用\n```\ncode\n```";
    expect(serializeBlocks(parseBlocks(markdown))).toBe(markdown);
  });
});

describe("collab の付加情報", () => {
  test("ToDo の完了状態とコードの言語が Y ドキュメントを経ても残る", () => {
    const markdown = "- [x] 済み\n- [ ] 未\n```ts\nconst a = 1;\n```";
    expect(markdownFromYdoc(ydocFromMarkdown(markdown))).toBe(markdown);
  });

  test("種別を変えると付加情報は消える", () => {
    const doc = ydocFromMarkdown("- [x] 済み");
    const blocks = doc.getArray("blocks");
    const map = blocks.get(0);
    expect(blockFromYMap(map).checked).toBe(true);
    doc.transact(() => {
      map.set("type", "paragraph");
      clearBlockExtras(map);
    });
    expect(blockFromYMap(map).checked).toBeUndefined();
    expect(markdownFromYdoc(doc)).toBe("済み");
  });
});

describe("collab のフェンスと番号", () => {
  test("4 連フェンスと番号付きリストの番号が Y ドキュメントを経ても残る", () => {
    const markdown = "````md\n```\nx\n```\n````\n3. 三番目";
    expect(markdownFromYdoc(ydocFromMarkdown(markdown))).toBe(markdown);
    const map = ydocFromMarkdown(markdown).getArray("blocks").get(0);
    expect(blockFromYMap(map).fence).toBe("````");
    expect(blockFromYMap(map).lang).toBe("md");
    const number = ydocFromMarkdown(markdown).getArray("blocks").get(1);
    expect(blockFromYMap(number).start).toBe("3");
  });
});
