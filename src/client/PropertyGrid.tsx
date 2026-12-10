import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import { glassSurface } from "./theme";

/** PropertyGrid のセル内で使う入力。セルに合わせて高さだけ詰める。 */
export const boxedInput = {
  "& .MuiInputLabel-root": { display: "none" },
  "& .MuiOutlinedInput-root": {
    borderRadius: "999px",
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
 * 属性 (期限・優先度など) を並べる共有コンポーネント。格子は丸い面の内側に収め、
 * 角は overflow で切るので、外側に直角の罫線は出ない。
 */
export function PropertyGrid({ columns = 2, cells }: { columns?: number; cells: PropertyCell[] }) {
  return (
    <Box
      sx={{
        ...glassSurface,
        borderRadius: "20px",
        overflow: "hidden",
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
      }}
    >
      {cells.map((cell, index) => (
        <Box
          key={index}
          sx={{
            borderRight: "1px solid",
            borderBottom: "1px solid",
            borderColor: "divider",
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
  );
}
