import { Box, Link as MuiLink, Typography } from "@mui/material";
import { parseBlocks, type Block } from "../shared/docblocks";
import { tokenizeInline } from "../shared/inlinemarkdown";
import { glassSurface } from "./theme";
/** 1 行のテキストを太字・リンク等を含む React ノードにして返す。 */
export function InlineMarkdown({ text }: { text: string }) {
  return (
    <>
      {tokenizeInline(text).map((token, index) => {
        switch (token.type) {
          case "strong":
            return <strong key={index}>{token.text}</strong>;
          case "em":
            return <em key={index}>{token.text}</em>;
          case "del":
            return (
              <span key={index} style={{ textDecoration: "line-through" }}>
                {token.text}
              </span>
            );
          case "code":
            return (
              <Box
                key={index}
                component="code"
                sx={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 13,
                  bgcolor: "action.hover",
                  px: 0.5,
                  borderRadius: "var(--oc-radius-small)",
                }}
              >
                {token.text}
              </Box>
            );
          case "link":
            return (
              <MuiLink
                key={index}
                href={token.url}
                target="_blank"
                rel="noopener noreferrer"
                sx={{ wordBreak: "break-all" }}
              >
                {token.text}
              </MuiLink>
            );
          default:
            return <span key={index}>{token.text}</span>;
        }
      })}
    </>
  );
}

const BLOCK_FONT_SIZE: Record<Block["type"], number> = {
  h1: 28,
  h2: 22,
  h3: 18,
  paragraph: 15,
  bullet: 15,
  number: 15,
  todo: 15,
  quote: 15,
  code: 13.5,
};

const BLOCK_FONT_WEIGHT: Record<Block["type"], number> = {
  h1: 700,
  h2: 700,
  h3: 600,
  paragraph: 400,
  bullet: 400,
  number: 400,
  todo: 400,
  quote: 400,
  code: 400,
};

/**
 * markdown を読み取り用に整形して表示する。編集UIと同じ docblocks
 * (見出し・リスト・引用・コード) の解釈で表示を合わせている。
 */
export function MarkdownView({ body }: { body: string }) {
  const blocks = parseBlocks(body);
  let numberIndex = 0;
  return (
    <Box sx={{ lineHeight: 1.75, minHeight: 64 }}>
      {blocks.map((block) => {
        if (block.type === "number") numberIndex += 1;
        else numberIndex = 0;
        const isQuote = block.type === "quote";
        const isCode = block.type === "code";
        // 元の番号 (`3.` から始まる一覧など) を尊重し、無ければ通し番号にする。
        const bulletText =
          block.type === "bullet"
            ? "•"
            : block.type === "number"
              ? `${block.start ?? numberIndex}.`
              : "";
        return (
          <Typography
            key={block.id}
            component={block.type === "code" ? "pre" : "p"}
            sx={{
              display: block.type === "code" ? "block" : undefined,
              fontSize: BLOCK_FONT_SIZE[block.type],
              fontWeight: BLOCK_FONT_WEIGHT[block.type],
              fontFamily:
                block.type === "code"
                  ? "ui-monospace, SFMono-Regular, Menlo, monospace"
                  : "inherit",
              whiteSpace: block.type === "code" ? "pre-wrap" : undefined,
              mt: block.type === "h1" ? 2 : block.type.startsWith("h") ? 1.5 : undefined,
              mb: 1,
              // 引用は左の縦罫線ではなく、丸い面で包んで示す。
              ...(isQuote ? { ...glassSurface, borderRadius: "var(--oc-radius-surface)", px: 1.5, py: 0.75 } : undefined),
              ...(isCode
                ? { bgcolor: "action.hover", borderRadius: "var(--oc-radius-small)", px: 1.5, py: 1 }
                : undefined),
              color: isQuote ? "text.secondary" : undefined,
            }}
          >
            {bulletText ? (
              <Box component="span" sx={{ mr: 1, color: "text.secondary" }}>{bulletText}</Box>
            ) : null}
            {block.type === "todo" ? (
              <Box component="span" sx={{ mr: 1, color: "text.secondary" }}>
                {block.checked ? "☑" : "☐"}
              </Box>
            ) : null}
            <Box
              component="span"
              sx={block.type === "todo" && block.checked ? { color: "text.secondary", textDecoration: "line-through" } : undefined}
            >
              <InlineMarkdown text={block.text} />
            </Box>
          </Typography>
        );
      })}
    </Box>
  );
}
