import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import { borderTokens, glassSurface } from "./theme";

/** PropertyGrid のセル内で使う入力。セルに合わせて高さだけ詰める。 */
export const boxedInput = {
  "& .MuiInputLabel-root": { display: "none" },
  "& .MuiOutlinedInput-root": {
    borderRadius: "var(--oc-radius-control)",
    minHeight: 34,
    "& .MuiOutlinedInput-notchedOutline": { borderColor: "divider" },
  },
} as const;

export type PropertyCell = {
  caption?: string;
  content: ReactNode;
  /** グリッドの列数をまたぐ幅 (既定 1)。 */
  span?: number;
};

/**
 * 属性 (期限・優先度など) を並べる共有コンポーネント。
 *
 * 格子は細罫で引く。セルは右と下にだけ線を持つので、そのままだと外周の 1 行・1 列が
 * 面の太罫と二重になる。内側のグリッドを -1px ずらして overflow で切ると、線は
 * 「セルの間」だけに残り、外側に直角の線は出ない。
 */
export function PropertyGrid({ columns = 2, cells }: { columns?: number; cells: PropertyCell[] }) {
  return (
    <Box sx={{ ...glassSurface, borderRadius: "var(--oc-radius-surface)", overflow: "hidden" }}>
      <Box
        sx={{
          m: "-1px",
          display: "grid",
          gridTemplateColumns: `repeat(${columns}, 1fr)`,
        }}
      >
        {cells.map((cell, index) => (
          <Box
            key={index}
            sx={{
              borderRight: borderTokens.line,
              borderBottom: borderTokens.line,
              p: 1.25,
              gridColumn: `span ${cell.span ?? 1}`,
            }}
          >
            {cell.caption && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 600, display: "block", mb: 0.75 }}
              >
                {cell.caption}
              </Typography>
            )}
            {cell.content}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
