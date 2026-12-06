import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { News } from "../../shared/domain";
import { TEXT_LIMITS } from "../../shared/limits";
import { api, cacheGet } from "../api";
import { ListSkeleton } from "../Loading";
import { MarkdownEditor } from "../MarkdownEditor";
import { Empty } from "../PageHeader";
import { useConfirm } from "../confirm";

type Editing = { mode: "create" } | { mode: "edit"; item: News } | null;

/**
 * お知らせの一覧と編集。/home に埋め込んで使う。
 * 投稿・編集・削除は owner (運営) だけができる。
 */
export function NewsSection({ isOwner }: { isOwner: boolean }) {
  const [items, setItems] = useState<News[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Editing>(null);

  const load = useCallback(async () => {
    const cached = cacheGet<{ news: News[] }>("/news");
    if (cached) {
      setItems(cached.news);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ news: News[] }>("/news");
      setItems(data.news);
      setError(null);
    } catch {
      setError("お知らせを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(item: News) {
    if (!(await confirmDialog({ title: "このお知らせを削除しますか", confirmLabel: "削除", danger: true }))) return;
    await api(`/news/${item.id}`, { method: "DELETE" });
    await load();
  }

  return (
    <Box>
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          mx: { xs: -2, md: -4 },
          px: { xs: 2, md: 4 },
          mb: 1.5,
          pb: 1,
          gap: 1,
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Typography variant="h6">お知らせ</Typography>
        <Box sx={{ flexGrow: 1 }} />
        {isOwner && (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={() => setEditing({ mode: "create" })}
            sx={{ height: 34 }}
          >
            お知らせ
          </Button>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={0}>
        {loading && (
          <Box sx={{ p: 2, borderBottom: "1px solid", borderColor: "divider" }}>
            <ListSkeleton count={2} height={72} />
          </Box>
        )}
        {!loading &&
          items.map((item, index) => (
            <Card
            key={item.id}
            sx={{
              p: 2,
              border: 0,
              borderBottom: "1px solid",
              borderColor: "divider",
              animation: `ocFadeUp 320ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(index, 8) * 40}ms backwards`,
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Stack direction="row" sx={{ alignItems: "baseline", flexWrap: "wrap", gap: 1 }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{item.title}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(item.createdAt).toLocaleString("ja-JP")}
                  </Typography>
                </Stack>
                {item.body && (
                  <Typography variant="body2" sx={{ mt: 1, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>
                    {item.body}
                  </Typography>
                )}
              </Box>
              {isOwner && (
                <IconButton size="small" aria-label="編集" onClick={() => setEditing({ mode: "edit", item })}>
                  <EditOutlinedIcon fontSize="small" />
                </IconButton>
              )}
              {isOwner && (
                <IconButton
                  size="small"
                  aria-label="削除"
                  onClick={() => void remove(item)}
                  sx={{ color: "text.secondary" }}
                >
                  <DeleteOutlinedIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && items.length === 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Empty>お知らせはまだありません</Empty>
          </Box>
        )}
      </Stack>

      <AnnouncementDialog
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load();
        }}
      />
    </Box>
  );
}

function AnnouncementDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const current = editing?.mode === "edit" ? editing.item : null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    setTitle(current?.title ?? "");
    setBody(current?.body ?? "");
    setError(null);
  }, [editing, current]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const payload = JSON.stringify({ title, body });
    try {
      if (current) await api(`/news/${current.id}`, { method: "PATCH", body: payload });
      else await api("/news", { method: "POST", body: payload });
      await onSaved();
    } catch {
      setError("保存できませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!editing} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 600 }}>
        {current ? "お知らせを編集" : "お知らせを追加"}
      </DialogTitle>
      <Box component="form" onSubmit={submit}>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label="タイトル"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              autoFocus
              fullWidth
            />
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                本文
              </Typography>
              <MarkdownEditor
                value={body}
                onChange={setBody}
                minHeight={240}
                maxLength={TEXT_LIMITS.newsBody}
              />
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim()}>
            保存
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
