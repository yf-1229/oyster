import type { ReactNode } from "react";
import { Box, Card, Chip, Stack, Typography } from "@mui/material";
import { controlHeight } from "../theme";

/** プラグインの接続状態。連携タブの全カードで同じ見た目にする。 */
export type PluginStatus = "connected" | "pending" | "unlinked" | "unavailable";

const STATUS_LABELS: Record<PluginStatus, string> = {
  connected: "接続済み",
  pending: "設定中",
  unlinked: "未連携",
  unavailable: "利用不可",
};

/** 状態チップ。接続済みだけ緑、それ以外は控えめな outlined。 */
export function PluginStatusChip({ status }: { status: PluginStatus }) {
  if (status === "connected") {
    return <Chip size="small" color="success" variant="filled" label={STATUS_LABELS[status]} />;
  }
  return <Chip size="small" variant="outlined" label={STATUS_LABELS[status]} />;
}

/** 連携タブのプラグインカードの shell。名前・状態・説明・操作ボタンの並びを統一する。 */
export function PluginCard({
  icon,
  name,
  status,
  summary,
  actions,
  caption,
  children,
}: {
  icon: ReactNode;
  name: string;
  status: PluginStatus;
  summary: string;
  actions?: ReactNode;
  caption?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card sx={{ p: 2.5, display: "flex", flexDirection: "column", height: "100%" }}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1.25 }}>
        <Box
          sx={{
            width: 38,
            height: controlHeight,
            borderRadius: "var(--oc-radius-small)",
            flexShrink: 0,
            display: "grid",
            placeItems: "center",
            bgcolor: "action.hover",
            color: "text.secondary",
          }}
        >
          {icon}
        </Box>
        <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{name}</Typography>
        <PluginStatusChip status={status} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, flexGrow: 1 }}>
        {summary}
      </Typography>
      {actions && (
        <Stack direction="row" sx={{ mt: 2, gap: 1, flexWrap: "wrap", alignItems: "center" }}>
          {actions}
        </Stack>
      )}
      {caption && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
          {caption}
        </Typography>
      )}
      {children}
    </Card>
  );
}
