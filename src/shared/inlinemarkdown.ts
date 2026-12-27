import { checkUrl } from "./url";

export type InlineToken = {
  type: "text" | "strong" | "em" | "del" | "code" | "link";
  text: string;
  url?: string;
};

/**
 * インライン記法 (太字・斜体・打消し・コード・リンク) を 1 行の中から切り出す。
 * 記法は編集UI (MarkdownEditor) が書き込む CommonMark 相当のみを対象とし、
 * 入れ子には対応しない (Word 風ツールバーが入れ子を生成しないため)。
 * 編集UI のトグル処理 (clearInline) と閲覧描画 (InlineMarkdown) の両方から使う純粋関数。
 */
export function tokenizeInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  // CommonMark の flanking 規則の簡易版: 開き記号の直後と閉じ記号の直前は空白にしない。
  // これで "1 * 2 = 2 * 3" のような算術記号が強調として誤認されなくなる。
  const pattern =
    /(\*\*(\S(?:[^*]*\S)?)\*\*)|(\*(\S(?:[^*\n]*\S)?)\*)|(~~(\S(?:[^~]*\S)?)~~)|(`([^`]+)`)|(\[([^\]]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;
  for (const match of line.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) tokens.push({ type: "text", text: line.slice(lastIndex, index) });
    if (match[2] !== undefined) tokens.push({ type: "strong", text: match[2] });
    else if (match[4] !== undefined) tokens.push({ type: "em", text: match[4] });
    else if (match[6] !== undefined) tokens.push({ type: "del", text: match[6] });
    else if (match[8] !== undefined) tokens.push({ type: "code", text: match[8] });
    else if (match[10] !== undefined) {
      const url = match[11]!;
      // リンクとして扱うのは http/https の URL のみ。それ以外は記法のまま文字列で出す。
      if (checkUrl(url).ok) tokens.push({ type: "link", text: match[10], url });
      else tokens.push({ type: "text", text: match[0] });
    }
    lastIndex = index + match[0].length;
  }
  if (lastIndex < line.length) tokens.push({ type: "text", text: line.slice(lastIndex) });
  return tokens;
}
