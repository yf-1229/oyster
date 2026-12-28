import CloseIcon from "@mui/icons-material/Close";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import NotificationsActiveIcon from "@mui/icons-material/NotificationsActive";
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  Drawer,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import type { Notification } from "../shared/domain";
import type { Task } from "../shared/tasks";
import { api, cacheGet } from "./api";
import { ListSkeleton } from "./Loading";
import { Empty } from "./PageHeader";
import {
  disableBrowserPush,
  enableBrowserPush,
  pushSupported,
  refreshBrowserPush,
  type PushUiState,
} from "./push";
import { navigate } from "./router";
import { glassSurface } from "./theme";

const typeLabels: Record<string, string> = {
  task_assigned: "担当に設定されました",
  task_due: "期限が今日です",
  task_due_changed: "期限が変更されました",
  task_overdue: "期限を過ぎています",
  task_recurred: "繰り返しタスクの次回が追加されました",
  news_posted: "お知らせが投稿されました",
  group_join_request: "グループへの参加リクエスト",
  group_join_approved: "グループへの参加が承認されました",
  comment_mention: "メンションされました",
  comment_posted: "コメントが投稿されました",
};

export function NotificationsDrawer({
  open,
  onClose,
  onChanged,
  version,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  version: number;
}) {
  const [items, setItems] = useState<Notification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pushState, setPushState] = useState<PushUiState>("busy");
  const pushAvailable = pushSupported();

  const load = useCallback(async () => {
    const cached = cacheGet<{ notifications: Notification[] }>("/notifications");
    if (cached) {
      setItems(cached.notifications);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ notifications: Notification[] }>("/notifications");
      setItems(data.notifications);
      onChanged();
    } catch {
      setError("通知を取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [onChanged]);

  useEffect(() => {
    if (open) {
      setLoading(true);
      void load();
    }
  }, [open, load, version]);

  const loadPush = useCallback(async () => {
    if (!pushAvailable) return;
    setPushState("busy");
    setPushState(await refreshBrowserPush().catch((): PushUiState => "off"));
  }, [pushAvailable]);

  useEffect(() => {
    if (open) void loadPush();
  }, [open, loadPush]);

  async function togglePush() {
    setPushState("busy");
    try {
      if (pushState === "on") {
        await disableBrowserPush();
        setPushState("off");
      } else {
        // Notification.requestPermission はユーザー操作の中で呼ぶ必要がある。
        setPushState(await enableBrowserPush());
      }
    } catch {
      setPushState("off");
    }
  }

  async function markRead(id: string) {
    await api(`/notifications/${id}/read`, { method: "POST" });
    await load();
  }

  async function markAll() {
    await api("/notifications/read-all", { method: "POST" });
    await load();
  }

  async function openNotification(item: Notification) {
    const payload = item.payload as {
      taskId?: string;
      groupId?: string | null;
      url?: string;
    };
    if (!item.readAt) {
      // 移動を待たせない。失敗しても移動は続ける。
      void markRead(item.id).catch(() => undefined);
    }
    onClose();
    // コメント通知はサーバーが対象への URL を組み立てている。
    if (typeof payload.url === "string" && payload.url.startsWith("/")) {
      navigate(payload.url);
      return;
    }
    if (!payload.taskId) {
      navigate("/home");
      return;
    }
    let groupId = payload.groupId ?? null;
    if (!groupId) {
      try {
        const data = await api<{ tasks: Task[] }>("/tasks");
        groupId = data.tasks.find((task) => task.id === payload.taskId)?.groupId ?? null;
      } catch {
        // 補完できなければホームへ
      }
    }
    navigate(
      groupId
        ? `/groups/${groupId}?task=${encodeURIComponent(payload.taskId)}`
        : "/home",
    );
  }

  // 中身が無いときは面を作らない。空状態の Empty が自分の面を持つため、
  // 二重のガラス面にならないようにする。
  const listSurface =
    loading || items.length > 0
      ? {
          ...glassSurface,
          borderRadius: "var(--oc-radius-surface)",
          bgcolor: "background.paper",
          overflow: "hidden",
          p: 0.5,
        }
      : undefined;

  return (
    <Drawer anchor="right" open={open} onClose={onClose}>
      <Box sx={{ width: { xs: "100vw", sm: 380 }, p: 2 }}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}>
          <Typography sx={{ fontSize: 17, fontWeight: 700 }}>通知</Typography>
          <Stack direction="row" spacing={0.5}>
            <Button size="small" startIcon={<DoneAllIcon />} onClick={() => void markAll()}>
              すべて既読
            </Button>
            <IconButton size="small" onClick={onClose} aria-label="閉じる">
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>
        </Stack>
        {pushAvailable && (
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: "center", justifyContent: "space-between", py: 1.25 }}
          >
            <Stack>
              <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                <NotificationsActiveIcon sx={{ fontSize: 16, color: "text.secondary" }} />
                <Typography sx={{ fontSize: 13, fontWeight: 600 }}>ブラウザ通知</Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {pushState === "on"
                  ? "この端末に通知が届きます"
                  : pushState === "denied"
                    ? "ブラウザ設定で通知が拒否されています"
                    : pushState === "unconfigured"
                      ? "サーバーが未設定のため利用できません"
                      : "許可すると期限やお知らせを受け取れます"}
              </Typography>
            </Stack>
            {(pushState === "off" || pushState === "denied") && (
              <Button
                size="small"
                disabled={pushState === "denied"}
                onClick={() => void togglePush()}
              >
                有効にする
              </Button>
            )}
            {pushState === "on" && (
              <Button size="small" color="inherit" onClick={() => void togglePush()}>
                無効にする
              </Button>
            )}
          </Stack>
        )}
        {error && (
          <Typography variant="body2" color="error" sx={{ py: 2 }}>
            {error}
          </Typography>
        )}
        <Stack spacing={0.5} sx={listSurface}>
          {loading && (
            <Box sx={{ p: 1.25 }}>
              <ListSkeleton count={4} height={56} />
            </Box>
          )}
          {!loading &&
            items.map((item) => {
            const payload = item.payload as {
              title?: string;
              authorName?: string;
              preview?: string;
            };
            const title = payload.title;
            const commentPreview =
              payload.preview && payload.authorName
                ? `${payload.authorName}: ${payload.preview}`
                : payload.preview ?? null;
            return (
              <ButtonBase
                key={item.id}
                onClick={() => void openNotification(item)}
                sx={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  p: 1.25,
                  borderRadius: "var(--oc-radius-small)",
                  bgcolor: item.readAt ? "transparent" : "action.hover",
                  "&:hover": { bgcolor: "action.hover" },
                }}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
                    {typeLabels[item.type] ?? item.type}
                  </Typography>
                  {!item.readAt && <Chip size="small" label="新規" sx={{ height: 18, fontSize: 10 }} />}
                </Stack>
                {title && (
                  <Typography variant="body2" color="text.secondary">
                    {title}
                  </Typography>
                )}
                {commentPreview && (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", overflow: "hidden", textOverflow: "ellipsis" }}
                    noWrap
                  >
                    {commentPreview}
                  </Typography>
                )}
                <Stack direction="row" sx={{ justifyContent: "space-between", mt: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(item.createdAt).toLocaleString("ja-JP")}
                  </Typography>
                </Stack>
              </ButtonBase>
            );
          })}
        </Stack>
        {!loading && items.length === 0 && <Empty>通知はありません</Empty>}
      </Box>
    </Drawer>
  );
}
