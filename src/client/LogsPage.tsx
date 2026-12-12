import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { CommentTargetType } from "../shared/comments";
import type { Event as CalendarEvent, Minute } from "../shared/domain";
import { TEXT_LIMITS } from "../shared/limits";
import { api, cacheGet } from "./api";
import { CommentsDialog } from "./Comments";
import { DateTimeField } from "./DateTimeField";
import { LinkifyText } from "./LinkifyText";
import { ListSkeleton } from "./Loading";
import { formatDueWithWeekday } from "../shared/time";
import { Empty, PageHeader } from "./PageHeader";
import { toolbarField } from "./theme";
import { boxedInput, PropertyGrid } from "./PropertyGrid";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { TemplateBar } from "./Templates";
import type { MinuteTemplatePayload } from "../shared/templates";

const today = () => new Date().toISOString().slice(0, 10);

export function LogsPage({ version, groupId }: { version: number; groupId?: string | null }) {
  return (
    <Box>
      <PageHeader
        title="議事録"
        description="Notion の議事録リンクを登録して、概要と一緒に共有します"
      />
      <MinutesPanel version={version} groupId={groupId ?? null} />
    </Box>
  );
}

function MinutesPanel({ version, groupId }: { version: number; groupId: string | null }) {
  const [minutes, setMinutes] = useState<Minute[]>([]);
  const confirmDialog = useConfirm();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [commentTarget, setCommentTarget] = useState<{
    type: CommentTargetType;
    id: string;
    title: string;
  } | null>(null);
  const { can } = usePermissions();

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (groupId) params.set("groupId", groupId);
    if (q) params.set("q", q);
    try {
      const cachedMinutes = cacheGet<{ minutes: Minute[] }>(`/logs/minutes?${params}`);
      const cachedEvents = cacheGet<{ events: CalendarEvent[] }>(`/events?${params}`);
      if (cachedMinutes && cachedEvents) {
        setMinutes(cachedMinutes.minutes);
        setEvents(cachedEvents.events);
        setLoading(false);
      }
      const [minuteData, eventData] = await Promise.all([
        api<{ minutes: Minute[] }>(`/logs/minutes?${params}`),
        api<{ events: CalendarEvent[] }>(`/events?${params}`),
      ]);
      setMinutes(minuteData.minutes);
      setEvents(eventData.events);
      setError(null);
    } catch {
      setError("議事録を取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [q, groupId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function remove(minute: Minute) {
    if (!(await confirmDialog({ title: "この議事録を削除しますか", confirmLabel: "削除", danger: true }))) return;
    await api(`/logs/minutes/${minute.id}`, { method: "DELETE" });
    await load();
  }

  const eventNames = Object.fromEntries(events.map((event) => [event.id, event.title]));

  return (
    <Box>
      <Stack direction="row" spacing={1.5} sx={{ mb: 2, alignItems: "center" }}>
        <TextField
          size="small"
          placeholder="キーワードで絞り込む"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          sx={{ ...toolbarField, width: 240 }}
          slotProps={{ htmlInput: { "aria-label": "議事録をキーワードで絞り込む" } }}
        />
        <Box sx={{ flexGrow: 1 }} />
        {can("log.edit") && (
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => setOpen(true)}
            sx={{ height: 38 }}
          >
            議事録
          </Button>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={1.5}>
        {loading && <ListSkeleton count={3} height={110} />}
        {!loading &&
          minutes.map((minute) => (
            <Card key={minute.id} sx={{ p: 2 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{minute.title}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {formatDueWithWeekday(minute.heldAt)}
                  {minute.eventId ? ` / ${eventNames[minute.eventId] ?? "イベント"}` : ""}
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ mt: 1, whiteSpace: "pre-wrap", lineHeight: 1.7 }}
                >
                  <LinkifyText text={minute.bodyMarkdown} />
                </Typography>
                {minute.url && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<OpenInNewIcon />}
                    href={minute.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    sx={{ mt: 1 }}
                  >
                    Notion で開く
                  </Button>
                )}
              </Box>
              <Button
                size="small"
                aria-label="コメント"
                onClick={() =>
                  setCommentTarget({ type: "minute", id: minute.id, title: minute.title })
                }
                sx={{ color: "text.secondary", minWidth: 0 }}
              >
                <ForumOutlinedIcon fontSize="small" />
              </Button>
              {can("log.delete") && (
                <Button
                  size="small"
                  onClick={() => void remove(minute)}
                  sx={{ color: "text.secondary", minWidth: 0 }}
                >
                  <DeleteOutlinedIcon fontSize="small" />
                </Button>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && minutes.length === 0 && <Empty>議事録はまだありません</Empty>}
      </Stack>

      <CommentsDialog
        target={commentTarget}
        version={version}
        onClose={() => setCommentTarget(null)}
      />

      <MinuteDialog
        open={open}
        events={events}
        groupId={groupId}
        onClose={() => setOpen(false)}
        onSaved={async () => {
          setOpen(false);
          await load();
        }}
      />
    </Box>
  );
}

function MinuteDialog({
  open,
  events,
  groupId,
  onClose,
  onSaved,
}: {
  open: boolean;
  events: CalendarEvent[];
  groupId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [heldAt, setHeldAt] = useState(today());
  const [eventId, setEventId] = useState("");
  const [url, setUrl] = useState("");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle("");
      setHeldAt(today());
      setEventId("");
      setUrl("");
      setSummary("");
      setError(null);
    }
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/logs/minutes", {
        method: "POST",
        body: JSON.stringify({
          title,
          heldAt,
          eventId: eventId || null,
          url,
          bodyMarkdown: summary,
          groupId,
        }),
      });
      await onSaved();
    } catch {
      setError("保存できませんでした。Notion のリンクを確認してください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 600 }}>議事録を追加</DialogTitle>
      <Box component="form" onSubmit={submit}>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <TemplateBar
              groupId={groupId}
              kind="minute"
              buildPayload={() =>
                ({
                  title,
                  bodyMarkdown: summary,
                  url: url || null,
                }) satisfies MinuteTemplatePayload
              }
              onApply={(payload) => {
                const minute = payload as MinuteTemplatePayload;
                setTitle(minute.title);
                setSummary(minute.bodyMarkdown);
                if (minute.url) setUrl(minute.url);
              }}
            />
            <TextField
              label="タイトル"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              autoFocus
              fullWidth
            />
            <PropertyGrid
              cells={[
                {
                  content: (
                    <DateTimeField label="開催日" value={heldAt} onChange={setHeldAt} dateOnly quick required />
                  ),
                },
                {
                  content: (
                    <TextField
                      select
                      slotProps={{
                        select: { displayEmpty: true },
                        htmlInput: { "aria-label": "イベント" },
                      }}
                      value={eventId}
                      onChange={(event) => setEventId(event.target.value)}
                      sx={boxedInput}
                      fullWidth
                    >
                      <MenuItem value="">イベントなし</MenuItem>
                      {events.map((event) => (
                        <MenuItem key={event.id} value={event.id}>
                          {event.title}
                        </MenuItem>
                      ))}
                    </TextField>
                  ),
                },
              ]}
            />
            <TextField
              label="Notion リンク"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              type="url"
              required
              fullWidth
            />
            <TextField
              label="概要"
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              multiline
              minRows={4}
              fullWidth
              slotProps={{ htmlInput: { maxLength: TEXT_LIMITS.minuteBody } }}
              helperText={`${summary.length.toLocaleString()} / ${TEXT_LIMITS.minuteBody.toLocaleString()}`}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim() || !url.trim()}>
            保存
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
