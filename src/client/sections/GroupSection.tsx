import AddIcon from "@mui/icons-material/Add";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import LoginIcon from "@mui/icons-material/Login";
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
  FormControlLabel,
  Skeleton,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Group } from "../../shared/domain";
import type { AppRole } from "../../shared/tasks";
import { api, ApiError, cacheGet } from "../api";
import { Empty } from "../PageHeader";
import { navigate } from "../router";

type GroupRow = Group & { memberCount: number };

/** グループ一覧と作成。/home に埋め込んで使う。 */
export function GroupSection({ role, isAdmin }: { role: AppRole; isAdmin: boolean }) {
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const load = useCallback(async () => {
    const cached = cacheGet<{ groups: GroupRow[] }>("/groups");
    if (cached) {
      setGroups(cached.groups);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ groups: GroupRow[] }>("/groups");
      setGroups(data.groups);
      setError(null);
    } catch {
      setError("グループを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const staff = role === "owner" || isAdmin;

  return (
    <Box>
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          mx: { xs: -2, md: -4 },
          px: { xs: 2, md: 4 },
          mb: 1.5,
          pb: 1,
          gap: 1,
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Typography variant="h6">グループ</Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button
          variant="outlined"
          size="small"
          startIcon={<LoginIcon />}
          onClick={() => setJoining(true)}
          sx={{ height: 34 }}
        >
          招待コードで参加
        </Button>
        {staff && (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={() => setCreating(true)}
            sx={{ height: 34 }}
          >
            グループを作成
          </Button>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={1}>
        {loading &&
          [0, 1, 2].map((key) => (
            <Skeleton key={key} variant="rounded" height={84} sx={{ borderRadius: 1 }} />
          ))}
        {!loading &&
          groups.map((group, index) => (
          <Card
            key={group.id}
            onClick={() => navigate(`/groups/${group.id}`)}
            sx={{
              p: 2,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              animation: `ocFadeUp 320ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(index, 8) * 40}ms backwards`,
              "&:hover": { bgcolor: "action.hover" },
            }}
          >
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{group.name}</Typography>
                {group.isPublic && (
                  <Chip size="small" label="全員に公開" sx={{ height: 20, fontSize: 11 }} />
                )}
              </Stack>
              {group.description && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {group.description}
                </Typography>
              )}
              <Typography variant="caption" color="text.secondary">
                {group.memberCount} 人
              </Typography>
            </Box>
            <ChevronRightIcon sx={{ color: "text.secondary" }} />
          </Card>
        ))}
        {!loading && groups.length === 0 && (
          <Empty>
            {staff ? "グループがありません。作成してください。" : "割り当てられたグループはありません。"}
          </Empty>
        )}
      </Stack>

      {staff && (
        <CreateGroupDialog
          open={creating}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false);
            await load();
          }}
        />
      )}

      <JoinGroupDialog
        open={joining}
        onClose={() => setJoining(false)}
        onJoined={async (groupId) => {
          setJoining(false);
          await load();
          navigate(`/groups/${groupId}`);
        }}
      />
    </Box>
  );
}

/** 招待コードを入力してグループに参加する。コードを持っている人なら誰でも参加できる。 */
function JoinGroupDialog({
  open,
  onClose,
  onJoined,
}: {
  open: boolean;
  onClose: () => void;
  onJoined: (groupId: string) => Promise<void>;
}) {
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setInviteCode("");
      setError(null);
    }
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!inviteCode.trim()) return;
    try {
      const data = await api<{ group: { id: string } }>("/groups/join", {
        method: "POST",
        body: JSON.stringify({ inviteCode: inviteCode.trim() }),
      });
      await onJoined(data.group.id);
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      if (status === 404) setError("招待コードが正しくありません");
      else if (status === 409) setError("すでにこのグループに参加しています");
      else setError("参加できませんでした");
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 600 }}>招待コードで参加</DialogTitle>
      <Box component="form" onSubmit={submit}>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label="招待コード"
              value={inviteCode}
              onChange={(event) => setInviteCode(event.target.value)}
              autoFocus
              fullWidth
              slotProps={{ htmlInput: { maxLength: 40, "aria-label": "招待コード" } }}
            />
            <Typography variant="caption" color="text.secondary">
              グループの Admin から共有されたコードを入力してください。
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>キャンセル</Button>
          <Button type="submit" variant="contained" disabled={!inviteCode.trim()}>
            参加する
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function CreateGroupDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setDescription("");
      setIsPublic(false);
      setError(null);
    }
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await api("/groups", {
        method: "POST",
        body: JSON.stringify({ name, description: description || null, isPublic }),
      });
      await onSaved();
    } catch {
      setError("作成できませんでした");
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 600 }}>グループを作成</DialogTitle>
      <Box component="form" onSubmit={submit}>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label="名前"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
              fullWidth
            />
            <TextField
              label="説明"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              fullWidth
            />
            <FormControlLabel
              sx={{ m: 0 }}
              control={
                <Switch checked={isPublic} onChange={(event) => setIsPublic(event.target.checked)} />
              }
              label={
                <Stack spacing={0.25}>
                  <Typography variant="body2">全員に公開する</Typography>
                  <Typography variant="caption" color="text.secondary">
                    未所属のメンバーも一覧から閲覧できます (編集はメンバーのみ)。
                  </Typography>
                </Stack>
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" disabled={!name.trim()}>
            作成
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
