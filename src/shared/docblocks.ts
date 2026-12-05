export type BlockType =
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "number"
  | "todo"
  | "quote"
  | "code";

export type Block = {
  id: string;
  type: BlockType;
  text: string;
  /** ToDo の完了状態 (`- [x]`)。 */
  checked?: boolean;
  /** コードフェンスの情報文字列 (```ts の `ts`)。 */
  lang?: string;
  /** 元のフェンス記号 (``` や ````)。閉じるときも同じ長さを使う。 */
  fence?: string;
  /** 番号付きリストの元の番号 (書かれたとおりの数字。先頭ゼロも保つ)。 */
  start?: string;
};

let counter = 0;
export function newBlockId() {
  counter += 1;
  return `blk-${counter}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * markdown を行単位のブロックに分解する。コードフェンスは 1 ブロックにまとめる。
 *
 * 編集画面が解釈しない情報 (ToDo の `[x]`、コードの言語、フェンスの長さ、番号付きリストの
 * 番号) も覚えておき、保存時にそのまま書き戻す。知らない記法を勝手に変えないため。
 */
export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let fence: string | null = null;
  let fenceLang: string | undefined;
  let codeLines: string[] = [];

  const closeFence = () => {
    if (!fence) return;
    blocks.push({
      id: newBlockId(),
      type: "code",
      text: codeLines.join("\n"),
      fence,
      ...(fenceLang ? { lang: fenceLang } : {}),
    });
    fence = null;
    fenceLang = undefined;
    codeLines = [];
  };

  for (const line of lines) {
    if (fence) {
      // 閉じフェンスは「行頭からバックティックだけ + 末尾の空白」の行。
      // コード中のインデントされた ``` (例: "  ```sh") では閉じない。行頭の空白を
      // 許すと、コード例の中のフェンスで閉じて後ろの段落がコードに取り込まれる。
      const closing = /^(`+)[ \t]*$/.exec(line);
      if (closing && closing[1]!.length >= fence.length) {
        closeFence();
        continue;
      }
      codeLines.push(line);
      continue;
    }
    const open = /^(`{3,})(.*)$/.exec(line);
    if (open) {
      fence = open[1]!;
      fenceLang = open[2]!.trim() || undefined;
      continue;
    }
    if (line.startsWith("### ")) blocks.push({ id: newBlockId(), type: "h3", text: line.slice(4) });
    else if (line.startsWith("## ")) blocks.push({ id: newBlockId(), type: "h2", text: line.slice(3) });
    else if (line.startsWith("# ")) blocks.push({ id: newBlockId(), type: "h1", text: line.slice(2) });
    else if (line.startsWith("> ")) blocks.push({ id: newBlockId(), type: "quote", text: line.slice(2) });
    else if (/^- \[[ xX]\] /.test(line)) {
      const [, mark = " ", text = ""] = /^- \[([ xX])\] (.*)$/.exec(line) ?? [];
      blocks.push({ id: newBlockId(), type: "todo", text, checked: mark !== " " });
    } else if (line.startsWith("- ")) blocks.push({ id: newBlockId(), type: "bullet", text: line.slice(2) });
    else if (/^\d+\. /.test(line)) {
      const [, number = "1", text = ""] = /^(\d+)\. (.*)$/.exec(line) ?? [];
      blocks.push({ id: newBlockId(), type: "number", text, start: number });
    } else blocks.push({ id: newBlockId(), type: "paragraph", text: line });
  }
  // 閉じ忘れのフェンスは、保存時に閉じる (壊れた markdown を残さない)。
  closeFence();
  return blocks.length ? blocks : [{ id: newBlockId(), type: "paragraph", text: "" }];
}

/** ToDo の完了状態を反転する。ToDo 以外のブロックは触らない。 */
export function toggleBlockChecked(blocks: Block[], id: string): Block[] {
  return blocks.map((block) =>
    block.id === id && block.type === "todo" ? { ...block, checked: !block.checked } : block,
  );
}

export function serializeBlocks(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "h1":
          return `# ${block.text}`;
        case "h2":
          return `## ${block.text}`;
        case "h3":
          return `### ${block.text}`;
        case "bullet":
          return `- ${block.text}`;
        case "number":
          return `${block.start ?? "1"}. ${block.text}`;
        case "todo":
          return `- [${block.checked ? "x" : " "}] ${block.text}`;
        case "quote":
          return `> ${block.text}`;
        case "code": {
          // 本文に含まれるバックティックより長いフェンスで囲む。短いと本文中の
          // ``` で閉じてしまい、保存し直すたびにコードが崩れる。
          const longest = Math.max(0, ...(block.text.match(/`+/g) ?? []).map((run) => run.length));
          const width = Math.max(block.fence?.length ?? 3, longest + 1, 3);
          const fence = "`".repeat(width);
          const open = `${fence}${block.lang ?? ""}`;
          return block.text === "" ? `${open}\n${fence}` : `${open}\n${block.text}\n${fence}`;
        }
        default:
          return block.text;
      }
    })
    .join("\n");
}
