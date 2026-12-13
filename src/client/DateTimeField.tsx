import { useState } from "react";
import AccessTimeIcon from "@mui/icons-material/AccessTimeOutlined";
import CalendarTodayIcon from "@mui/icons-material/CalendarToday";
import CloseIcon from "@mui/icons-material/Close";
import { Box, Chip, IconButton, InputAdornment, Stack, TextField, Typography } from "@mui/material";
import { formatDueWithWeekday, quickDue } from "../shared/time";
import { boxedInput } from "./PropertyGrid";

const QUICK_OPTIONS = [
  ["today", "今日"],
  ["tomorrow", "明日"],
  ["weekend", "今週末"],
  ["nextweek", "来週"],
] as const;

/** 値から時刻部分を取り出す。時刻なし (23:59 は日付のみ扱い) は空。 */
function timePart(value: string): string {
  const time = value.length > 10 ? value.slice(11, 16) : "";
  return time === "23:59" ? "" : time;
}

function ClearAdornment({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <InputAdornment position="end">
      <IconButton
        size="small"
        aria-label={`${label}をクリア`}
        onClick={onClear}
        sx={{ mr: -1, color: "error.main" }}
      >
        <CloseIcon sx={{ fontSize: 16 }} />
      </IconButton>
    </InputAdornment>
  );
}

/**
 * クイック候補の見た目。Chip の既定 (22px) は指では押しづらいので、
 * 1 行の高さ (38px) に近い 36px まで広げ、タッチ端末では 40px にする。
 */
const quickChip = {
  height: 36,
  "& .MuiChip-label": { px: 1.5, fontSize: 13 },
  "@media (pointer: coarse)": { height: 40 },
} as const;

/**
 * 日付と時刻を並べた一つの入力。両方 boxed で、日付・時刻それぞれに個別のクリア (×) が付く。
 * value は "" か JST の "YYYY-MM-DDTHH:mm"。時刻を空にすると 23:59 (日付のみ) 扱い。
 * 日付が未設定の間に入力した時刻は保持され、日付が決まった時点で反映される。
 */
export function DateTimeField({
  value,
  onChange,
  label,
  quick = false,
  clearable = false,
  required = false,
  dateOnly = false,
  boxed,
  minWidth,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  quick?: boolean;
  clearable?: boolean;
  required?: boolean;
  /** 値を日付のみ (YYYY-MM-DD) にする。時刻入力を隠し、クイック候補も日付を返す。 */
  dateOnly?: boolean;
  /** 旧 prop。見た目は常に boxed なので無視される。 */
  boxed?: boolean;
  minWidth?: number;
}) {
  void boxed;
  const date = value.slice(0, 10);
  const [time, setTime] = useState(() => timePart(value));
  // 自分が出した値と異なる = 外部から変更されたので時刻も取り直す
  const [emitted, setEmitted] = useState(value);
  if (value !== emitted) {
    setEmitted(value);
    setTime(timePart(value));
  }

  function emit(nextDate: string, nextTime: string) {
    if (!nextDate) {
      onChange("");
      return;
    }
    onChange(dateOnly ? nextDate : `${nextDate}T${nextTime || "23:59"}`);
  }

  function applyQuick(kind: (typeof QUICK_OPTIONS)[number][0]) {
    // クイック候補は日付だけ動かし、時刻は現在の選択 (なければ親の値) のままにする
    const next = quickDue(kind, value);
    if (dateOnly) {
      onChange(next.slice(0, 10));
      return;
    }
    emit(next.slice(0, 10), time);
  }

  const name = label ?? "日付";

  return (
    <Box sx={minWidth ? { minWidth } : undefined}>
      {label && (
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: "block", mb: 0.75 }}>
          {label}
          {required && " *"}
        </Typography>
      )}
      <Stack direction="column" spacing={0.75}>
        <TextField
          type="date"
          value={date}
          onChange={(event) => emit(event.target.value, time)}
          slotProps={{
            inputLabel: { shrink: true },
            htmlInput: { "aria-label": `${name}の日付` },
            input: {
              startAdornment: <CalendarTodayIcon sx={{ fontSize: 18, mr: 1, color: "text.secondary" }} />,
              endAdornment: date ? (
                <ClearAdornment label={`${name}の日付`} onClear={() => emit("", time)} />
              ) : undefined,
            },
          }}
          required={required}
          sx={{ ...boxedInput, "& .MuiOutlinedInput-input": { pr: 0.5 } }}
        />
        {!dateOnly && (
          <TextField
            type="time"
            value={time}
            onChange={(event) => {
              setTime(event.target.value);
              emit(date, event.target.value);
            }}
            slotProps={{
              htmlInput: { "aria-label": `${name}の時刻` },
              input: {
                startAdornment: <AccessTimeIcon sx={{ fontSize: 18, mr: 1, color: "text.secondary" }} />,
                endAdornment: time ? (
                  <ClearAdornment label={`${name}の時刻`} onClear={() => {
                    setTime("");
                    emit(date, "");
                  }} />
                ) : undefined,
              },
            }}
            sx={{ ...boxedInput, maxWidth: 260, "& .MuiOutlinedInput-input": { pr: 0.5 } }}
          />
        )}
      </Stack>
      {quick && (
        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mt: 1 }}>
          {QUICK_OPTIONS.map(([kind, text]) => (
            <Chip
              key={kind}
              size="small"
              variant="outlined"
              label={text}
              onClick={() => applyQuick(kind)}
              sx={{ ...quickChip, borderColor: "divider" }}
            />
          ))}
          {clearable && (
            <Chip
              size="small"
              variant="outlined"
              label="なし"
              onClick={() => {
                setTime("");
                onChange("");
              }}
              sx={{
                ...quickChip,
                borderColor: "error.main",
                color: "error.main",
                "&:hover": { bgcolor: "action.hover" },
              }}
            />
          )}
        </Stack>
      )}
      {value ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {formatDueWithWeekday(value)}
        </Typography>
      ) : !dateOnly && time ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {time} (日付未設定)
        </Typography>
      ) : null}
    </Box>
  );
}
