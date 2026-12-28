import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import { Alert, Box, Button, IconButton, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useConfirm } from "../confirm";
import { describeError } from "../errors";
import { PluginCard } from "./PluginCard";

type FeedState = {
  issued: boolean;
  createdAt: string | null;
};

type IssueResponse = {
  token: string;
  url: string;
  createdAt: string;
};

/**
 * カレンダー購読 (iCal) カード。連携タブに置く。
 * 購読 URL は発行・再生成の直後だけこの場で表示し、平文トークンは二度と再表示しない
 * (サーバー側もハッシュのみ保存)。トークンは console やアプリの URL クエリにも出さない。
 */
export function CalendarFeedCard({
  version = 0,
  onError,
}: {
  version?: number;
  onError: (message: string | null) => void;
}) {
  const confirmDialog = useConfirm();
  const [feed, setFeed] = useState<FeedState | null>(null);
  /** 発行直後の購読 URL (フル URL)。ページを離れれば失われる。 */
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<FeedState>("/me/calendar-feed");
      setFeed(data);
      onError(null);
    } catch {
      onError("カレンダー購読の状態を取得できませんでした");
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load, version]);

  /** 発行 / 再生成。平文トークンを含む応答はここでしか使わず、保存・表示は URL のみ。 */
  async function issue() {
    setBusy(true);
    onError(null);
    try {
      const data = await api<IssueResponse>("/me/calendar-feed", { method: "POST" });
      setFeed({ issued: true, createdAt: data.createdAt });
      setFeedUrl(`${window.location.origin}${data.url}`);
      setCopied(false);
    } catch (err) {
      onError(describeError(err, "購読 URL の発行に失敗しました"));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (
      !(await confirmDialog({
        title: "カレンダー購読を無効化しますか?",
        message: "購読 URL はすぐに使えなくなり、購読先のカレンダーからも予定が消えます。",
        confirmLabel: "無効化",
        danger: true,
      }))
    )
      return;
    setBusy(true);
    onError(null);
    try {
      await api("/me/calendar-feed", { method: "DELETE" });
      setFeed({ issued: false, createdAt: null });
      setFeedUrl(null);
    } catch (err) {
      onError(describeError(err, "カレンダー購読の無効化に失敗しました"));
    } finally {
      setBusy(false);
    }
  }

  async function copyUrl() {
    if (!feedUrl) return;
    await navigator.clipboard.writeText(feedUrl).catch(() => undefined);
    setCopied(true);
  }

  return (
    <PluginCard
      icon={<CalendarMonthOutlinedIcon />}
      name="カレンダー購読（iCal）"
      status={feed?.issued ? "connected" : "unlinked"}
      summary="自分が参加しているグループの予定を、iCal 形式の購読 URL で Google カレンダーなどの外部カレンダーに取り込めます。"
      caption={
        feed
          ? feed.issued
            ? `発行: ${new Date(feed.createdAt ?? "").toLocaleString("ja-JP")}`
            : "未発行"
          : undefined
      }
      actions={
        <>
          <Button variant="contained" disabled={busy || !feed} onClick={() => void issue()}>
            {feed?.issued ? "再生成する" : "購読 URL を発行"}
          </Button>
          {feed?.issued && (
            <Button color="error" disabled={busy} onClick={() => void revoke()}>
              無効化
            </Button>
          )}
        </>
      }
    >
      {feed?.issued && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          再生成すると、以前に発行した購読 URL はすぐに使えなくなります。
        </Typography>
      )}
      {feedUrl && (
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          <Box>
            <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                購読 URL
              </Typography>
              <Box sx={{ flexGrow: 1 }} />
              <IconButton size="small" onClick={() => void copyUrl()} aria-label="購読 URL をコピー">
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Stack>
            <Typography
              component="code"
              variant="body2"
              sx={{
                display: "block",
                wordBreak: "break-all",
                p: 1,
                borderRadius: "var(--oc-radius-small)",
                bgcolor: "action.hover",
              }}
            >
              {feedUrl}
            </Typography>
            {copied && (
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                コピーしました
              </Typography>
            )}
          </Box>
          <Alert severity="warning">
            この購読 URL はこの場でしか表示されず、後から再表示できません。コピーして安全な場所に保管してください。
            URL を知っている人は誰でもあなたの予定を見ることができます。
          </Alert>
          <Alert severity="info">
            Google カレンダーで購読するには、カレンダー一覧の「+」から「URL で追加」を選び、上の購読 URL
            を貼り付けます。追加後は Oyster の予定が自動で同期されます。
          </Alert>
        </Stack>
      )}
    </PluginCard>
  );
}
