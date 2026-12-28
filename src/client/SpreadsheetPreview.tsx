import { Alert, Box, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import type { AttachmentDetail } from "../shared/domain";
import { isDelimitedFile, isXlsxFile, parseDelimited } from "../shared/files";
import { glassSurface } from "./theme";

const MAX_ROWS = 200;
const MAX_COLS = 30;

type Cell = string | number | boolean | Date | null;

export function SpreadsheetPreview({ attachment }: { attachment: AttachmentDetail }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setMessage(null);
    setError(null);

    void (async () => {
      try {
        const response = await fetch(`/api/files/${attachment.id}/download`);
        if (!response.ok) throw new Error("download_failed");

        if (isDelimitedFile(attachment.filename, attachment.contentType)) {
          const text = await response.text();
          const tab =
            attachment.filename.toLowerCase().endsWith(".tsv") ||
            attachment.contentType.includes("tab-separated");
          if (!cancelled) setRows(parseDelimited(text, tab ? "\t" : ","));
          return;
        }

        if (isXlsxFile(attachment.filename, attachment.contentType)) {
          const blob = await response.blob();
          const { readSheet } = await import("read-excel-file/browser");
          const data = (await readSheet(blob)) as Cell[][];
          if (!cancelled) {
            setRows(
              data.map((row) =>
                row.map((cell) =>
                  cell instanceof Date
                    ? cell.toLocaleDateString("ja-JP")
                    : cell == null
                      ? ""
                      : String(cell),
                ),
              ),
            );
          }
          return;
        }

        if (!cancelled) setMessage("この形式はプレビュー未対応です。ダウンロードしてください。");
      } catch {
        if (!cancelled) setError("プレビューを読み込めませんでした");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attachment.id, attachment.filename, attachment.contentType]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (message) return <Alert severity="info">{message}</Alert>;
  if (!rows) return <Typography color="text.secondary">読み込み中...</Typography>;
  if (rows.length === 0) return <Typography color="text.secondary">空のシートです</Typography>;

  const truncatedRows = rows.length > MAX_ROWS;
  const truncatedCols = rows.some((row) => row.length > MAX_COLS);
  const display = rows.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLS));
  const [head, ...body] = display;

  return (
    <Stack spacing={1}>
      {/* 格子 (表) は丸い面の内側に収め、角は overflow で切る。
          スクロールは内側の TableContainer が持つので、挙動は変えない。 */}
      <Box
        sx={{
          ...glassSurface,
          borderRadius: "var(--oc-radius-surface)",
          overflow: "hidden",
          bgcolor: "background.paper",
        }}
      >
        <TableContainer sx={{ maxHeight: 480 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {head!.map((cell, index) => (
                  <TableCell key={index} sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {body.map((row, rowIndex) => (
                <TableRow key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <TableCell key={cellIndex} sx={{ whiteSpace: "pre-wrap", minWidth: 80 }}>
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>
      {(truncatedRows || truncatedCols) && (
        <Typography variant="caption" color="text.secondary">
          先頭 {MAX_ROWS} 行 × {MAX_COLS} 列のみ表示しています
        </Typography>
      )}
    </Stack>
  );
}
