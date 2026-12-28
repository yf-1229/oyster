import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import CloudDoneOutlinedIcon from "@mui/icons-material/CloudDoneOutlined";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import DownloadIcon from "@mui/icons-material/Download";
import { Alert, Box, Chip, IconButton, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AttachmentDetail } from "../shared/domain";
import { isSpreadsheetFile } from "../shared/files";
import { TEXT_LIMITS, formatBytes, MAX_FILE_BYTES } from "../shared/limits";
import { TASK_STATUSES, TASK_STATUS_LABELS, type SessionUser, type TaskStatus } from "../shared/tasks";
import { api } from "./api";
import { LimitChip, LineGauge } from "./borders";
import { borderTokens } from "./theme";
import { CommentThread } from "./Comments";
import { describeError } from "./errors";
import { MarkdownEditor } from "./MarkdownEditor";
import { MarkdownView } from "./InlineMarkdown";
import { usePermissions } from "./permissions";
import { SpreadsheetPreview } from "./SpreadsheetPreview";

/** Notion 風の罫線なし入力。 */
const plainInput = {
  "& .MuiInputLabel-root": { display: "none" },
  "& .MuiOutlinedInput-root": {
    bgcolor: "transparent",
    px: 0,
    "& .MuiOutlinedInput-notchedOutline": { border: "none !important" },
    "&.Mui-focused": { boxShadow: "inset 0 -1px 0 0 var(--mui-palette-primary-main)" },
  },
} as const;

export function FileDetailPage({
  fileId,
  onBack,
  onChanged,
  onDirtyChange,
  onSaveReady,
  version = 0,
}: {
  fileId: string;
  onBack: () => void;
  onChanged: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** 未保存の変更を今すぐ保存する関数を親に渡す (画面を離れる前の確認で使う)。 */
  onSaveReady?: (save: () => Promise<void>) => void;
  version?: number;
}) {
  const [file, setFile] = useState<AttachmentDetail | null>(null);
  const [filename, setFilename] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saved = useRef({ filename: "", status: "todo" as TaskStatus, body: "" });
  const [me, setMe] = useState<{ id: string; name: string } | null>(null);
  const { can } = usePermissions();
  const canEdit = can("file.edit");

  const load = useCallback(async () => {
    try {
      const data = await api<{ attachment: AttachmentDetail }>(`/files/${fileId}`);
      const next = data.attachment;
      setFile(next);
      setFilename(next.filename);
      setStatus(next.status);
      setBody(next.bodyMarkdown ?? "");
      saved.current = {
        filename: next.filename,
        status: next.status,
        body: next.bodyMarkdown ?? "",
      };
      setError(null);
      setSaveState("idle");
    } catch {
      setError("ファイルを取得できませんでした");
    }
  }, [fileId]);

  useEffect(() => {
    void load();
  }, [load]);

  const editable = file?.editable ?? false;
  const collabActive = !!(file && editable && canEdit && me);

  useEffect(() => {
    if (!file || !editable || !canEdit || me) return;
    api<{ user: SessionUser }>("/me")
      .then((data) => setMe({ id: data.user.id, name: data.user.name }))
      .catch(() => undefined);
  }, [file, editable, canEdit, me]);

  const bodyDirty = editable && !collabActive && body !== saved.current.body;
  const dirty =
    canEdit &&
    !!file &&
    (filename !== saved.current.filename || status !== saved.current.status || bodyDirty);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  // オートセーブ: 変更を 700ms デバウンスして保存する。
  //
  // 画面を離れたときにデバウンスを捨てると、直近の入力がそのまま消える。
  // 予約した保存内容を ref に残し、離脱時 (unmount) と親からの要求で
  // 残りを必ず書き出す。
  const pending = useRef<null | { id: string; payload: Record<string, unknown>; snapshot: typeof saved.current }>(null);

  const flush = useCallback(async () => {
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    setSaveState("saving");
    try {
      await api(`/files/${job.id}`, { method: "PATCH", body: JSON.stringify(job.payload) });
      saved.current = job.snapshot;
      setSaveError(null);
      setSaveState("saved");
      onChanged();
    } catch (err) {
      pending.current = job;
      setSaveError(describeError(err, "保存できませんでした"));
      setSaveState("error");
      throw err;
    }
  }, [onChanged]);

  useEffect(() => {
    if (!file || !canEdit) return;
    if (
      filename === saved.current.filename &&
      status === saved.current.status &&
      !bodyDirty
    ) {
      return;
    }
    const snapshot = {
      filename,
      status,
      body: editable && !collabActive ? body : saved.current.body,
    };
    const payload: Record<string, unknown> = { filename, status };
    if (editable && !collabActive) payload.bodyMarkdown = body;
    pending.current = { id: file.id, payload, snapshot };
    setSaveState("saving");
    const timer = setTimeout(() => {
      void flush().catch(() => undefined);
    }, 700);
    return () => clearTimeout(timer);
  }, [file, filename, status, body, editable, canEdit, collabActive, bodyDirty, flush]);

  // 親 (グループ画面) が「保存して移動」を出せるように、flush を渡す。
  useEffect(() => {
    onSaveReady?.(flush);
  }, [flush, onSaveReady]);

  // 画面から外れるときは、予約した保存を捨てずに書き出す。
  useEffect(
    () => () => {
      void flush().catch(() => undefined);
    },
    [flush],
  );

  if (!file) {
    return (
      <Box>
        {error ? (
          <Alert severity="error">{error}</Alert>
        ) : (
          <Typography color="text.secondary">読み込み中...</Typography>
        )}
      </Box>
    );
  }

  const spreadsheet = isSpreadsheetFile(file.filename, file.contentType);
  const image = file.contentType.startsWith("image/");
  // 抽出時の切り詰めは保存していないので、上限ちょうどの長さで判定する。
  const truncated = file.bodyTruncated ?? (file.bodyMarkdown?.length ?? 0) >= TEXT_LIMITS.documentBody;
  const kind = file.url
    ? "共有リンク"
    : spreadsheet
      ? "スプレッドシート"
      : image
        ? "画像"
        : file.editable
          ? "Markdown"
          : "添付ファイル";

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <IconButton aria-label="戻る" onClick={onBack} sx={{ color: "text.secondary" }}>
          <ArrowBackIcon />
        </IconButton>
        <Typography variant="caption" color="text.secondary">
          {kind}
        </Typography>
        {canEdit ? (
          <Chip
            size="small"
            icon={
              saveState === "error" ? (
                <CloudOffOutlinedIcon />
              ) : saveState === "saving" ? undefined : (
                <CloudDoneOutlinedIcon />
              )
            }
            label={
              saveState === "error"
                ? "保存できませんでした"
                : saveState === "saving"
                  ? "保存中…"
                  : saveState === "saved"
                    ? "保存しました"
                    : "オートセーブ"
            }
            color={saveState === "error" ? "error" : "default"}
            variant={saveState === "error" ? "filled" : "outlined"}
            sx={{ height: 22, fontSize: 11 }}
          />
        ) : (
          <LimitChip label="閲覧のみ" />
        )}
        <Box sx={{ flexGrow: 1 }} />
        {!file.url && (
          <IconButton
            aria-label="ダウンロード"
            component="a"
            href={`/api/files/${file.id}/download`}
            sx={{ color: "text.secondary" }}
          >
            <DownloadIcon />
          </IconButton>
        )}
      </Stack>

      {/* 上限 25MB のうち、このファイルが使っている分を罫線 1 本で示す。 */}
      {file.size > 0 && (
        <Box sx={{ mb: 1.5 }}>
          <LineGauge
            value={file.size}
            max={MAX_FILE_BYTES}
            label={`${formatBytes(file.size)} / ${formatBytes(MAX_FILE_BYTES)}`}
          />
        </Box>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }}>
          {error}
        </Alert>
      )}

      {canEdit && saveState === "error" && saveError && (
        <Alert severity="error" sx={{ mb: 1.5 }}>
          {saveError}
        </Alert>
      )}

      <Stack spacing={1}>
        <TextField
          value={filename}
          onChange={(event) => setFilename(event.target.value)}
          placeholder="タイトル"
          fullWidth
          slotProps={{
            htmlInput: {
              "aria-label": "タイトル",
              maxLength: TEXT_LIMITS.title,
              readOnly: !canEdit,
            },
          }}
          sx={{
            ...plainInput,
            "& input": { fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em" },
          }}
        />

        <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <TextField
            select
            value={status}
            onChange={(event) => setStatus(event.target.value as TaskStatus)}
            disabled={!canEdit}
            sx={{ ...plainInput, minWidth: 150 }}
            slotProps={{
              select: {
                renderValue: (value) => TASK_STATUS_LABELS[value as TaskStatus],
                inputProps: { "aria-label": "ステータス" },
              },
              input: {
                startAdornment: (
                  <CheckCircleOutlinedIcon sx={{ fontSize: 18, mr: 1, color: "text.secondary" }} />
                ),
              },
            }}
          >
            {TASK_STATUSES.map((value) => (
              <MenuItem key={value} value={value}>
                {TASK_STATUS_LABELS[value]}
              </MenuItem>
            ))}
          </TextField>
        </Stack>

        <Box sx={{ mt: 1 }}>
          {file.editable ? (
            <>
              {truncated && (
                <Alert severity="warning">
                  本文は {TEXT_LIMITS.documentBody.toLocaleString()} 文字で切り詰められています
                </Alert>
              )}
              {canEdit ? (
                <MarkdownEditor
                  value={body}
                  onChange={setBody}
                  placeholder="書く…"
                  maxLength={TEXT_LIMITS.documentBody}
                  collab={
                    collabActive && me
                      ? { docId: `file:${file.id}`, userId: me.id, userName: me.name }
                      : undefined
                  }
                />
              ) : (
                body ? (
                  // 編集権限が無い本文は点罫の面に収める (読むだけ)。
                  <Box sx={{ border: borderTokens.limit, borderRadius: "var(--oc-radius-surface)", p: 1.5 }}>
                    <MarkdownView body={body} />
                  </Box>
                ) : (
                  <Typography color="text.secondary">本文はありません</Typography>
                )
              )}
            </>
          ) : spreadsheet ? (
            /* 格子 (表) は丸い面の内側に収める。面そのものは SpreadsheetPreview が持つので、
               ここでは角をクリップするだけにして二重の面を作らない。 */
            <Box sx={{ borderRadius: "var(--oc-radius-surface)", overflow: "hidden" }}>
              <SpreadsheetPreview attachment={file} />
            </Box>
          ) : image ? (
            <Box
              component="img"
              src={`/api/files/${file.id}/download`}
              alt={file.filename}
              sx={{
                maxWidth: "100%",
                maxHeight: 480,
                border: borderTokens.line,
                borderRadius: "var(--oc-radius-surface)",
                display: "block",
              }}
            />
          ) : (
            <Alert severity="info">
              この形式はアプリ内で編集できません。ダウンロードして開いてください。
            </Alert>
          )}
        </Box>

        <Box sx={{ mt: 2 }}>
          <CommentThread targetType="attachment" targetId={file.id} version={version} />
        </Box>
      </Stack>
    </Box>
  );
}
