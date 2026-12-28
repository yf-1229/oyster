import { Box, Chip, Stack, Typography } from "@mui/material";
import { borderTokens, glassSurface } from "./theme";
import { useLocale } from "./i18n";
import type { MessageKey } from "../shared/i18n";

/**
 * 罫線が運ぶ意味の部品。
 *
 * 「ガラスは面、罫線は構造」。線種は 3 つの情報を運ぶので、初見でも読める場所が 1 つ要る。
 * 意味の正本は `docs/implementation.md`「UI — Liquid Glass」の罫線の節。
 */

const LEGEND: Array<{ line: keyof typeof borderTokens; text: MessageKey }> = [
  { line: "strong", text: "border.strong" },
  { line: "line", text: "border.line" },
  { line: "faint", text: "border.faint" },
  { line: "limit", text: "border.limit" },
  { line: "draft", text: "border.draft" },
];

/** 線種と意味の凡例。公開ページ (/docs) に置く。 */
export function BorderLegend() {
  const { t } = useLocale();
  return (
    <Box sx={{ ...glassSurface, borderRadius: "var(--oc-radius-surface)", p: 2 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
        {t("border.title")}
      </Typography>
      <Stack spacing={1} sx={{ mt: 1.5 }}>
        {LEGEND.map((item) => (
          <Stack key={item.line} direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Box
              aria-hidden
              sx={{ width: 44, flexShrink: 0, borderTop: borderTokens[item.line] }}
            />
            <Typography variant="body2">{t(item.text)}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

/** 機能的な限界。点罫と「ここから先は進めない」の一言を組にする。 */
export function LimitChip({ label }: { label: string }) {
  return (
    <Chip
      size="small"
      label={label}
      variant="outlined"
      sx={{ height: 22, fontSize: 11, border: borderTokens.limit, color: "text.secondary" }}
    />
  );
}

/** 仮の状態。破罫は「まだ確定していない」ことを示す。 */
export function DraftChip({ label }: { label: string }) {
  return (
    <Chip
      size="small"
      label={label}
      variant="outlined"
      sx={{ height: 22, fontSize: 11, border: borderTokens.draft, color: "text.secondary" }}
    />
  );
}

/**
 * 容量の残りを 1 本の罫線で示す。溝が淡罫、詰まった分が太罫。
 * 数値の上限 (ファイル 25MB など) に対して「どれくらい使ったか」を線で語る。
 */
export function LineGauge({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label?: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <Box sx={{ width: "100%", minWidth: 120 }}>
      <Box
        role={label ? "img" : undefined}
        aria-label={label}
        sx={{ height: 2, borderRadius: "999px", bgcolor: "border.faint", overflow: "hidden" }}
      >
        <Box
          sx={{
            width: `${ratio * 100}%`,
            height: "100%",
            bgcolor: ratio >= 1 ? "error.main" : "border.strong",
          }}
        />
      </Box>
      {label && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {label}
        </Typography>
      )}
    </Box>
  );
}
