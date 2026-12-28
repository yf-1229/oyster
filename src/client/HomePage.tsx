import { useEffect, useRef, useState, type ReactNode } from "react";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CalendarTodayIcon from "@mui/icons-material/CalendarToday";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import NotificationsIcon from "@mui/icons-material/Notifications";
import PushPinIcon from "@mui/icons-material/PushPin";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import RestoreIcon from "@mui/icons-material/Restore";
import SearchIcon from "@mui/icons-material/Search";
import { Box, Button, Card, Chip, Container, InputBase, Stack, Typography } from "@mui/material";
import { PRODUCT_NAME } from "../shared/brand";
import { TASK_STATUSES, type TaskStatus } from "../shared/tasks";
import { AdSlot } from "./AdSlot";
import { useLocale } from "./i18n";
import { LabelChips } from "./Labels";
import { PublicNav } from "./PublicNav";
import { Sunameri } from "./Sunameri";
import { glassSurface } from "./theme";
import { useCardOpen } from "./useCardOpen";

const priorityColor: Record<string, string> = {
  high: "#B3453A",
  medium: "#B4771E",
  low: "#8E8B7E",
};

const SECTIONS = [
  { id: "overview-board", num: "01" },
  { id: "overview-calendar", num: "02" },
  { id: "overview-recurrence", num: "03" },
  { id: "overview-collab", num: "04" },
  { id: "overview-templates", num: "05" },
  { id: "overview-digest", num: "06" },
  { id: "overview-decisions", num: "07" },
  { id: "overview-attendance", num: "08" },
  { id: "overview-logs", num: "09" },
  { id: "overview-files", num: "10" },
  { id: "overview-survey", num: "11" },
  { id: "overview-gwm", num: "12" },
  { id: "overview-history", num: "13" },
  { id: "overview-notifications", num: "14" },
] as const;

const SECTION_KEYS = {
  "overview-board": "board",
  "overview-calendar": "calendar",
  "overview-recurrence": "recurrence",
  "overview-collab": "collab",
  "overview-templates": "templates",
  "overview-digest": "digest",
  "overview-decisions": "decisions",
  "overview-attendance": "attendance",
  "overview-logs": "logs",
  "overview-files": "files",
  "overview-survey": "survey",
  "overview-gwm": "gwm",
  "overview-history": "history",
  "overview-notifications": "notifications",
} as const;

export function HomePage({ authenticated }: { authenticated: boolean }) {
  return (
    <Box sx={{ minHeight: "100dvh" }}>
      <PublicNav current="overview" />
      <Marquee />
      <PageBody authenticated={authenticated} />
    </Box>
  );
}

/** marquee banner: 黒帯を流れる告知。 */
function Marquee() {
  const { t } = useLocale();
  const message = t("home.marquee", { product: PRODUCT_NAME });
  return (
    <Box
      aria-hidden
      sx={{
        mt: 2,
        bgcolor: "text.primary",
        color: "background.paper",
        overflow: "hidden",
        py: 0.75,
      }}
    >
      <Box
        sx={{
          display: "inline-flex",
          whiteSpace: "nowrap",
          minWidth: "200%",
          animation: "ocMarquee 24s linear infinite",
          "& span": {
            fontSize: 12.5,
            fontWeight: 700,
            letterSpacing: "0.06em",
            pr: 0,
          },
        }}
      >
        <span>{message.repeat(4)}</span>
        <span>{message.repeat(4)}</span>
      </Box>
    </Box>
  );
}

function PageBody({ authenticated }: { authenticated: boolean }) {
  const { t } = useLocale();
  return (
    <Container maxWidth="lg" sx={{ py: { xs: 6, md: 10 } }}>
      <Hero authenticated={authenticated} />
      {/* 広告枠 1: ヒーロー直後。登録導線 (ログイン/新規登録ボタン) の直下なので邪魔しない。未ログイン時のみ描画。 */}
      {!authenticated && <AdSlot slot="home-1" />}
      {SECTIONS.map((section) => (
        <Reveal key={section.id}>
          <Box component="section" id={section.id} sx={{ my: { xs: 6, md: 8 }, scrollMarginTop: 72 }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "baseline", mb: 1 }}>
              <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.secondary", letterSpacing: "0.08em" }}>
                {section.num}
              </Typography>
              <Typography variant="h5" component="h2">
                {t(`home.sections.${SECTION_KEYS[section.id]}.title` as const)}
              </Typography>
            </Stack>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 2 }}>
              {t(`home.sections.${SECTION_KEYS[section.id]}.body` as const)}
            </Typography>
            {section.id === "overview-board" && <BoardDemo />}
            {section.id === "overview-decisions" && <DecisionsDemo />}
            {section.id === "overview-attendance" && <AttendanceDemo />}
            {section.id === "overview-logs" && <LogsDemo />}
            {section.id === "overview-files" && <FilesDemo />}
            {section.id === "overview-survey" && <SurveyDemo />}
            {section.id === "overview-gwm" && <GwmDemo />}
            {section.id === "overview-history" && <HistoryDemo />}
            {section.id === "overview-notifications" && <NotificationsDemo />}
          </Box>
        </Reveal>
      ))}
      <Reveal>
        <Box
          component="section"
          sx={{
            mt: { xs: 6, md: 8 },
            p: { xs: 2.5, md: 3 },
            ...glassSurface,
            borderRadius: "var(--oc-radius-surface)",
            bgcolor: "background.paper",
          }}
        >
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            sx={{ alignItems: { sm: "center" }, justifyContent: "space-between" }}
          >
            <Box>
              <Typography variant="h6" component="h2" sx={{ mb: 0.5 }}>
                {t("home.latestTitle")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("home.latestBody")}
              </Typography>
            </Box>
            <Button
              variant="contained"
              endIcon={<ArrowForwardIcon />}
              href="/docs"
              sx={{ flexShrink: 0 }}
            >
              {t("home.viewDocs")}
            </Button>
          </Stack>
        </Box>
      </Reveal>
      {/* 広告枠 2: フッター手前。ページ末尾の登録導線 (Footer のボタン) より上に置き、邪魔しない。未ログイン時のみ描画。 */}
      {!authenticated && <AdSlot slot="home-2" />}
      <Footer authenticated={authenticated} />
    </Container>
  );
}

/** スクロールでふわっと出現する仕掛け */
function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Box
      ref={ref}
      sx={{
        opacity: shown ? 1 : 0,
        transform: shown ? "none" : "translateY(16px)",
        transition: "opacity 600ms ease, transform 600ms ease",
      }}
    >
      {children}
    </Box>
  );
}

function Hero({ authenticated }: { authenticated: boolean }) {
  const { t } = useLocale();
  return (
    <Stack sx={{ maxWidth: 720, mb: { xs: 4, md: 6 } }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <Sunameri />
        <Typography variant="caption" color="text.secondary">
          {t("home.tagline")}
        </Typography>
      </Stack>
      <Typography variant="h3" component="h1" sx={{ mb: 1 }}>
        {PRODUCT_NAME}
      </Typography>
      <Typography variant="body1" color="text.secondary">
        {t("home.heroBody")}
      </Typography>
      <Stack direction="row" spacing={1.5} sx={{ mt: 2, flexWrap: "wrap", rowGap: 1 }}>
        <Button variant="contained" size="large" endIcon={<ArrowForwardIcon />} href={authenticated ? "/home" : "/login"}>
          {authenticated ? t("home.openApp") : t("home.loginSignup")}
        </Button>
        <Button variant="outlined" size="large" href="/pricing">
          {t("home.joinBeta")}
        </Button>
        <Button size="large" sx={{ color: "text.secondary" }} href="/preview">
          {t("home.viewPreview")}
        </Button>
        <Button size="large" sx={{ color: "text.secondary" }} href="/docs">
          {t("home.viewDocs")}
        </Button>
      </Stack>
    </Stack>
  );
}

function Footer({ authenticated }: { authenticated: boolean }) {
  const { t } = useLocale();
  return (
    <Stack sx={{ mt: 10, pt: 4 }} spacing={1.5}>
      <Typography variant="body1">
        {t(authenticated ? "home.startAuthed" : "home.startAnon")}
      </Typography>
      <Button variant="contained" size="large" endIcon={<ArrowForwardIcon />} href={authenticated ? "/home" : "/login"}>
        {authenticated ? t("home.openApp") : t("home.loginSignup")}
      </Button>
      <Stack direction="row" spacing={1}>
        <Button size="small" href="/terms" sx={{ color: "text.secondary" }}>
          {t("home.footerTerms")}
        </Button>
        <Typography sx={{ color: "text.secondary", alignSelf: "center" }}>/</Typography>
        <Button size="small" href="/privacy" sx={{ color: "text.secondary" }}>
          {t("home.footerPrivacy")}
        </Button>
        <Typography sx={{ color: "text.secondary", alignSelf: "center" }}>/</Typography>
        <Button size="small" href="/licenses" sx={{ color: "text.secondary" }}>
          {t("home.footerLicenses")}
        </Button>
        <Typography sx={{ color: "text.secondary", alignSelf: "center" }}>/</Typography>
        <Button size="small" href="/docs" sx={{ color: "text.secondary" }}>
          {t("home.footerDocs")}
        </Button>
      </Stack>
    </Stack>
  );
}

// --- 各機能のデモ。UI は実際のページと同じ構成。 ---

type DemoTask = { title: string; priority: "high" | "medium" | "low"; due?: string; assignee: string; labels: string[] };

const BOARD_SAMPLE: Record<TaskStatus, DemoTask[]> = {
  todo: [
    { title: "ロゴの候補を出す", priority: "medium", assignee: "あおい", labels: ["デザイン"] },
    { title: "会場の下見", priority: "low", due: "今週中", assignee: "未割当", labels: [] },
  ],
  doing: [{ title: "メンバーへの依頼をまとめる", priority: "high", due: "来週", assignee: "けんと", labels: ["依頼"] }],
  done: [{ title: "キックオフ議事録を共有", priority: "medium", assignee: "あおい", labels: ["議事録", "会議"] }],
};

function BoardDemo() {
  const { t } = useLocale();
  const [tasks, setTasks] = useState(BOARD_SAMPLE);

  function advance(title: string, from: TaskStatus) {
    const order = TASK_STATUSES;
    const next = order[(order.indexOf(from) + 1) % order.length] ?? "todo";
    setTasks((current) => {
      const moved = current[from].find((task) => task.title === title);
      if (!moved) return current;
      return {
        ...current,
        [from]: current[from].filter((task) => task.title !== title),
        [next]: [...current[next], moved],
      };
    });
  }

  return (
    <Box sx={{ display: "flex", gap: 1.5, alignItems: "flex-start", overflowX: "auto", pb: 2 }}>
      {TASK_STATUSES.map((status) => (
        <Box
          key={status}
          sx={{
            flex: { xs: "0 0 85%", sm: "0 0 300px" },
            ...glassSurface,
            borderRadius: "var(--oc-radius-surface)",
            bgcolor: "background.paper",
            px: 1.5,
            py: 1.5,
          }}
        >
          <Stack
            direction="row"
            sx={{
              justifyContent: "space-between",
              mb: 1.5,
            }}
          >
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
              {t(`task.status.${status}` as const)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {tasks[status].length}
            </Typography>
          </Stack>
          <Stack spacing={1}>
            {tasks[status].map((task) => (
              <DemoTaskCard key={task.title} task={task} status={status} onAdvance={advance} />
            ))}
          </Stack>
          <Typography variant="caption" color="text.disabled" sx={{ display: "block", mt: 1, px: 0.5 }}>
            {t("demo.clickAdvance")}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

/** デモのタスクカード。テキストを選択してコピーしている間は状態を進めない。 */
function DemoTaskCard({
  task,
  status,
  onAdvance,
}: {
  task: DemoTask;
  status: TaskStatus;
  onAdvance: (title: string, from: TaskStatus) => void;
}) {
  const openCard = useCardOpen(() => onAdvance(task.title, status));
  const { t } = useLocale();
  return (
    <Card
      {...openCard}
      title={t("demo.clickNext")}
      sx={{ p: 1.25, cursor: "pointer", "&:hover": { bgcolor: "action.hover" } }}
    >
      <Typography sx={{ fontSize: 14, lineHeight: 1.45 }}>{task.title}</Typography>
      <Stack direction="row" sx={{ mt: 1, alignItems: "center", columnGap: 1.5, flexWrap: "wrap" }}>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.6 }}>
          <Box sx={{ width: 8, height: 8, borderRadius: "999px", bgcolor: priorityColor[task.priority] }} />
          <Typography variant="caption" color="text.secondary">
            {t(`task.priority.${task.priority}` as const)}
          </Typography>
        </Box>
        {task.due && (
          <Typography variant="caption" color="text.secondary">
            {task.due}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          {task.assignee}
        </Typography>
      </Stack>
      {task.labels.length > 0 && (
        <Stack direction="row" sx={{ mt: 0.75, gap: 0.5, flexWrap: "wrap" }}>
          {task.labels.map((label) => (
            <Chip key={label} size="small" label={label} sx={{ height: 20, fontSize: 11 }} />
          ))}
        </Stack>
      )}
    </Card>
  );
}

function DecisionsDemo() {
  const { t } = useLocale();
  const [pinned, setPinned] = useState(true);
  return (
    <Card sx={{ p: 2, maxWidth: 560 }}>
      <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <PushPinIcon fontSize="small" sx={{ color: pinned ? "primary.main" : "text.disabled" }} />
        <Typography sx={{ fontSize: 16, fontWeight: 600 }}>ロゴは青系で進める</Typography>
        <Typography variant="caption" color="text.secondary">
          先週のミーティング
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button
          size="small"
          startIcon={pinned ? <PushPinIcon /> : <PushPinOutlinedIcon />}
          onClick={() => setPinned((p) => !p)}
        >
          {pinned ? t("demo.pinned") : t("demo.pin")}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.7 }}>
        キックオフでの合意。次回ミーティングで最終案を確認します。
      </Typography>
    </Card>
  );
}

const ATTENDANCE_COLOR: Record<string, string> = { yes: "success.main", no: "error.main", maybe: "warning.main" };

function AttendanceDemo() {
  const { t } = useLocale();
  const base = { yes: 3, no: 1, maybe: 1 };
  const [vote, setVote] = useState<"yes" | "no" | "maybe" | null>("yes");
  const counts = {
    yes: base.yes + (vote === "yes" ? 1 : 0),
    no: base.no + (vote === "no" ? 1 : 0),
    maybe: base.maybe + (vote === "maybe" ? 1 : 0),
  };
  return (
    <Card sx={{ p: 2, maxWidth: 560 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <CalendarTodayIcon fontSize="small" sx={{ color: "text.secondary" }} />
        <Typography sx={{ fontSize: 16, fontWeight: 600 }}>次回ミーティング</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        今週土曜 19:00 @ オンライン
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "center", flexWrap: "wrap" }}>
        <Chip size="small" icon={<CheckCircleOutlinedIcon />} label={t("demo.attendanceYes", { count: counts.yes })} sx={{ color: ATTENDANCE_COLOR.yes }} />
        <Chip size="small" label={t("demo.attendanceNo", { count: counts.no })} variant="outlined" />
        <Chip size="small" label={t("demo.attendanceMaybe", { count: counts.maybe })} variant="outlined" />
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ alignSelf: "center" }}>
          {t("demo.yourAnswer")}
        </Typography>
        {(["yes", "no", "maybe"] as const).map((value) => (
          <Chip
            key={value}
            size="small"
            clickable
            label={t(`demo.${value}` as const)}
            color={vote === value ? "primary" : "default"}
            variant={vote === value ? "filled" : "outlined"}
            onClick={() => setVote((current) => (current === value ? null : value))}
          />
        ))}
      </Stack>
    </Card>
  );
}

const MINUTE_SAMPLE = [
  {
    title: "キックオフ",
    date: "先週",
    body: "ロゴの方向性と次回予定を決定",
    decisions: ["ロゴは青系で進める"],
    tasks: ["ロゴの候補を出す (あおい)"],
  },
  {
    title: "定例ミーティング",
    date: "今週",
    body: "リリース準備のタスク割り当てを確認",
    decisions: ["リリース日を来月末に設定"],
    tasks: ["メンバーへの依頼をまとめる (けんと)"],
  },
];

function LogsDemo() {
  return (
    <Card sx={{ p: 2, maxWidth: 560 }}>
      {MINUTE_SAMPLE.map((minute) => (
        <Box key={minute.title} sx={{ py: 0.75 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "baseline" }}>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{minute.title}</Typography>
            <Typography variant="caption" color="text.secondary">
              {minute.date}
            </Typography>
          </Stack>
          <Typography variant="body2" sx={{ mt: 0.25 }}>
            {minute.body}
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: "wrap", rowGap: 0.5 }}>
            {minute.decisions.map((decision) => (
              <Chip key={decision} size="small" icon={<PushPinOutlinedIcon />} label={decision} sx={{ height: 20, fontSize: 11 }} />
            ))}
            {minute.tasks.map((task) => (
              <Chip key={task} size="small" variant="outlined" label={task} sx={{ height: 20, fontSize: 11 }} />
            ))}
          </Stack>
        </Box>
      ))}
    </Card>
  );
}

const FILE_SAMPLE = [
  { filename: "キックオフ議事録.md", kind: "Markdown", labels: ["議事録", "会議"] },
  { filename: "企画書.md", kind: "Markdown", labels: ["設計"] },
  { filename: "予算.xlsx", kind: "表", labels: [] },
];

function FilesDemo() {
  const { t } = useLocale();
  const [active, setActive] = useState<string | null>(null);
  const labels = [...new Set(FILE_SAMPLE.flatMap((file) => file.labels))];
  const chips = [{ value: null, label: t("demo.all") }, ...labels.map((label) => ({ value: label, label }))];
  const visible = active === null ? FILE_SAMPLE : FILE_SAMPLE.filter((file) => file.labels.includes(active));
  return (
    <Box sx={{ maxWidth: 560 }}>
      <Stack direction="row" spacing={0.5} sx={{ mb: 1.5, flexWrap: "wrap" }}>
        {chips.map((chip) => (
          <Chip
            key={chip.value ?? "all"}
            size="small"
            label={chip.label}
            clickable
            color={active === chip.value ? "primary" : "default"}
            variant={active === chip.value ? "filled" : "outlined"}
            onClick={() => setActive(chip.value)}
          />
        ))}
      </Stack>
      {visible.map((file) => (
        <Card key={file.filename} sx={{ p: 1.25, mb: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
            <InsertDriveFileOutlinedIcon fontSize="small" sx={{ color: "text.secondary", mt: "2px" }} />
            <Box>
              <Typography sx={{ fontSize: 14, lineHeight: 1.45 }}>{file.filename}</Typography>
              <Typography variant="caption" color="text.secondary">
                {file.kind}
              </Typography>
              {file.labels.length > 0 && (
                <Box sx={{ mt: 0.75 }}>
                  <LabelChips labels={file.labels} />
                </Box>
              )}
            </Box>
          </Stack>
        </Card>
      ))}
      {visible.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          {t("demo.noFiles")}
        </Typography>
      )}
    </Box>
  );
}

const SURVEY_SAMPLE = {
  question: "次回イベントの参加方法は?",
  options: [
    { label: "現地で参加", count: 6 },
    { label: "オンラインで参加", count: 3 },
    { label: "未定", count: 1 },
  ],
};

function SurveyDemo() {
  const total = SURVEY_SAMPLE.options.reduce((sum, option) => sum + option.count, 0);
  return (
    <Card sx={{ p: 2, maxWidth: 560 }}>
      <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{SURVEY_SAMPLE.question}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
        回答 {total} 件
      </Typography>
      <Stack spacing={1}>
        {SURVEY_SAMPLE.options.map((option) => (
          <Stack key={option.label} direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Typography variant="body2" sx={{ width: 132, flexShrink: 0 }}>
              {option.label}
            </Typography>
            <Box
              sx={{
                flexGrow: 1,
                height: 8,
                borderRadius: "999px",
                bgcolor: "action.hover",
                overflow: "hidden",
              }}
            >
              <Box
                sx={{
                  width: `${Math.round((option.count / total) * 100)}%`,
                  height: "100%",
                  borderRadius: "999px",
                  bgcolor: "primary.main",
                }}
              />
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ width: 32, textAlign: "right" }}>
              {option.count}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}

function GwmDemo() {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  const sample = "- 次回ミーティング: 今週土曜 19:00 @ オンライン\n- ロゴは青系で進める (キックオフで決定)";
  return (
    <Box sx={{ maxWidth: 560 }}>
      <InputBase
        defaultValue="次回ミーティングについて"
        startAdornment={<SearchIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} />}
        sx={{ border: "1px solid", borderRadius: "var(--oc-radius-small)", borderColor: "divider", px: 1.5, py: 0.5, mb: 1 }}
      />
      <Card sx={{ p: 1.5, mb: 1 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
          キックオフ議事録.md · ラベル: 会議
        </Typography>
        <Typography variant="body2" sx={{ whiteSpace: "pre-line" }}>
          {sample}
        </Typography>
      </Card>
      <Button
        size="small"
        variant="outlined"
        onClick={() => {
          void navigator.clipboard?.writeText(sample).catch(() => undefined);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        }}
      >
        {copied ? t("demo.copied") : t("demo.copyMarkdown")}
      </Button>
    </Box>
  );
}

type HistoryEntry = { id: number; entity: string; action: string };

const HISTORY_INITIAL: HistoryEntry[] = [
  { id: 1, entity: "決定事項: ロゴは青系で進める", action: "作成" },
  { id: 2, entity: "タスク: 会場の下見", action: "更新" },
];

function HistoryDemo() {
  const { t } = useLocale();
  const [logs, setLogs] = useState<HistoryEntry[]>(HISTORY_INITIAL);
  const nextId = useRef(3);
  return (
    <Box sx={{ maxWidth: 560 }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            setLogs((current) => [...current, { id: nextId.current++, entity: "タスク: ロゴの候補を出す", action: "作成" }])
          }
        >
          {t("demo.createTask")}
        </Button>
      </Stack>
      {logs.map((log) => (
        <Card key={log.id} sx={{ p: 1.5, mb: 1 }}>
          <Stack direction="row" sx={{ alignItems: "center", gap: 1.5 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{log.entity}</Typography>
              <Typography variant="caption" color="text.secondary">
                {log.action} / あおい
              </Typography>
            </Box>
          </Stack>
        </Card>
      ))}
      <Button
        size="small"
        variant="outlined"
        startIcon={<RestoreIcon />}
        disabled={!logs.some((log) => log.action !== "ロールバック")}
        onClick={() => {
          const target = [...logs].reverse().find((log) => log.action !== "ロールバック");
          if (!target) return;
          setLogs((current) => [
            ...current,
            { id: nextId.current++, entity: target.entity, action: "ロールバック" },
          ]);
        }}
      >
        {t("demo.undo")}
      </Button>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
        {t("demo.rollbackNote")}
      </Typography>
    </Box>
  );
}

function NotificationsDemo() {
  const { t } = useLocale();
  const [items, setItems] = useState<string[]>([]);
  return (
    <Card sx={{ p: 2, maxWidth: 560 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <NotificationsIcon fontSize="small" />
        <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{t("demo.notifications")}</Typography>
        {items.length > 0 && <Chip size="small" color="error" label={items.length} />}
        <Box sx={{ flexGrow: 1 }} />
        <Button size="small" variant="outlined" onClick={() => setItems((current) => [...current, "タスク「会場の下見」の期限が近づいています"])}>
          {t("demo.triggerChange")}
        </Button>
        <Button size="small" onClick={() => setItems([])}>
          {t("demo.markAllRead")}
        </Button>
      </Stack>
      {items.map((item, i) => (
        <Box key={`${item}-${i}`} sx={{ py: 0.75 }}>
          <Typography variant="body2">{item}</Typography>
        </Box>
      ))}
      {items.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          {t("demo.noNotifications")}
        </Typography>
      )}
    </Card>
  );
}
