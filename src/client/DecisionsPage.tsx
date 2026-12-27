import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import PushPinIcon from "@mui/icons-material/PushPin";
import RestoreOutlinedIcon from "@mui/icons-material/RestoreOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { CommentTargetType } from "../shared/comments";
import type { Decision } from "../shared/domain";
import { TEXT_LIMITS } from "../shared/limits";
import { api, cacheGet } from "./api";
import { CommentsDialog } from "./Comments";
import { describeError } from "./errors";
import { useDirtyClose } from "./useDirtyClose";
import { DateTimeField } from "./DateTimeField";
import { formatDueWithWeekday } from "../shared/time";
import { LinkifyText } from "./LinkifyText";
import { LabelChips, LabelEditor } from "./Labels";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { PropertyGrid } from "./PropertyGrid";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { controlHeight } from "./theme";

type Editing = { mode: "create" } | { mode: "edit"; decision: Decision } | null;

const today = () => new Date().toISOString().slice(0, 10);

export function DecisionsPage({
  version,
  groupId,
  currentUserId,
  onOpenHistory,
}: {
  version: number;
  groupId?: string | null;
  /** ログイン中のユーザー ID (作成者本人の削除判定に使う)。 */
  currentUserId?: string;
  /** この項目の履歴を開く (グループの manage だけに渡される)。 */
  onOpenHistory?: (entityType: string, entityId: string) => void;
}) {
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [commentTarget, setCommentTarget] = useState<{
    type: CommentTargetType;
    id: string;
    title: string;
  } | null>(null);
  const { can } = usePermissions();
  const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : "";

  const load = useCallback(async () => {
    const cached = cacheGet<{ decisions: Decision[] }>(`/decisions${query}`);
    if (cached) {
      setDecisions(cached.decisions);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ decisions: Decision[] }>(`/decisions${query}`);
      setDecisions(data.decisions);
      setError(null);
    } catch (err) {
      setError(describeError(err, "決定事項を取得できませんでした"));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function togglePin(decision: Decision) {
    try {
      await api(`/decisions/${decision.id}`, {
        method: "PATCH",
        body: JSON.stringify({ pinned: !decision.pinned }),
      });
      await load();
    } catch (err) {
      setError(describeError(err, "ピン留めを変更できませんでした"));
    }
  }

  async function remove(decision: Decision) {
    const accepted = await confirmDialog({
      title: `「${decision.title}」を削除しますか`,
      message: "削除しても、履歴から戻せます (管理メンバー)。",
      confirmLabel: "削除",
      danger: true,
    });
    if (!accepted) return;
    setRemoving(decision.id);
    try {
      await api(`/decisions/${decision.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(describeError(err, "削除できませんでした"));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Box>
      <PageHeader
        title="決定事項"
        description="チームで決めたことを時系列で残します"
        action={
          can("decision.create") ? (
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => setEditing({ mode: "create" })}
              sx={{ height: controlHeight }}
            >
              決定事項
            </Button>
          ) : undefined
        }
      />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={1.5}>
        {loading && <ListSkeleton count={4} height={96} />}
        {!loading &&
          decisions.map((decision) => (
            <Card
            key={decision.id}
            title="ダブルクリックで編集"
            onDoubleClick={(event) => {
              if (!can("decision.edit")) return;
              if ((event.target as HTMLElement).closest("button")) return;
              setEditing({ mode: "edit", decision });
            }}
            sx={{ p: 2 }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 600 }}>
                    {decision.title}
                  </Typography>
                  {decision.pinned && (
                    <Chip size="small" label="ピン留め" sx={{ height: 20, fontSize: 11 }} />
                  )}
                  <Typography variant="caption" color="text.secondary">
                    {formatDueWithWeekday(decision.decidedAt)}
                  </Typography>
                </Stack>
                {decision.body && (
                  <Typography
                    variant="body2"
                    sx={{ mt: 1, whiteSpace: "pre-wrap", lineHeight: 1.7, maxWidth: 760 }}
                  >
                    <LinkifyText text={decision.body} />
                  </Typography>
                )}
                {decision.labels.length > 0 && (
                  <Box sx={{ mt: 1 }}>
                    <LabelChips labels={decision.labels} />
                  </Box>
                )}
              </Box>
              {onOpenHistory && (
                <IconButton
                  size="small"
                  aria-label={`${decision.title} の履歴`}
                  onClick={() => onOpenHistory("decision", decision.id)}
                  sx={{ color: "text.secondary" }}
                >
                  <Tooltip title="履歴">
                    <RestoreOutlinedIcon fontSize="small" />
                  </Tooltip>
                </IconButton>
              )}
              <IconButton
                size="small"
                aria-label="コメント"
                onClick={() =>
                  setCommentTarget({ type: "decision", id: decision.id, title: decision.title })
                }
                sx={{ color: "text.secondary" }}
              >
                <ForumOutlinedIcon fontSize="small" />
              </IconButton>
              {can("decision.edit") && (
                <IconButton
                  size="small"
                  aria-label="ピン留め"
                  onClick={() => void togglePin(decision)}
                  color={decision.pinned ? "primary" : "default"}
                >
                  <PushPinIcon fontSize="small" />
                </IconButton>
              )}
              {can("decision.edit") && (
                <IconButton
                  size="small"
                  aria-label="編集"
                  onClick={() => setEditing({ mode: "edit", decision })}
                >
                  <EditOutlinedIcon fontSize="small" />
                </IconButton>
              )}
              {(can("decision.delete") ||
                (decision.createdBy != null &&
                  decision.createdBy === currentUserId &&
                  can("decision.edit"))) && (
                <IconButton
                  size="small"
                  aria-label={`${decision.title} を削除`}
                  disabled={removing === decision.id}
                  onClick={() => void remove(decision)}
                  sx={{ color: "text.secondary" }}
                >
                  <DeleteOutlinedIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && decisions.length === 0 && (
          <Empty>
            決定事項はまだありません
            <Box component="span" sx={{ display: "block", mt: 0.5, fontSize: 12 }}>
              ここに決定を残しておけば、後からでも理由と経緯を確認できます。
            </Box>
          </Empty>
        )}
      </Stack>

      <CommentsDialog
        target={commentTarget}
        version={version}
        onClose={() => setCommentTarget(null)}
      />

      <DecisionDialog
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

function DecisionDialog({
  editing,
  groupId,
  onClose,
  onSaved,
}: {
  editing: Editing;
  groupId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const current = editing?.mode === "edit" ? editing.decision : null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [decidedAt, setDecidedAt] = useState(today());
  const [pinned, setPinned] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 書きかけがあるまま背景タップ・Esc で消えないように、閉じる前に確認する。
  const dirty =
    title.trim() !== (current?.title ?? "") ||
    body !== (current?.body ?? "") ||
    pinned !== (current?.pinned ?? false) ||
    labels.join(",") !== (current?.labels ?? []).join(",");
  const handleClose = useDirtyClose(dirty, onClose);

  useEffect(() => {
    if (!editing) return;
    setTitle(current?.title ?? "");
    setBody(current?.body ?? "");
    setDecidedAt(current?.decidedAt ?? today());
    setPinned(current?.pinned ?? false);
    setLabels(current?.labels ?? []);
    setError(null);
  }, [editing, current]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const payload = JSON.stringify({
      title,
      body,
      decidedAt,
      pinned,
      labels,
      ...(current ? {} : { groupId }),
    });
    try {
      if (current) {
        await api(`/decisions/${current.id}`, { method: "PATCH", body: payload });
      } else {
        await api("/decisions", { method: "POST", body: payload });
      }
      await onSaved();
    } catch {
      setError("保存できませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!editing} onClose={handleClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 600 }}>
        {current ? "決定事項を編集" : "決定事項を追加"}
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
            <PropertyGrid
              columns={1}
              cells={[
                {
                  content: (
                    <DateTimeField
                      label="決定日"
                      value={decidedAt}
                      onChange={setDecidedAt}
                      dateOnly
                      quick
                      required
                    />
                  ),
                },
              ]}
            />
            <TextField
              label="内容 (markdown)"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              multiline
              minRows={6}
              fullWidth
              slotProps={{ htmlInput: { maxLength: TEXT_LIMITS.decisionBody } }}
              helperText={`${body.length.toLocaleString()} / ${TEXT_LIMITS.decisionBody.toLocaleString()}`}
            />
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                ラベル
              </Typography>
              <LabelEditor
                value={labels}
                onChange={setLabels}
                suggestText={() => `${title} ${body}`}
              />
            </Box>
            <Button
              size="small"
              variant={pinned ? "contained" : "outlined"}
              onClick={() => setPinned((value) => !value)}
              sx={{ alignSelf: "flex-start" }}
            >
              {pinned ? "ピン留め中" : "ピン留めする"}
            </Button>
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
