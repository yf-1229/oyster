import { Box, LinearProgress, Skeleton, Stack, Typography } from "@mui/material";
import { useSyncExternalStore } from "react";
import { isBusy, subscribeBusy } from "./busy";

/** 全リクエストのうち 1 つでも進行中なら true。 */
export function useBusy() {
  return useSyncExternalStore(subscribeBusy, isBusy);
}

/** 明滅する丸いドット 3 つ。 */
export function BouncingDots() {
  return (
    <Box sx={{ display: "inline-flex", gap: 0.5, alignItems: "center", height: 14 }} aria-hidden>
      {[0, 1, 2].map((i) => (
        <Box
          key={i}
          sx={{
            width: 6,
            height: 6,
            borderRadius: "999px",
            bgcolor: "text.primary",
            animation: `ocPulse 1s ease-in-out ${i * 0.14}s infinite`,
          }}
        />
      ))}
    </Box>
  );
}

/** 画面の中央に置く読み込み中表示。 */
export function Loading({ label = "読み込み中..." }: { label?: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1.5, py: 8 }}>
      <BouncingDots />
      <Typography color="text.secondary">{label}</Typography>
    </Box>
  );
}

/** 一覧系ページでデータ取得中に置くスケルトン行。初回取得時だけ表示する。 */
export function ListSkeleton({ count = 3, height = 72 }: { count?: number; height?: number }) {
  return (
    <Stack spacing={1} aria-busy="true" aria-label="読み込み中">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} variant="rounded" height={height} sx={{ borderRadius: "var(--oc-radius-surface)" }} />
      ))}
    </Stack>
  );
}

/** ヘッダー直下に置く細い進捗バー。リクエスト中だけ表示される。 */
export function LoadingBar() {
  const busy = useBusy();
  if (!busy) return null;
  return (
    <LinearProgress
      aria-label="読み込み中"
      sx={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: -2,
        height: 2,
        bgcolor: "transparent",
      }}
    />
  );
}
