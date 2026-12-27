import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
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
import {
  ATTENDANCE_LABELS,
  ATTENDANCE_STATUSES,
  type Attendance,
  type AttendanceStatus,
  type Event as CalendarEvent,
  type MemberSummary,
} from "../shared/domain";
import { formatDueWithWeekday, nowJst } from "../shared/time";
import { api, cacheGet } from "./api";
import { DateTimeField } from "./DateTimeField";
import { LinkifyText } from "./LinkifyText";
import { LabelChips, LabelEditor } from "./Labels";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { PropertyGrid } from "./PropertyGrid";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { controlHeight } from "./theme";

export type EventEditing = { mode: "create" } | { mode: "edit"; event: CalendarEvent } | null;

const formatDateTime = (value: string) => formatDueWithWeekday(value);

export function EventsPage({
  version,
  userId,
  groupId,
}: {
  version: number;
  userId: string;
  groupId?: string | null;
}) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const confirmDialog = useConfirm();
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<EventEditing>(null);
  const { can } = usePermissions();
  const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : "";

  const load = useCallback(async () => {
    const cachedEvents = cacheGet<{ events: CalendarEvent[]; attendance: Attendance[] }>(
      `/events${query}`,
    );
    const cachedMembers = cacheGet<{ members: MemberSummary[] }>("/members");
    if (cachedEvents && cachedMembers) {
      setEvents(cachedEvents.events);
      setAttendance(cachedEvents.attendance);
      setMembers(cachedMembers.members);
      setError(null);
      setLoading(false);
    }
    try {
      const [eventData, memberData] = await Promise.all([
        api<{ events: CalendarEvent[]; attendance: Attendance[] }>(`/events${query}`),
        api<{ members: MemberSummary[] }>("/members"),
      ]);
      setEvents(eventData.events);
      setAttendance(eventData.attendance);
      setMembers(memberData.members);
      setError(null);
    } catch {
      setError("イベントを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function answer(eventId: string, status: AttendanceStatus) {
    try {
      await api(`/events/${eventId}/attendance`, {
        method: "PUT",
        body: JSON.stringify({ status, comment: null }),
      });
      await load();
    } catch {
      setError("回答を保存できませんでした");
    }
  }

  async function remove(event: CalendarEvent) {
    if (!(await confirmDialog({ title: "このイベントを削除しますか", confirmLabel: "削除", danger: true }))) return;
    await api(`/events/${event.id}`, { method: "DELETE" });
    await load();
  }

  const names = Object.fromEntries(members.map((member) => [member.id, member.name]));

  const now = nowJst();
  const isPast = (event: CalendarEvent) => (event.endsAt ?? event.startsAt).slice(0, 16) < now;
  const upcoming = events.filter((event) => !isPast(event));
  const past = events.filter(isPast);

  const renderEvent = (event: CalendarEvent) => {
    const answers = attendance.filter((row) => row.eventId === event.id);
    const mine = answers.find((row) => row.userId === userId);
    const count = (status: AttendanceStatus) =>
      answers.filter((row) => row.status === status).length;

    return (
      <Card
        key={event.id}
        title="ダブルクリックで編集"
        onDoubleClick={(target) => {
          if (!can("event.edit")) return;
          if ((target.target as HTMLElement).closest("button")) return;
          setEditing({ mode: "edit", event });
        }}
        sx={{ p: 2 }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{event.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {formatDateTime(event.startsAt)}
              {event.endsAt ? ` - ${formatDateTime(event.endsAt)}` : ""}
              {event.location ? ` @ ${event.location}` : ""}
            </Typography>
            {event.description && (
              <Typography
                variant="body2"
                sx={{ mt: 1, whiteSpace: "pre-wrap", lineHeight: 1.7 }}
              >
                <LinkifyText text={event.description} />
              </Typography>
            )}
            {event.labels.length > 0 && (
              <Box sx={{ mt: 1 }}>
                <LabelChips labels={event.labels} />
              </Box>
            )}

            <Stack direction="row" sx={{ mt: 1.5, flexWrap: "wrap", gap: 0.5 }}>
              {ATTENDANCE_STATUSES.map((status) => (
                <Typography key={status} variant="caption" color="text.secondary">
                  {ATTENDANCE_LABELS[status]} {count(status)}人
                </Typography>
              ))}
            </Stack>

            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 1, lineHeight: 1.8 }}
            >
              {answers
                .map(
                  (row) =>
                    `${names[row.userId] ?? "不明"}: ${ATTENDANCE_LABELS[row.status]}`,
                )
                .join(" / ") || "まだ回答はありません"}
            </Typography>
          </Box>

          {can("event.edit") && (
            <IconButton
              size="small"
              aria-label="編集"
              onClick={() => setEditing({ mode: "edit", event })}
            >
              <EditOutlinedIcon fontSize="small" />
            </IconButton>
          )}
          {can("event.delete") && (
            <IconButton
              size="small"
              aria-label="削除"
              onClick={() => void remove(event)}
              sx={{ color: "text.secondary" }}
            >
              <DeleteOutlinedIcon fontSize="small" />
            </IconButton>
          )}
        </Stack>

        {can("event.attend") && (
          <ButtonGroup size="small" sx={{ mt: 1.5 }}>
            {ATTENDANCE_STATUSES.map((status) => (
              <Button
                key={status}
                variant={mine?.status === status ? "contained" : "outlined"}
                onClick={() => void answer(event.id, status)}
              >
                {ATTENDANCE_LABELS[status]}
              </Button>
            ))}
          </ButtonGroup>
        )}
      </Card>
    );
  };

  return (
    <Box>
      <PageHeader
        title="出欠"
        description="イベントを作成し、出席・欠席・未定を回答します"
        action={
          can("event.create") ? (
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => setEditing({ mode: "create" })}
              sx={{ height: controlHeight }}
            >
              イベント
            </Button>
          ) : undefined
        }
      />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={2}>
        {loading && <ListSkeleton count={3} height={120} />}
        {!loading && upcoming.map(renderEvent)}
        {!loading && events.length === 0 && (
          <Empty>
            イベントはまだありません
            <Box component="span" sx={{ display: "block", mt: 0.5, fontSize: 12 }}>
              予定と出欠をここにまとめておけば、参加状況をひと目で確認できます。
            </Box>
          </Empty>
        )}

        {!loading && past.length > 0 && (
          <Box sx={{ pt: 2, opacity: 0.75 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 600, color: "text.secondary" }}>
              過去のイベント
            </Typography>
            <Stack spacing={2} sx={{ mt: 2 }}>
              {past.map(renderEvent)}
            </Stack>
          </Box>
        )}
      </Stack>

      <EventDialog
        editing={editing}
        groupId={groupId ?? null}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load();
        }}
      />
    </Box>
  );
}

export function EventDialog({
  editing,
  groupId,
  defaultStartsAt,
  onClose,
  onSaved,
}: {
  editing: EventEditing;
  groupId: string | null;
  /** 新規作成時に開始日時として入れておく値 (JST の YYYY-MM-DDTHH:mm)。 */
  defaultStartsAt?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const current = editing?.mode === "edit" ? editing.event : null;
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    setTitle(current?.title ?? "");
    setStartsAt(current?.startsAt.slice(0, 16) ?? defaultStartsAt ?? "");
    setEndsAt(current?.endsAt?.slice(0, 16) ?? "");
    setLocation(current?.location ?? "");
    setDescription(current?.description ?? "");
    setLabels(current?.labels ?? []);
    setError(null);
  }, [editing, current, defaultStartsAt]);

  /** 終了の日付を開始と同じ日に設定したとき、時刻が未指定 (23:59) なら開始の時刻を引き継ぐ。 */
  function changeEndsAt(next: string) {
    const start = startsAt.length >= 16 ? startsAt : "";
    const previousDay = endsAt.slice(0, 10);
    const nextDay = next.slice(0, 10);
    if (
      start &&
      next &&
      nextDay !== previousDay &&
      nextDay === start.slice(0, 10) &&
      next.slice(11, 16) === "23:59"
    ) {
      setEndsAt(`${nextDay}T${start.slice(11, 16)}`);
      return;
    }
    setEndsAt(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const payload = JSON.stringify({
      title,
      startsAt,
      endsAt: endsAt || null,
      location: location || null,
      description: description || null,
      labels,
      ...(current ? {} : { groupId }),
    });
    try {
      if (current) {
        await api(`/events/${current.id}`, { method: "PATCH", body: payload });
      } else {
        await api("/events", { method: "POST", body: payload });
      }
      await onSaved();
    } catch {
      setError("保存できませんでした。日時を確認してください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!editing} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 600 }}>{current ? "イベントを編集" : "イベントを追加"}</DialogTitle>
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
            <PropertyGrid
              cells={[
                {
                  span: 2,
                  content: (
                    <DateTimeField label="開始" value={startsAt} onChange={setStartsAt} quick required />
                  ),
                },
                {
                  span: 2,
                  content: (
                    <DateTimeField label="終了" value={endsAt} onChange={changeEndsAt} />
                  ),
                },
              ]}
            />
            <TextField
              label="場所"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              fullWidth
            />
            <TextField
              label="詳細"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              multiline
              minRows={3}
              fullWidth
            />
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                ラベル
              </Typography>
              <LabelEditor
                value={labels}
                onChange={setLabels}
                suggestText={() => `${title} ${description} ${location}`}
              />
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim() || !startsAt}>
            保存
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
