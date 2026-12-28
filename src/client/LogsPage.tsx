import AddIcon from "@mui/icons-material/Add";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import RestoreOutlinedIcon from "@mui/icons-material/RestoreOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { CommentTargetType } from "../shared/comments";
import type { Event as CalendarEvent, MemberSummary, Minute } from "../shared/domain";
import type {
  ExtractedDecisionCandidate,
  ExtractedTaskCandidate,
  MinuteExtraction,
} from "../shared/minute-extract";
import { TEXT_LIMITS } from "../shared/limits";
import { api, cacheGet } from "./api";
import { CommentsDialog } from "./Comments";
import { describeError } from "./errors";
import { useDirtyClose } from "./useDirtyClose";
import { DateTimeField } from "./DateTimeField";
import { LinkifyText } from "./LinkifyText";
import { ListSkeleton } from "./Loading";
import { formatDueWithWeekday } from "../shared/time";
import { Empty, PageHeader } from "./PageHeader";
import { controlHeight, toolbarField } from "./theme";
import { boxedInput, PropertyGrid } from "./PropertyGrid";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { TemplateBar } from "./Templates";
import type { MinuteTemplatePayload } from "../shared/templates";

const today = () => new Date().toISOString().slice(0, 10);

export function LogsPage({
  version,
  groupId,
  aiFeaturesEnabled,
  onOpenHistory,
}: {
  version: number;
  groupId?: string | null;
  /** AI による議事録抽出のオプトイン。オフのときは抽出ボタンを無効化する。 */
  aiFeaturesEnabled?: boolean;
  /** この項目の履歴を開く (グループの manage だけに渡される)。 */
  onOpenHistory?: (entityType: string, entityId: string) => void;
}) {
  return (
    <Box>
      <PageHeader
        title="議事録"
        description="会議の記録を残します。概要はこの場で書けて、Notion のリンクは任意です"
      />
      <MinutesPanel
        version={version}
        groupId={groupId ?? null}
        aiFeaturesEnabled={aiFeaturesEnabled ?? false}
        onOpenHistory={onOpenHistory}
      />
    </Box>
  );
}

function MinutesPanel({
  version,
  groupId,
  aiFeaturesEnabled,
  onOpenHistory,
}: {
  version: number;
  groupId: string | null;
  aiFeaturesEnabled: boolean;
  onOpenHistory?: (entityType: string, entityId: string) => void;
}) {
  const [minutes, setMinutes] = useState<Minute[]>([]);
  const confirmDialog = useConfirm();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [commentTarget, setCommentTarget] = useState<{
    type: CommentTargetType;
    id: string;
    title: string;
  } | null>(null);
  const [extractTarget, setExtractTarget] = useState<Minute | null>(null);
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
    const accepted = await confirmDialog({
      title: `「${minute.title}」を削除しますか`,
      message: "削除しても、履歴から戻せます (管理メンバー)。",
      confirmLabel: "削除",
      danger: true,
    });
    if (!accepted) return;
    setRemoving(minute.id);
    try {
      await api(`/logs/minutes/${minute.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(describeError(err, "削除できませんでした"));
    } finally {
      setRemoving(null);
    }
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
            sx={{ height: controlHeight }}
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
                  sx={{ mt: 1, whiteSpace: "pre-wrap", lineHeight: 1.7, maxWidth: 760 }}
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
              {onOpenHistory && (
                <Button
                  size="small"
                  aria-label={`${minute.title} の履歴`}
                  onClick={() => onOpenHistory("minute", minute.id)}
                  sx={{ color: "text.secondary", minWidth: 0 }}
                >
                  <Tooltip title="履歴">
                    <RestoreOutlinedIcon fontSize="small" />
                  </Tooltip>
                </Button>
              )}
              {can("minute.extract") && (
                <Button
                  size="small"
                  aria-label={`${minute.title} から決定事項・タスクを抽出`}
                  disabled={!aiFeaturesEnabled}
                  onClick={() => setExtractTarget(minute)}
                  sx={{ color: "text.secondary", minWidth: 0 }}
                >
                  <Tooltip
                    title={
                      aiFeaturesEnabled
                        ? "決定事項・タスクを抽出"
                        : "AI議事録抽出はオフです (マイ設定でオンにできます)"
                    }
                  >
                    <AutoAwesomeOutlinedIcon fontSize="small" />
                  </Tooltip>
                </Button>
              )}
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
                  aria-label={`${minute.title} を削除`}
                  disabled={removing === minute.id}
                  onClick={() => void remove(minute)}
                  sx={{ color: "text.secondary", minWidth: 0 }}
                >
                  <DeleteOutlinedIcon fontSize="small" />
                </Button>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && minutes.length === 0 && (
          <Empty>
            議事録はまだありません
            <Box component="span" sx={{ display: "block", mt: 0.5, fontSize: 12 }}>
              話し合いの記録を残しておけば、決定や宿題を後から見返せます。
            </Box>
          </Empty>
        )}
      </Stack>

      <CommentsDialog
        target={commentTarget}
        version={version}
        onClose={() => setCommentTarget(null)}
      />

      <MinuteExtractDialog
        minute={extractTarget}
        onClose={() => setExtractTarget(null)}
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
  // 何か書いてあれば、閉じる前に確認する (背景タップ・Esc で書きかけが消えない)。
  const dirty = Boolean(title.trim() || summary.trim() || url.trim());
  const handleClose = useDirtyClose(dirty, onClose);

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
          url: url.trim() || null,
          bodyMarkdown: summary,
          groupId,
        }),
      });
      await onSaved();
    } catch (err) {
      setError(describeError(err, "保存できませんでした。通信を確認してください。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={handleClose} fullWidth maxWidth="sm">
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
              label="Notion リンク (任意)"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              type="url"
              fullWidth
              helperText="外部にまとめがある場合だけ。空でも保存できます"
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
          <Button onClick={() => void handleClose()} sx={{ color: "text.secondary" }}>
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

type EditableDecision = { selected: boolean; title: string; body: string };
type EditableTask = {
  selected: boolean;
  title: string;
  description: string;
  assigneeIds: string[];
  /** JST の日付のみ (YYYY-MM-DD)。なしは空文字。 */
  dueDate: string;
};

/**
 * 議事録から抽出した決定事項・タスク候補を人が確認・編集してから登録するダイアログ。
 * ここでは自動登録せず、登録ボタンが押された候補だけを既存の POST /api/decisions と
 * POST /api/tasks に送る (サーバー側でも権限を検査する)。
 */
function MinuteExtractDialog({
  minute,
  onClose,
}: {
  minute: Minute | null;
  onClose: () => void;
}) {
  const open = minute !== null;
  const [loading, setLoading] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<MinuteExtraction["source"] | null>(null);
  const [decisions, setDecisions] = useState<EditableDecision[]>([]);
  const [tasks, setTasks] = useState<EditableTask[]>([]);
  const [members, setMembers] = useState<MemberSummary[]>([]);

  useEffect(() => {
    if (!open || !minute) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSource(null);
    setDecisions([]);
    setTasks([]);
    setMembers([]);
    const gid = minute.groupId ?? "";
    Promise.all([
      api<{ members: MemberSummary[] }>(
        `/members${gid ? `?groupId=${encodeURIComponent(gid)}` : ""}`,
      ).catch(() => ({ members: [] as MemberSummary[] })),
      api<MinuteExtraction & { minuteId: string; groupId: string | null }>(
        `/logs/minutes/${minute.id}/extract`,
        { method: "POST" },
      ),
    ])
      .then(([memberData, extraction]) => {
        if (cancelled) return;
        setMembers(memberData.members);
        setSource(extraction.source);
        setDecisions(
          extraction.decisions.map((d: ExtractedDecisionCandidate) => ({
            selected: true,
            title: d.title,
            body: d.body,
          })),
        );
        setTasks(
          extraction.tasks.map((t: ExtractedTaskCandidate) => ({
            selected: true,
            title: t.title,
            description: t.description,
            assigneeIds: t.assigneeIds,
            dueDate: t.dueDate ?? "",
          })),
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError(describeError(err, "抽出できませんでした"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, minute]);

  const selectedCount =
    decisions.filter((d) => d.selected && d.title.trim()).length +
    tasks.filter((t) => t.selected && t.title.trim()).length;

  async function register() {
    if (!minute?.groupId) return;
    setRegistering(true);
    setError(null);
    const groupId = minute.groupId;
    try {
      for (const decision of decisions) {
        if (!decision.selected || !decision.title.trim()) continue;
        await api("/decisions", {
          method: "POST",
          body: JSON.stringify({
            title: decision.title.trim(),
            body: decision.body,
            decidedAt: minute.heldAt.slice(0, 10),
            pinned: false,
            labels: [],
            groupId,
          }),
        });
      }
      for (const task of tasks) {
        if (!task.selected || !task.title.trim()) continue;
        await api("/tasks", {
          method: "POST",
          body: JSON.stringify({
            title: task.title.trim(),
            description: task.description || null,
            priority: "medium",
            status: "todo",
            dueDate: task.dueDate || null,
            assigneeIds: task.assigneeIds,
            assigneeSelectors: [],
            labels: [],
            recurrence: "none",
            recurrenceUntil: null,
            groupId,
          }),
        });
      }
      onClose();
    } catch (err) {
      setError(describeError(err, "登録できませんでした。権限を確認してください。"));
    } finally {
      setRegistering(false);
    }
  }

  return (
    <Dialog open={open} onClose={registering ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 600 }}>
        決定事項・タスクの抽出{minute ? ` — ${minute.title}` : ""}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {source === "keyword" && (
            <Alert severity="info">
              AI が利用できないためキーワードで候補を出しました。登録前に内容をよく確認してください。
            </Alert>
          )}
          {loading && <Typography variant="body2">議事録から抽出しています...</Typography>}
          {!loading && decisions.length === 0 && tasks.length === 0 && !error && (
            <Typography variant="body2" color="text.secondary">
              登録できそうな決定事項・タスクは見つかりませんでした。
            </Typography>
          )}
          {decisions.length > 0 && (
            <Box>
              <Typography sx={{ fontWeight: 600, mb: 1 }}>
                決定事項の候補 ({decisions.length})
              </Typography>
              <Stack spacing={1}>
                {decisions.map((decision, index) => (
                  <Stack key={index} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    <Checkbox
                      size="small"
                      checked={decision.selected}
                      onChange={(event) =>
                        setDecisions((prev) =>
                          prev.map((d, i) =>
                            i === index ? { ...d, selected: event.target.checked } : d,
                          ),
                        )
                      }
                      slotProps={{ input: { "aria-label": `決定事項候補 ${index + 1} を登録対象にする` } }}
                    />
                    <TextField
                      size="small"
                      fullWidth
                      value={decision.title}
                      onChange={(event) =>
                        setDecisions((prev) =>
                          prev.map((d, i) =>
                            i === index ? { ...d, title: event.target.value } : d,
                          ),
                        )
                      }
                      slotProps={{ htmlInput: { "aria-label": `決定事項候補 ${index + 1} のタイトル` } }}
                    />
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
          {tasks.length > 0 && (
            <Box>
              <Typography sx={{ fontWeight: 600, mb: 1 }}>タスクの候補 ({tasks.length})</Typography>
              <Stack spacing={2}>
                {tasks.map((task, index) => (
                  <Box
                    key={index}
                    sx={{ border: "1px solid", borderColor: "divider", borderRadius: "var(--oc-radius-surface)", p: 1.5 }}
                  >
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Checkbox
                        size="small"
                        checked={task.selected}
                        onChange={(event) =>
                          setTasks((prev) =>
                            prev.map((t, i) =>
                              i === index ? { ...t, selected: event.target.checked } : t,
                            ),
                          )
                        }
                        slotProps={{ input: { "aria-label": `タスク候補 ${index + 1} を登録対象にする` } }}
                      />
                      <TextField
                        size="small"
                        fullWidth
                        label="タスク"
                        value={task.title}
                        onChange={(event) =>
                          setTasks((prev) =>
                            prev.map((t, i) =>
                              i === index ? { ...t, title: event.target.value } : t,
                            ),
                          )
                        }
                        slotProps={{ htmlInput: { "aria-label": `タスク候補 ${index + 1} のタイトル` } }}
                      />
                    </Stack>
                    <Stack direction="row" spacing={2} sx={{ mt: 1, flexWrap: "wrap" }}>
                      <Box>
                        <Typography variant="caption" color="text.secondary">
                          担当
                        </Typography>
                        <FormGroup row>
                          {members.map((member) => (
                            <FormControlLabel
                              key={member.id}
                              sx={{ ml: 0 }}
                              control={
                                <Checkbox
                                  size="small"
                                  checked={task.assigneeIds.includes(member.id)}
                                  onChange={(event) =>
                                    setTasks((prev) =>
                                      prev.map((t, i) =>
                                        i === index
                                          ? {
                                              ...t,
                                              assigneeIds: event.target.checked
                                                ? [...t.assigneeIds, member.id]
                                                : t.assigneeIds.filter((id) => id !== member.id),
                                            }
                                          : t,
                                      ),
                                    )
                                  }
                                />
                              }
                              label={member.name}
                            />
                          ))}
                        </FormGroup>
                      </Box>
                      <DateTimeField
                        label="期限"
                        value={task.dueDate}
                        onChange={(value) =>
                          setTasks((prev) =>
                            prev.map((t, i) => (i === index ? { ...t, dueDate: value } : t)),
                          )
                        }
                        dateOnly
                        quick
                      />
                    </Stack>
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={registering} sx={{ color: "text.secondary" }}>
          閉じる
        </Button>
        <Button
          variant="contained"
          onClick={() => void register()}
          disabled={registering || loading || selectedCount === 0}
        >
          {registering ? "登録中..." : `選択した ${selectedCount} 件を登録`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
