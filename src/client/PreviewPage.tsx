import CalendarTodayIcon from "@mui/icons-material/CalendarToday";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import PushPinIcon from "@mui/icons-material/PushPin";
import { Alert, Box, Button, Card, Chip, Container, Stack, Typography } from "@mui/material";
import { PublicNav } from "./PublicNav";
import { glassSurface } from "./theme";
import { TASK_STATUSES, TASK_STATUS_LABELS, type TaskStatus } from "../shared/tasks";

type Sample = { title: string; priority: "高" | "中" | "低"; due?: string; assignee: string; labels: string[] };

const pad = (n: number) => String(n).padStart(2, "0");

/** 固定日付を避けるため、表示専用に現在からの相対日で整形する。 */
function shiftDate(offsetDays: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d;
}
const fmtMD = (offsetDays: number) => {
  const d = shiftDate(offsetDays);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const fmtISO = (offsetDays: number) => {
  const d = shiftDate(offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const SAMPLE: Record<TaskStatus, Sample[]> = {
  todo: [
    { title: "ロゴの候補を出す", priority: "中", assignee: "hanako", labels: ["デザイン"] },
    { title: "会場の下見", priority: "低", due: fmtMD(7), assignee: "未割当", labels: [] },
  ],
  doing: [
    { title: "メンバーへの依頼をまとめる", priority: "高", due: fmtMD(3), assignee: "taro", labels: ["依頼"] },
  ],
  done: [{ title: "キックオフ議事録を共有", priority: "中", assignee: "hanako", labels: ["議事録", "会議"] }],
};

const priorityColor = { 高: "#B3453A", 中: "#B4771E", 低: "#8E8B7E" } as const;

export function PreviewPage({ onLogout }: { onLogout?: () => void } = {}) {
  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
      {!onLogout && <PublicNav current="preview" />}
      {onLogout && (
      <Box
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 10,
          bgcolor: "background.paper",
        }}
      >
        <Container maxWidth="lg">
          <Stack direction="row" sx={{ height: 56, alignItems: "center", gap: 1.5 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 600, color: "text.primary" }}>oclobo</Typography>
            <Typography variant="body2" color="text.secondary">
              プレビュー
            </Typography>
            <Box sx={{ flexGrow: 1 }} />
            <Button size="small" onClick={onLogout} sx={{ color: "text.secondary" }}>
              ログアウト
            </Button>
          </Stack>
        </Container>
      </Box>
      )}

      <Container maxWidth="lg" sx={{ py: 4 }}>
        <Alert severity="info" icon={<InfoOutlinedIcon />} sx={{ mb: 3 }}>
          これはゲスト用のプレビューです。データはサンプルで、閲覧のみ可能です。編集・保存はできません。
        </Alert>

        <Typography variant="h3" component="h1" sx={{ mb: 0.5 }}>
          ボード
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          期限と優先度、ラベルでタスクを整理します
        </Typography>

        <Box sx={{ display: "flex", gap: 1.5, alignItems: "flex-start", overflowX: "auto", pb: 2 }}>
          {TASK_STATUSES.map((status) => (
            <Box
              key={status}
              sx={{
                flex: { xs: "0 0 85%", sm: "0 0 320px" },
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
                  {TASK_STATUS_LABELS[status]}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {SAMPLE[status].length}
                </Typography>
              </Stack>
              <Stack spacing={1}>
                {SAMPLE[status].map((task) => (
                  <Card key={task.title} sx={{ p: 1.25 }}>
                    <Typography sx={{ fontSize: 14, lineHeight: 1.45 }}>{task.title}</Typography>
                    <Stack
                      direction="row"
                      sx={{ mt: 1, alignItems: "center", flexWrap: "wrap", columnGap: 1.5, rowGap: 0.5 }}
                    >
                      <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.6 }}>
                        <Box
                          sx={{
                            width: 8,
                            height: 8,
                            borderRadius: "999px",
                            bgcolor: priorityColor[task.priority],
                          }}
                        />
                        <Typography variant="caption" color="text.secondary">
                          {task.priority}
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
                      <Stack direction="row" sx={{ mt: 0.75, flexWrap: "wrap", gap: 0.5 }}>
                        {task.labels.map((label) => (
                          <Chip key={label} size="small" label={label} sx={{ height: 20, fontSize: 11 }} />
                        ))}
                      </Stack>
                    )}
                  </Card>
                ))}
              </Stack>
            </Box>
          ))}
        </Box>

        <Typography variant="h5" component="h2" sx={{ mt: 4, mb: 1.5 }}>
          決定事項
        </Typography>
        <Card sx={{ p: 2, maxWidth: 560 }}>
          <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <PushPinIcon fontSize="small" sx={{ color: "primary.main" }} />
            <Typography sx={{ fontSize: 16, fontWeight: 600 }}>ロゴは青系で進める</Typography>
            <Typography variant="caption" color="text.secondary">
              {fmtISO(-7)}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.7 }}>
            キックオフでの合意。次回ミーティングで最終案を確認します。
          </Typography>
        </Card>

        <Typography variant="h5" component="h2" sx={{ mt: 4, mb: 1.5 }}>
          出欠
        </Typography>
        <Card sx={{ p: 2, maxWidth: 560 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <CalendarTodayIcon fontSize="small" sx={{ color: "text.secondary" }} />
            <Typography sx={{ fontSize: 16, fontWeight: 600 }}>次回ミーティング</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {fmtISO(7)} 19:00 @ オンライン
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <Chip size="small" icon={<CheckCircleOutlinedIcon />} label="出席 3人" />
            <Chip size="small" label="欠席 1人" variant="outlined" />
            <Chip size="small" label="未定 1人" variant="outlined" />
          </Stack>
        </Card>
      </Container>
    </Box>
  );
}
