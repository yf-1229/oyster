import * as Y from "yjs";
import { newBlockId, type Block, type BlockType } from "./docblocks";

export type BlockMap = Y.Map<unknown>;

/** Y.Map のブロックから表示用 Block を取り出す。 */
export function blockFromYMap(map: BlockMap): Block {
  const text = map.get("text");
  const checked = map.get("checked");
  const lang = map.get("lang");
  const fence = map.get("fence");
  const start = map.get("start");
  return {
    id: String(map.get("id") ?? ""),
    type: (map.get("type") as BlockType) ?? "paragraph",
    text: text instanceof Y.Text ? text.toString() : String(text ?? ""),
    ...(typeof checked === "boolean" ? { checked } : {}),
    ...(typeof lang === "string" ? { lang } : {}),
    ...(typeof fence === "string" ? { fence } : {}),
    ...(typeof start === "string" ? { start } : {}),
  };
}

/** 新しいブロックの Y.Map を作る。text は統合後に挿入すること。 */
export function newYBlock(type: BlockType, id = newBlockId()): BlockMap {
  const map = new Y.Map<unknown>();
  map.set("id", id);
  map.set("type", type);
  map.set("text", new Y.Text());
  return map;
}

/** 表示用 Block の付加情報 (ToDo の完了・コードの言語など) を Y.Map に書く。 */
export function applyBlockExtras(map: BlockMap, block: Block) {
  if (block.checked !== undefined) map.set("checked", block.checked);
  if (block.lang !== undefined) map.set("lang", block.lang);
  if (block.fence !== undefined) map.set("fence", block.fence);
  if (block.start !== undefined) map.set("start", block.start);
}

/** 種別を変えたときに、前の種別の付加情報を落とす。 */
export function clearBlockExtras(map: BlockMap) {
  map.delete("checked");
  map.delete("lang");
  map.delete("fence");
  map.delete("start");
}
