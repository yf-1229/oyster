import AlternateEmailIcon from "@mui/icons-material/AlternateEmail";
import AddReactionOutlinedIcon from "@mui/icons-material/AddReactionOutlined";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  COMMENT_TARGET_LABELS,
  REACTION_EMOJIS,
  type Comment,
  type CommentTargetType,
} from "../shared/comments";
import { api } from "./api";
import { useConfirm } from "./confirm";
import { LinkifyText } from "./LinkifyText";
import { BouncingDots } from "./Loading";
import { usePermissions } from "./permissions";
import { borderTokens, glassSurface } from "./theme";

type ThreadResponse = {
  comments: Comment[];
  members: Array<{ id: string; name: string }>;
};

function timeLabel(value: string) {
  return new Date(value).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 対象 (タスク・決定事項・議事録・ファイル) に付くコメント欄。 */
export function CommentThread({
  targetType,
  targetId,
  version = 0,
  dense = false,
}: {
  targetType: CommentTargetType;
  targetId: string;
  version?: number;
  dense?: boolean;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [members, setMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mentionAnchor, setMentionAnchor] = useState<HTMLElement | null>(null);
  const [reactionAnchor, setReactionAnchor] = useState<HTMLElement | null>(null);
  const [reactionTarget, setReactionTarget] = useState<string | null>(null);
  const confirmDialog = useConfirm();
  const { can, loading: permissionsLoading } = usePermissions();
  const canComment = can("comment.create");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<ThreadResponse>(
        `/comments?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`,
      );
      setComments(data.comments);
      setMembers(data.members);
      setError(null);
    } catch {
      setError("コメントを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [targetId, targetType]);

  // 対象が変わったときだけ入力をリセットする。version で下書きを消さない。
  useEffect(() => {
    setDraft("");
    setEditingId(null);
  }, [targetId, targetType]);

  useEffect(() => {
    void load();
  }, [load, version]);

  function insertMention(name: string) {
    setMentionAnchor(null);
    setDraft((current) => {
      const spacer = current && !current.endsWith(" ") && !current.endsWith("\n") ? " " : "";
      return `${current}${spacer}@${name} `;
    });
    inputRef.current?.focus();
  }

  async function submit() {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ comment?: Comment }>("/comments", {
        method: "POST",
        body: JSON.stringify({ targetType, targetId, body }),
      });
      if (data.comment) setComments((current) => [...current, data.comment!]);
      setDraft("");
    } catch {
      setError("コメントを投稿できませんでした");
    } finally {
      setBusy(false);
    }
  }

  function onComposeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  }

  async function toggleReaction(commentId: string, emoji: string) {
    setReactionAnchor(null);
    try {
      const data = await api<{ reactions: Comment["reactions"] }>(
        `/comments/${commentId}/reactions`,
        { method: "POST", body: JSON.stringify({ emoji }) },
      );
      setComments((current) =>
        current.map((item) =>
          item.id === commentId ? { ...item, reactions: data.reactions } : item,
        ),
      );
    } catch {
      setError("リアクションを更新できませんでした");
    }
  }

  function startEdit(comment: Comment) {
    setEditingId(comment.id);
    setEditDraft(comment.body);
  }

  async function saveEdit(commentId: string) {
    const body = editDraft.trim();
    if (!body) return;
    setBusy(true);
    try {
      const data = await api<{ comment?: Comment }>(`/comments/${commentId}`, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      if (data.comment) {
        setComments((current) =>
          current.map((item) => (item.id === commentId ? data.comment! : item)),
        );
      }
      setEditingId(null);
    } catch {
      setError("コメントを更新できませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function remove(comment: Comment) {
    const ok = await confirmDialog({
      title: "このコメントを削除しますか",
      confirmLabel: "削除",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/comments/${comment.id}`, { method: "DELETE" });
      setComments((current) => current.filter((item) => item.id !== comment.id));
    } catch {
      setError("コメントを削除できませんでした");
    }
  }

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: dense ? 1 : 1.5 }}>
        <ForumOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>コメント</Typography>
        <Chip size="small" label={comments.length} sx={{ height: 20, fontSize: 11 }} />
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading && comments.length === 0 ? (
        <Box sx={{ py: 2, color: "text.secondary" }}>
          <BouncingDots />
        </Box>
      ) : comments.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 1.5 }}>
          まだコメントはありません。質問や補足を残せます。
        </Typography>
      ) : (
        <Stack
          sx={{
            ...glassSurface,
            borderRadius: "var(--oc-radius-surface)",
            bgcolor: "background.paper",
            overflow: "hidden",
            px: 1.5,
            py: 0.5,
            mb: 1.5,
          }}
        >
          {comments.map((comment) => {
            const initial = (comment.author?.name ?? "?").slice(0, 1).toUpperCase();
            const edited = comment.updatedAt !== comment.createdAt;
            return (
              <Box key={comment.id} sx={{ py: 1.5 }}>
                <Stack direction="row" spacing={1.25} sx={{ alignItems: "flex-start" }}>
                  <Avatar
                    sx={{
                      width: 28,
                      height: 28,
                      fontSize: 12,
                      fontWeight: 700,
                      bgcolor: "action.hover",
                      color: "text.primary",
                    }}
                  >
                    {initial}
                  </Avatar>
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Stack
                      direction="row"
                      sx={{ alignItems: "baseline", columnGap: 1, flexWrap: "wrap" }}
                    >
                      <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
                        {comment.author?.name ?? "退会したユーザー"}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {timeLabel(comment.createdAt)}
                        {edited ? " (編集済み)" : ""}
                      </Typography>
                    </Stack>

                    {editingId === comment.id ? (
                      <Box sx={{ mt: 1 }}>
                        <TextField
                          fullWidth
                          multiline
                          minRows={2}
                          maxRows={8}
                          size="small"
                          value={editDraft}
                          onChange={(event) => setEditDraft(event.target.value)}
                          slotProps={{ htmlInput: { maxLength: 2000 } }}
                        />
                        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                          <Button
                            size="small"
                            variant="contained"
                            disabled={busy || !editDraft.trim()}
                            onClick={() => void saveEdit(comment.id)}
                          >
                            保存
                          </Button>
                          <Button
                            size="small"
                            sx={{ color: "text.secondary" }}
                            onClick={() => setEditingId(null)}
                          >
                            キャンセル
                          </Button>
                        </Stack>
                      </Box>
                    ) : (
                      <Typography
                        variant="body2"
                        sx={{
                          mt: 0.5,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          lineHeight: 1.7,
                        }}
                      >
                        <LinkifyText text={comment.body} />
                      </Typography>
                    )}

                    <Stack
                      direction="row"
                      sx={{ mt: 0.75, alignItems: "center", gap: 0.5, flexWrap: "wrap" }}
                    >
                      {comment.reactions.map((reaction) => (
                        <Chip
                          key={reaction.emoji}
                          size="small"
                          label={`${reaction.emoji} ${reaction.count}`}
                          variant={reaction.mine ? "filled" : "outlined"}
                          onClick={() => void toggleReaction(comment.id, reaction.emoji)}
                          sx={{ height: 24, fontSize: 12, cursor: "pointer" }}
                        />
                      ))}
                      {canComment && (
                        <Tooltip title="リアクション">
                          <IconButton
                            size="small"
                            aria-label="リアクションを追加"
                            onClick={(event) => {
                              setReactionTarget(comment.id);
                              setReactionAnchor(event.currentTarget);
                            }}
                            sx={{ color: "text.secondary" }}
                          >
                            <AddReactionOutlinedIcon sx={{ fontSize: 16 }} />
                          </IconButton>
                        </Tooltip>
                      )}
                      {comment.canEdit && editingId !== comment.id && (
                        <Tooltip title="編集">
                          <IconButton
                            size="small"
                            aria-label="コメントを編集"
                            onClick={() => startEdit(comment)}
                            sx={{ color: "text.secondary" }}
                          >
                            <EditOutlinedIcon sx={{ fontSize: 15 }} />
                          </IconButton>
                        </Tooltip>
                      )}
                      {comment.canDelete && (
                        <Tooltip title="削除">
                          <IconButton
                            size="small"
                            aria-label="コメントを削除"
                            onClick={() => void remove(comment)}
                            sx={{ color: "text.secondary" }}
                          >
                            <DeleteOutlinedIcon sx={{ fontSize: 15 }} />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>
                  </Box>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}

      {permissionsLoading ? null : canComment ? (
        <Box>
          <TextField
            fullWidth
            multiline
            minRows={dense ? 2 : 3}
            maxRows={8}
            size="small"
            placeholder="コメントを書く (@名前 でメンション)"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onComposeKeyDown}
            inputRef={inputRef}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />
          <Stack
            direction="row"
            sx={{ mt: 1, alignItems: "center", gap: 1, flexWrap: "wrap" }}
          >
            <Button
              size="small"
              startIcon={<AlternateEmailIcon sx={{ fontSize: 16 }} />}
              onClick={(event) => setMentionAnchor(event.currentTarget)}
              disabled={members.length === 0}
              sx={{ color: "text.secondary" }}
            >
              メンション
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ flexGrow: 1 }}>
              {draft.length > 0 ? `${draft.length} / 2000` : "⌘ / Ctrl + Enter で投稿"}
            </Typography>
            <Button
              variant="contained"
              size="small"
              startIcon={<SendOutlinedIcon sx={{ fontSize: 16 }} />}
              disabled={busy || !draft.trim()}
              onClick={() => void submit()}
            >
              投稿
            </Button>
          </Stack>
        </Box>
      ) : (
        // 権限の外は点罫。線で「ここから先には進めない」と言う。
        <Box sx={{ border: borderTokens.limit, borderRadius: "var(--oc-radius-surface)", px: 1.5, py: 1 }}>
          <Typography variant="caption" color="text.secondary">
            閲覧のみのためコメントは投稿できません。
          </Typography>
        </Box>
      )}

      <Menu
        anchorEl={mentionAnchor}
        open={!!mentionAnchor}
        onClose={() => setMentionAnchor(null)}
        disableRestoreFocus
      >
        {members.map((member) => (
          <MenuItem key={member.id} onClick={() => insertMention(member.name)}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Avatar sx={{ width: 22, height: 22, fontSize: 11 }}>
                {member.name.slice(0, 1).toUpperCase()}
              </Avatar>
              <Typography variant="body2">{member.name}</Typography>
            </Stack>
          </MenuItem>
        ))}
      </Menu>

      <Menu
        anchorEl={reactionAnchor}
        open={!!reactionAnchor}
        onClose={() => setReactionAnchor(null)}
        disableRestoreFocus
        slotProps={{ paper: { sx: { px: 0.5, py: 0.25 } } }}
      >
        <Stack direction="row">
          {REACTION_EMOJIS.map((emoji) => (
            <MenuItem
              key={emoji}
              onClick={() => {
                if (reactionTarget) void toggleReaction(reactionTarget, emoji);
              }}
              sx={{ minWidth: 44, justifyContent: "center", fontSize: 20, px: 1 }}
            >
              {emoji}
            </MenuItem>
          ))}
        </Stack>
      </Menu>
    </Box>
  );
}

/** 決定事項・議事録など一覧から開くコメントのダイアログ。 */
export function CommentsDialog({
  target,
  version = 0,
  onClose,
}: {
  target: {
    type: CommentTargetType;
    id: string;
    title: string;
  } | null;
  version?: number;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!target} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ position: "relative", pr: 6, pb: 1 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 700 }}>
          {target ? COMMENT_TARGET_LABELS[target.type] : "コメント"}
        </Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {target?.title ?? ""}
        </Typography>
        <IconButton
          size="small"
          aria-label="閉じる"
          onClick={onClose}
          sx={{ position: "absolute", right: 12, top: 12, color: "text.secondary" }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        {target && (
          <CommentThread
            key={`${target.type}:${target.id}`}
            targetType={target.type}
            targetId={target.id}
            version={version}
            dense
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
