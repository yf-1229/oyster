import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DownloadIcon from "@mui/icons-material/Download";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Attachment, AttachmentDetail } from "../shared/domain";
import { buildMarkdownBundle, isSpreadsheetFile } from "../shared/files";
import { formatBytes, MAX_FILE_BYTES } from "../shared/limits";
import { api, cacheGet } from "./api";
import { describeError } from "./errors";
import { LabelEditor } from "./Labels";
import { LinkFavicon } from "./LinkFavicon";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { controlHeight } from "./theme";

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function FilesPage({
  version,
  groupId,
  onOpenFile,
}: {
  version: number;
  groupId?: string | null;
  onOpenFile: (id: string) => void;
}) {
  const [files, setFiles] = useState<Attachment[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Attachment | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const { can } = usePermissions();
  const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : "";

  const load = useCallback(async () => {
    const cached = cacheGet<{ attachments: Attachment[] }>(`/files${query}`);
    if (cached) {
      setFiles(cached.attachments);
      setError(null);
      setLoading(false);
    }
    try {
      const data = await api<{ attachments: Attachment[] }>(`/files${query}`);
      setFiles(data.attachments);
      setError(null);
    } catch {
      setError("ファイルを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function upload(file: File) {
    setError(null);
    setNotice(null);
    if (file.size > MAX_FILE_BYTES) {
      setError(`上限は ${formatBytes(MAX_FILE_BYTES)} です`);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    if (groupId) form.append("groupId", groupId);
    try {
      await api("/files", { method: "POST", body: form });
      setNotice(`${file.name} をアップロードしました`);
      await load();
    } catch (err) {
      setError(describeError(err, "アップロードできませんでした"));
    }
  }

  async function remove(file: Attachment) {
    if (!(await confirmDialog({ title: `${file.filename} を削除`, message: "削除しますか?", confirmLabel: "削除", danger: true }))) return;
    await api(`/files/${file.id}`, { method: "DELETE" });
    await load();
  }

  async function copySelected() {
    setError(null);
    setNotice(null);
    try {
      const details = await Promise.all(
        [...selected].map((id) => api<{ attachment: AttachmentDetail }>(`/files/${id}`)),
      );
      const { markdown, included, skipped } = buildMarkdownBundle(
        details.map((item) => item.attachment),
      );
      if (included === 0) {
        setError("コピーできる内容がありません");
        return;
      }
      await navigator.clipboard.writeText(markdown);
      setNotice(
        `${included}件をコピーしました${skipped ? `（${skipped}件は内容なしで除外）` : ""}`,
      );
    } catch {
      setError("クリップボードにコピーできませんでした");
    }
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function open(file: Attachment) {
    if (file.url) {
      window.open(file.url, "_blank", "noopener,noreferrer");
      return;
    }
    onOpenFile(file.id);
  }

  return (
    <Box>
      <PageHeader
        title="ファイル"
        description="共有資料をアップロードし、ラベルで整理します (上限 25MB)"
        action={
          <Stack direction="row" spacing={1}>
            <Button
              variant="outlined"
              startIcon={<ContentCopyIcon fontSize="small" />}
              disabled={selected.size === 0}
              onClick={() => void copySelected()}
            >
              Markdownコピー ({selected.size})
            </Button>
            {can("file.upload") && (
              <>
                <input
                  ref={input}
                  type="file"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void upload(file);
                    event.target.value = "";
                  }}
                />
                <Button
                  variant="contained"
                  startIcon={<UploadFileOutlinedIcon fontSize="small" />}
                  onClick={() => input.current?.click()}
                  sx={{ height: controlHeight }}
                >
                  アップロード
                </Button>
              </>
            )}
          </Stack>
        }
      />

      {notice && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={1}>
        {loading && <ListSkeleton count={4} height={72} />}
        {!loading &&
          files.map((file) => (
            <Card key={file.id} sx={{ p: 1.5 }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
              <Checkbox
                size="small"
                checked={selected.has(file.id)}
                onChange={() => toggle(file.id)}
                slotProps={{ input: { "aria-label": `${file.filename} を選択` } }}
              />
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", maxWidth: "100%" }}>
                  {file.url && <LinkFavicon url={file.url} size={18} />}
                  <Box
                    component="button"
                    type="button"
                    onClick={() => open(file)}
                    sx={{
                      all: "unset",
                      cursor: "pointer",
                      minWidth: 0,
                      flexGrow: 1,
                    }}
                  >
                  <Typography
                    sx={{
                      fontSize: 14,
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      "&:hover": { textDecoration: "underline" },
                    }}
                  >
                    {file.filename}
                  </Typography>
                  </Box>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {file.url
                    ? "共有リンク"
                    : `${formatSize(file.size)} / ${new Date(file.createdAt).toLocaleString("ja-JP")}`}
                </Typography>
                <Stack direction="row" sx={{ mt: 0.75, flexWrap: "wrap", gap: 0.5 }}>
                  {file.url && <Chip size="small" label="リンク" sx={{ height: 20, fontSize: 11 }} />}
                  {isSpreadsheetFile(file.filename, file.contentType) && (
                    <Chip size="small" label="表" sx={{ height: 20, fontSize: 11 }} />
                  )}
                  {!file.editable && !file.url && (
                    <Chip size="small" label="編集不可" sx={{ height: 20, fontSize: 11 }} />
                  )}
                  {file.labels.map((label) => (
                    <Chip key={label} size="small" label={label} sx={{ height: 20, fontSize: 11 }} />
                  ))}
                  {file.labels.length === 0 &&
                    file.suggestedLabels.map((label) => (
                      <Chip
                        key={label}
                        size="small"
                        variant="outlined"
                        label={`提案: ${label}`}
                        onClick={can("file.edit") ? () => setEditing(file) : undefined}
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    ))}
                </Stack>
              </Box>
              {can("file.edit") && (
                <IconButton size="small" aria-label="ラベル編集" onClick={() => setEditing(file)}>
                  <EditOutlinedIcon fontSize="small" />
                </IconButton>
              )}
              {file.url ? (
                <Button
                  size="small"
                  onClick={() => open(file)}
                  startIcon={<OpenInNewIcon fontSize="small" />}
                  sx={{ minWidth: 0 }}
                >
                  開く
                </Button>
              ) : (
                <Button
                  size="small"
                  href={`/api/files/${file.id}/download`}
                  startIcon={<DownloadIcon fontSize="small" />}
                  sx={{ minWidth: 0 }}
                >
                  取得
                </Button>
              )}
              {can("file.delete") && (
                <IconButton
                  size="small"
                  aria-label="削除"
                  onClick={() => void remove(file)}
                  sx={{ color: "text.secondary" }}
                >
                  <DeleteOutlinedIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          </Card>
        ))}
        {!loading && files.length === 0 && (
          <Empty>
            ファイルはまだありません
            <Box component="span" sx={{ display: "block", mt: 0.5, fontSize: 12 }}>
              資料をここに置いておけば、グループのメンバーと手軽に共有できます。
            </Box>
          </Empty>
        )}
      </Stack>

      <LabelDialog
        file={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load();
        }}
      />
    </Box>
  );
}

function LabelDialog({
  file,
  onClose,
  onSaved,
}: {
  file: Attachment | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [labels, setLabels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (file) {
      setLabels(file.labels.length ? file.labels : file.suggestedLabels);
      setError(null);
    }
  }, [file]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    try {
      await api(`/files/${file.id}`, { method: "PATCH", body: JSON.stringify({ labels }) });
      await onSaved();
    } catch {
      setError("保存できませんでした");
    }
  }

  return (
    <Dialog open={!!file} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 600 }}>ラベル</DialogTitle>
      <Box component="form" onSubmit={submit}>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <LabelEditor
              value={labels}
              onChange={setLabels}
              suggestText={() => file?.filename ?? ""}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained">
            保存
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
