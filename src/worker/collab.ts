import * as Y from "yjs";
import { parseBlocks, serializeBlocks, type Block } from "../shared/docblocks";
import { applyBlockExtras, blockFromYMap, newYBlock, type BlockMap } from "../shared/yblocks";

export type { BlockMap };

export function ydocFromMarkdown(markdown: string): Y.Doc {
  const doc = new Y.Doc();
  const blocks = doc.getArray<BlockMap>("blocks");
  const parsed: Block[] = parseBlocks(markdown);
  doc.transact(() => {
    for (const block of parsed) {
      const map = newYBlock(block.type);
      blocks.push([map]);
      (map.get("text") as Y.Text).insert(0, block.text);
      // ToDo の完了状態やコードの言語など、本文以外もそのまま持ち回る。
      applyBlockExtras(map, block);
    }
  });
  return doc;
}

export function markdownFromYdoc(doc: Y.Doc): string {
  const blocks = doc.getArray<BlockMap>("blocks");
  return serializeBlocks(blocks.map((map) => blockFromYMap(map)));
}
