import AddIcon from "@mui/icons-material/Add";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import TaskAltOutlinedIcon from "@mui/icons-material/TaskAltOutlined";
import {
  Alert,
  Box,
  Button,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  currentMonth,
  formatTime,
  monthGrid,
  monthLabel,
  monthRange,
  shiftMonth,
  type AgendaEvent,
  type AgendaResponse,
  type AgendaTask,
} from "../shared/calendar";
import { PRIORITY_LABELS, TASK_STATUS_LABELS } from "../shared/tasks";
import { weekdayJst } from "../shared/time";
import { api } from "./api";
import { EventDialog } from "./EventsPage";
import { Loading } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { usePermissions } from "./permissions";
import { glassSurface } from "./theme";
import { Segmented } from "./Segmented";

type ViewMode = "month" | "timeline";

type Item =
  | { kind: "event"; id: string; title: string; time: string; event: AgendaEvent }
  | { kind: "task"; id: string; title: string; time: string; task: AgendaTask };

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** グループの予定と期限タスクを月グリッド / タイムラインで見る。 */
export function CalendarPage({
  groupId,
  version,
  onOpenTask,
  onOpenEvent,
  onChanged,
}: {
  groupId: string;
  version: number;
  onOpenTask: (id: string) => void;
  onOpenEvent: () => void;
  onChanged?: () => void;
}) {
  const { can } = usePermissions();
  const [creating, setCreating] = useState<string | null>(null);
  const [cursor, setCursor] = useState(() => currentMonth());
  const [view, setView] = useState<ViewMode>("month");
  const [data, setData] = useState<AgendaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const weeks = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const { from, to } = monthRange(cursor.year, cursor.month);
  const gridFrom = weeks[0]?.[0]?.date ?? from;
  const gridTo = weeks[5]?.[6]?.date ?? to;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<AgendaResponse>(
        `/agenda?groupId=${encodeURIComponent(groupId)}&from=${gridFrom}&to=${gridTo}`,
      );
      setData(result);
      setError(null);
    } catch {
      setError("予定を取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [groupId, gridFrom, gridTo]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const byDate = useMemo(() => {
    const map = new Map<string, Item[]>();
    const push = (date: string, item: Item) => {
      const list = map.get(date) ?? [];
      list.push(item);
      map.set(date, list);
    };
    for (const event of data?.events ?? []) {
      push(event.startsAt.slice(0, 10), {
        kind: "event",
        id: event.id,
        title: event.title,
        time: formatTime(event.startsAt),
        event,
      });
    }
    for (const task of data?.tasks ?? []) {
      push(task.dueDate.slice(0, 10), {
        kind: "task",
        id: task.id,
        title: task.title,
        time: formatTime(task.dueDate) === "23:59" ? "期限" : formatTime(task.dueDate),
        task,
      });
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.time.localeCompare(b.time));
    }
    return map;
  }, [data]);

  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [selected, setSelected] = useState(() => today);
  const selectedDate = selected.slice(0, 10) >= gridFrom && selected.slice(0, 10) <= gridTo
    ? selected.slice(0, 10)
    : (weeks.find((week) => week.some((day) => day.date === today))?.find((day) => day.date === today)?.date ?? gridFrom);

  const open = (item: Item) => {
    if (item.kind === "task") onOpenTask(item.id);
    else onOpenEvent();
  };

  /** 月を移動したら、その月の 1 日を選択状態にする。 */
  const moveMonth = (delta: number) => {
    const next = shiftMonth(cursor.year, cursor.month, delta);
    setCursor(next);
    setSelected(`${next.year}-${String(next.month).padStart(2, "0")}-01`);
  };

  return (
    <Box>
      <PageHeader title="カレンダー" description="予定と期限を月とタイムラインで見ます" />
      <Stack
        direction="row"
        sx={{ alignItems: "center", flexWrap: "wrap", gap: 1, mb: 2 }}
      >
        <Typography component="h3" sx={{ fontSize: 18, fontWeight: 700, flexGrow: 1 }}>
          {monthLabel(cursor.year, cursor.month)}
        </Typography>
        <Segmented
          value={view}
          onChange={setView}
          ariaLabel="カレンダーの形式"
          items={[
            { value: "month", label: "月" },
            { value: "timeline", label: "タイムライン" },
          ]}
        />
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
          <IconButton
            size="small"
            aria-label="前の月"
            onClick={() => moveMonth(-1)}
          >
            <ChevronLeftIcon />
          </IconButton>
          <Button
            size="small"
            onClick={() => {
              setCursor(currentMonth());
              setSelected(today);
            }}
            sx={{ minWidth: 0 }}
          >
            今日
          </Button>
          <IconButton
            size="small"
            aria-label="次の月"
            onClick={() => moveMonth(1)}
          >
            <ChevronRightIcon />
          </IconButton>
        </Stack>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {loading && !data ? (
        <Loading label="予定を読み込み中..." />
      ) : view === "month" ? (
        <>
          <Box
            role="grid"
            aria-label={`${monthLabel(cursor.year, cursor.month)}の予定`}
            sx={{
              display: "grid",
              gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
              ...glassSurface,
              borderRadius: "var(--oc-radius-surface)",
              overflow: "hidden",
            }}
          >
            {WEEKDAYS.map((label, index) => (
              <Box
                key={label}
                sx={{
                  px: 1,
                  py: 0.75,
                  borderRight: "1px solid",
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  bgcolor: "action.hover",
                  textAlign: "center",
                }}
              >
                <Typography
                  variant="caption"
                  sx={{
                    // 赤は破壊的操作だけの色。週末は字重で示し、色は補助文字に揃える
                    // (text.secondary はガラス面で 4.27:1 まで落ちるため一段濃い変数を使う)。
                    fontWeight: index === 0 || index === 6 ? 800 : 600,
                    color: "var(--oc-text-quiet)",
                  }}
                >
                  {label}
                </Typography>
              </Box>
            ))}
            {weeks.flat().map((day) => {
              const items = byDate.get(day.date) ?? [];
              const isToday = day.date === today;
              const isSelected = day.date === selectedDate;
              return (
                <Box
                  key={day.date}
                  role="gridcell"
                  tabIndex={0}
                  aria-label={`${day.day}日 ${items.length}件${isSelected ? " 選択中" : ""}`}
                  onClick={() => setSelected(day.date)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setSelected(day.date);
                  }}
                  sx={{
                    minHeight: 92,
                    px: 0.75,
                    py: 0.5,
                    borderRight: "1px solid",
                    borderBottom: "1px solid",
                    borderColor: "divider",
                    cursor: "pointer",
                    opacity: day.inMonth ? 1 : 0.45,
                    bgcolor: isSelected ? "action.selected" : "background.paper",
                    outline: isToday ? "2px solid" : "none",
                    outlineColor: "primary.main",
                    outlineOffset: "-2px",
                    "&:hover": { bgcolor: isSelected ? "action.selected" : "action.hover" },
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: isToday || day.weekday === 0 || day.weekday === 6 ? 800 : 600,
                      color: "text.primary",
                    }}
                  >
                    {day.day}
                  </Typography>
                  {/* 390px では 1 セル約 27px しか残らず、チップの文字は読めない。
                      狭い面では点だけを並べ、中身は下の日別リストで読ませる。 */}
                  <Stack
                    direction={{ xs: "row", sm: "column" }}
                    spacing={0.25}
                    sx={{ mt: 0.25, flexWrap: "wrap", gap: 0.25 }}
                  >
                    {items.slice(0, 2).map((item) => (
                      <Box
                        key={`${item.kind}-${item.id}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          open(item);
                        }}
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          gap: 0.4,
                          px: { xs: 0, sm: 0.75 },
                          py: 0.15,
                          minWidth: { xs: 8, sm: 0 },
                          height: { xs: 8, sm: "auto" },
                          borderRadius: "var(--oc-radius-control)",
                          bgcolor: item.kind === "event" ? "action.selected" : "action.hover",
                        }}
                      >
                        <Typography
                          variant="caption"
                          noWrap
                          sx={{ display: { xs: "none", sm: "block" }, fontSize: 10.5, lineHeight: 1.35 }}
                        >
                          {item.time !== "期限" && item.time ? `${item.time} ` : ""}
                          {item.title}
                        </Typography>
                      </Box>
                    ))}
                    {items.length > 2 && (
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                        +{items.length - 2}
                      </Typography>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Box>

          <Box sx={{ mt: 3 }}>
            <DayHeading
              date={selectedDate}
              suffix=" の予定"
              onAdd={can("event.create") ? () => setCreating(selectedDate) : undefined}
            />
            <DayList items={byDate.get(selectedDate) ?? []} onOpen={open} />
          </Box>
        </>
      ) : (
        <Timeline
          byDate={byDate}
          from={gridFrom}
          to={gridTo}
          onOpen={open}
          onAdd={can("event.create") ? (date) => setCreating(date) : undefined}
        />
      )}
      <EventDialog
        editing={creating ? { mode: "create" } : null}
        groupId={groupId}
        defaultStartsAt={creating ? `${creating}T10:00` : undefined}
        onClose={() => setCreating(null)}
        onSaved={async () => {
          setCreating(null);
          await load();
          onChanged?.();
        }}
      />
    </Box>
  );
}

/** 日 (または月内の選択日) の見出し。予定を足せる場所では右に追加ボタンを置く。 */
function DayHeading({
  date,
  suffix,
  onAdd,
}: {
  date: string;
  suffix?: string;
  onAdd?: () => void;
}) {
  return (
    <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1 }}>
      <Typography sx={{ fontSize: 15, fontWeight: 700, flexGrow: 1, minWidth: 0 }}>
        {date.replaceAll("-", "/")} ({weekdayJst(date)}){suffix}
      </Typography>
      {onAdd && (
        <Button
          size="small"
          startIcon={<AddIcon sx={{ fontSize: 16 }} />}
          onClick={onAdd}
          sx={{ flexShrink: 0 }}
        >
          予定を追加
        </Button>
      )}
    </Stack>
  );
}

function DayList({ items, onOpen }: { items: Item[]; onOpen: (item: Item) => void }) {
  if (items.length === 0) return <Empty>この日の予定はありません</Empty>;
  return (
    <Stack spacing={0.5}>
      {items.map((item) => (
        <ItemRow key={`${item.kind}-${item.id}`} item={item} onOpen={onOpen} />
      ))}
    </Stack>
  );
}

function Timeline({
  byDate,
  from,
  to,
  onOpen,
  onAdd,
}: {
  byDate: Map<string, Item[]>;
  from: string;
  to: string;
  onOpen: (item: Item) => void;
  onAdd?: (date: string) => void;
}) {
  const dates = [...byDate.keys()].filter((date) => date >= from && date <= to).sort();
  if (dates.length === 0) return <Empty>この期間の予定はありません</Empty>;
  return (
    <Stack spacing={2.5}>
      {dates.map((date) => (
        <Box key={date}>
          <DayHeading date={date} onAdd={onAdd ? () => onAdd(date) : undefined} />
          <DayList items={byDate.get(date) ?? []} onOpen={onOpen} />
        </Box>
      ))}
    </Stack>
  );
}

function ItemRow({ item, onOpen }: { item: Item; onOpen: (item: Item) => void }) {
  const event = item.kind === "event";
  return (
    <Box
      onClick={() => onOpen(item)}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        px: 1.25,
        py: 0.9,
        border: "1px solid",
        borderColor: "divider",
        cursor: "pointer",
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      {event ? (
        <EventOutlinedIcon sx={{ fontSize: 18, color: "info.main" }} />
      ) : (
        <TaskAltOutlinedIcon sx={{ fontSize: 18, color: "primary.main" }} />
      )}
      <Typography variant="caption" color="text.secondary" sx={{ width: 42, flexShrink: 0 }}>
        {item.time}
      </Typography>
      <Typography sx={{ fontSize: 14, flexGrow: 1, minWidth: 0 }} noWrap>
        {item.title}
      </Typography>
      <Typography variant="caption" color="text.secondary" noWrap>
        {event
          ? `${item.event.attending} 名参加${item.event.myStatus ? "" : " / 未回答"}`
          : `${TASK_STATUS_LABELS[item.task.status]} · ${PRIORITY_LABELS[item.task.priority]}`}
      </Typography>
    </Box>
  );
}
