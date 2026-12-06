import RestoreIcon from "@mui/icons-material/Restore";
import {
  Alert,
  Box,
  Button,
  Card,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { AUDIT_ENTITY_TYPES, type AuditLog } from "../shared/domain";
import { api, cacheGet } from "./api";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { useConfirm } from "./confirm";

type HistoryLog = AuditLog & { actorName: string | null };

const entityLabels: Record<string, string> = {
  task: "タスク",
  decision: "決定事項",
  event: "イベント",
  attendance: "出欠",
  attachment: "ファイル",
  survey: "アンケート",
  surveyAnalysis: "アンケートまとめ",
  user: "ユーザー",
  group: "グループ",
  groupMember: "グループメンバー",
  permission: "権限",
  apiToken: "APIトークン",
  comment: "コメント",
  checklist: "チェックリスト",
  automation: "自動化",
};

const rollbackable = new Set<string>(AUDIT_ENTITY_TYPES.filter((type) => type !== "user"));

const actionLabels: Record<string, string> = {
  create: "作成",
  update: "更新",
  delete: "削除",
  rollback: "ロールバック",
  reaction_add: "リアクション",
  reaction_remove: "リアクション解除",
  apply: "適用",
  reorder: "並べ替え",
};

function summary(log: HistoryLog) {
  const row = (log.after ?? log.before) as Record<string, unknown> | null;
  if (!row) return log.entityId;
  const title =
    row.title ?? row.filename ?? row.text ?? row.body ?? row.name ?? row.ruleName ?? row.status;
  return typeof title === "string" ? title : log.entityId;
}

export function HistoryPage({ version, groupId }: { version: number; groupId: string }) {
  const [logs, setLogs] = useState<HistoryLog[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const query = `/history?limit=100&groupId=${encodeURIComponent(groupId)}`;

  const load = useCallback(async () => {
    const cached = cacheGet<{ logs: HistoryLog[] }>(query);
    if (cached) {
      setLogs(cached.logs);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ logs: HistoryLog[] }>(query);
      setLogs(data.logs);
      setError(null);
    } catch {
      setError("履歴を取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function rollback(log: HistoryLog) {
    if (!await confirmDialog({ title: "この操作をロールバックしますか?", message: "履歴は残ります。", confirmLabel: "ロールバック", danger: true })) return;
    try {
      await api(`/history/${log.id}/rollback`, { method: "POST" });
      await load();
    } catch {
      setError("ロールバックできませんでした");
    }
  }

  return (
    <Box>
      <PageHeader title="履歴" description="グループ内の変更を記録し、管理メンバーが1操作ずつ戻せます" />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={1}>
        {loading && <ListSkeleton count={5} height={68} />}
        {!loading &&
          logs.map((log) => (
            <Card key={log.id} sx={{ p: 1.5 }}>
            <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1.5 }}>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                  {entityLabels[log.entityType] ?? log.entityType}: {summary(log)}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {actionLabels[log.action] ?? log.action} / {log.actorName ?? "不明"} /{" "}
                  {new Date(log.createdAt).toLocaleString("ja-JP")}
                </Typography>
              </Box>
              {rollbackable.has(log.entityType) && (
                <Button
                  size="small"
                  startIcon={<RestoreIcon fontSize="small" />}
                  onClick={() => void rollback(log)}
                  sx={{ minWidth: 0 }}
                >
                  戻す
                </Button>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && logs.length === 0 && <Empty>履歴はまだありません</Empty>}
      </Stack>
    </Box>
  );
}
