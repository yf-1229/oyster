import RestoreIcon from "@mui/icons-material/Restore";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { AUDIT_ENTITY_TYPES, type AuditLog } from "../shared/domain";
import { api, cacheGet } from "./api";
import { describeError } from "./errors";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { navigate } from "./router";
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
  minute: "議事録",
  user: "ユーザー",
  group: "グループ",
  groupMember: "グループメンバー",
  permission: "権限",
  apiToken: "APIトークン",
  comment: "コメント",
  checklist: "チェックリスト",
  automation: "自動化",
};

/** 対象を開くリンクの行き先。グループ画面のタブ名 (旧名も受け付ける)。 */
const entityTabs: Record<string, string> = {
  task: "board",
  checklist: "board",
  comment: "board",
  decision: "decisions",
  minute: "minutes",
  event: "schedule&view=events",
  attendance: "schedule&view=events",
  attachment: "library&view=files",
  survey: "library&view=surveys",
  surveyAnalysis: "library&view=surveys",
};

/** 差分として見せる列。ここに無い列 (id や group_id) は出さない。 */
const FIELD_LABELS: Record<string, string> = {
  title: "タイトル",
  filename: "タイトル",
  body: "本文",
  bodyMarkdown: "本文",
  description: "説明",
  status: "状態",
  dueDate: "期限",
  decidedAt: "決定日",
  startAt: "開始",
  endAt: "終了",
  location: "場所",
  url: "URL",
  labels: "ラベル",
  pinned: "ピン留め",
  priority: "優先度",
  level: "段階",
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

function show(value: unknown) {
  if (value === null || value === undefined || value === "") return "(空)";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "(空)";
  if (typeof value === "boolean") return value ? "はい" : "いいえ";
  const text = String(value);
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}

/**
 * どの列がどう変わるかを 1 行ずつ返す。「同じ項目を 2 回編集した」ときに
 * どの行が目的の変更かを、これで判別できるようにする。
 */
function diff(log: HistoryLog) {
  const before = (log.before ?? null) as Record<string, unknown> | null;
  const after = (log.after ?? null) as Record<string, unknown> | null;
  if (!before || !after) return [];
  return Object.keys(FIELD_LABELS)
    .filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
    .map((key) => ({ label: FIELD_LABELS[key], from: before[key], to: after[key] }));
}

function when(log: HistoryLog) {
  return new Date(log.createdAt).toLocaleString("ja-JP");
}

export function HistoryPage({
  version,
  groupId,
  focus,
  onClearFocus,
}: {
  version: number;
  groupId: string;
  /** 決定事項やタスクなど、特定の項目に絞って開く。 */
  focus?: { entityType: string; entityId: string };
  onClearFocus?: () => void;
}) {
  const [logs, setLogs] = useState<HistoryLog[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ log: HistoryLog } | null>(null);
  const [loading, setLoading] = useState(true);
  const entityFilter = focus ? `&entityType=${encodeURIComponent(focus.entityType)}` : "";
  const query = `/history?limit=100&groupId=${encodeURIComponent(groupId)}${entityFilter}`;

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
    } catch (err) {
      setError(describeError(err, "履歴を取得できませんでした"));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const visible = focus
    ? logs.filter((log) => log.entityType === focus.entityType && log.entityId === focus.entityId)
    : logs;

  async function rollback(log: HistoryLog) {
    const label = entityLabels[log.entityType] ?? log.entityType;
    const accepted = await confirmDialog({
      title: `「${summary(log)}」を戻しますか?`,
      message: `${label}「${summary(log)}」を、この操作の直前 (${when(log)}) の状態に戻します。\n戻したことも履歴に残るので、もう一度やり直せます。`,
      confirmLabel: "戻す",
      danger: true,
    });
    if (!accepted) return;
    setError(null);
    try {
      await api(`/history/${log.id}/rollback`, { method: "POST" });
      await load();
      setResult({ log });
    } catch (err) {
      setError(describeError(err, "戻せませんでした"));
    }
  }

  const openTarget = (log: HistoryLog) => {
    const tab = entityTabs[log.entityType];
    navigate(`/groups/${encodeURIComponent(groupId)}${tab ? `?tab=${tab}` : ""}`);
  };

  return (
    <Box>
      <PageHeader title="履歴" description="グループ内の変更を記録し、管理メンバーが1操作ずつ戻せます" />

      {focus && (
        <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1, mb: 2 }}>
          <Chip
            label={`${entityLabels[focus.entityType] ?? focus.entityType} 1 件の履歴`}
            onDelete={onClearFocus}
            deleteIcon={<RestoreIcon />}
          />
          <Typography variant="caption" color="text.secondary">
            この項目の変更だけを表示しています
          </Typography>
        </Stack>
      )}

      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {result && (
        <Alert
          severity="success"
          onClose={() => setResult(null)}
          sx={{ mb: 2 }}
          action={
            <Button size="small" onClick={() => openTarget(result.log)}>
              対象を開く
            </Button>
          }
        >
          「{summary(result.log)}」を {when(result.log)} の操作前の状態に戻しました
        </Alert>
      )}

      <Stack spacing={1}>
        {loading && <ListSkeleton count={5} height={68} />}
        {!loading &&
          visible.map((log) => {
            const changes = diff(log);
            return (
              <Card key={log.id} sx={{ p: 1.5 }}>
                <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1.5 }}>
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                      {entityLabels[log.entityType] ?? log.entityType}: {summary(log)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {actionLabels[log.action] ?? log.action} / {log.actorName ?? "不明"} / {when(log)}
                    </Typography>
                    {changes.map((change) => (
                      <Typography
                        key={change.label}
                        sx={{ display: "block", fontSize: 12.5, color: "text.secondary", mt: 0.5 }}
                      >
                        {change.label}: {show(change.from)} → {show(change.to)}
                      </Typography>
                    ))}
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
            );
          })}
        {!loading && visible.length === 0 && (
          <Empty>{focus ? "この項目の履歴はまだありません" : "履歴はまだありません"}</Empty>
        )}
      </Stack>
    </Box>
  );
}
