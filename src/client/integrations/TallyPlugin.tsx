import PollOutlinedIcon from "@mui/icons-material/PollOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import type { TallySnapshot } from "../../shared/domain";
import { PRODUCT_NAME } from "../../shared/brand";
import { api } from "../api";
import { LinkifyText } from "../LinkifyText";
import { PluginCard, type PluginStatus } from "./PluginCard";

type TallyState = {
  configured: boolean;
  formId: string | null;
  snapshot: TallySnapshot | null;
};

function submissionCount(payload: unknown): number {
  if (!payload || typeof payload !== "object") return 0;
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.submissions)) return record.submissions.length;
  if (Array.isArray(record.data)) return record.data.length;
  if (Array.isArray(record.questions)) return record.questions.length;
  return 0;
}

/** Tally の回答エントリ一覧を取り出す。 */
function tallySubmissions(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  const list = Array.isArray(record.submissions)
    ? record.submissions
    : Array.isArray(record.data)
      ? record.data
      : [];
  return list.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
}

/** 自由回答 (テキスト入力) だけを抽出する。選択肢回答や回答 ID などは表示しない。 */
function freeTextAnswers(payload: unknown): Array<{ question: string; answer: string }> {
  const answers: Array<{ question: string; answer: string }> = [];
  for (const submission of tallySubmissions(payload)) {
    const responses = Array.isArray(submission.responses) ? (submission.responses as unknown[]) : [];
    for (const response of responses) {
      if (!response || typeof response !== "object") continue;
      const record = response as Record<string, unknown>;
      if (typeof record.value !== "string") continue;
      const answer = record.value.trim();
      if (!answer) continue;
      const question = record.question as Record<string, unknown> | undefined;
      const label =
        typeof question?.label === "string" && question.label
          ? question.label
          : typeof record.questionId === "string"
            ? record.questionId
            : "";
      answers.push({ question: label, answer });
    }
  }
  return answers;
}

/** 連携タブの Tally プラグイン。アンケートフォーム Tally の回答を取り込めるようにする。 */
export function TallyPlugin({ version = 0 }: { version?: number }) {
  const [tally, setTally] = useState<TallyState>({ configured: false, formId: null, snapshot: null });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setTally(await api<TallyState>("/tally"));
    } catch {
      setTally({ configured: false, formId: null, snapshot: null });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  const status: PluginStatus = !tally.configured
    ? "unlinked"
    : tally.snapshot
      ? "connected"
      : "pending";

  const freeAnswers = tally.snapshot ? freeTextAnswers(tally.snapshot.payload) : [];

  return (
    <PluginCard
      icon={<PollOutlinedIcon />}
      name="Tally"
      status={status}
      summary={
        tally.configured
          ? `アンケートフォーム Tally の回答を、${PRODUCT_NAME} のアンケート分析 (自動ラベル・集計) に取り込めます。`
          : `アンケートフォーム Tally の回答を、${PRODUCT_NAME} に取り込めるようにします。自分のアカウントの API キーとフォーム ID で連携します。`
      }
      caption={
        tally.configured
          ? tally.snapshot
            ? `最終取得: ${new Date(tally.snapshot.fetchedAt).toLocaleString("ja-JP")} / ${submissionCount(tally.snapshot.payload)} 件`
            : "まだ回答を取得していません。「設定」から「更新」で取得できます。"
          : undefined
      }
      actions={
        <>
          <Button
            variant={tally.configured ? "outlined" : "contained"}
            onClick={() => setSettingsOpen(true)}
          >
            {tally.configured ? "設定" : "設定する"}
          </Button>
        </>
      }
    >
      <TallySettingsDialog
        open={settingsOpen}
        tally={tally}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => void load()}
      />
      {tally.configured && freeAnswers.length > 0 && (
        <Box sx={{ mt: 2, maxHeight: 220, overflowY: "auto" }}>
          {freeAnswers.map((entry, index) => (
            <Box key={index} sx={{ mt: index === 0 ? 0 : 1 }}>
              {entry.question && (
                <Typography variant="caption" color="text.secondary">
                  {entry.question}
                </Typography>
              )}
              <Typography
                variant="body2"
                sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
              >
                <LinkifyText text={entry.answer} />
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </PluginCard>
  );
}

function TallySettingsDialog({
  open,
  tally,
  onClose,
  onSaved,
}: {
  open: boolean;
  tally: TallyState;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [formId, setFormId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setApiKey("");
    setFormId(tally.formId ?? "");
    setError(null);
  }, [open, tally.formId]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/tally/settings", {
        method: "POST",
        body: JSON.stringify({ apiKey: apiKey || undefined, formId }),
      });
      onSaved();
      onClose();
    } catch {
      setError("Tally の設定を保存できませんでした。API キーとフォーム ID を確認してください。");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    try {
      await api("/tally/settings", { method: "DELETE" });
      onSaved();
      onClose();
    } catch {
      setError("Tally の連携を解除できませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      await api("/tally/refresh", { method: "POST" });
      onSaved();
    } catch {
      setError("Tally から取得できませんでした。API キーとフォーム ID を確認してください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Tally との連携</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body2" color="text.secondary">
            Tally の「Settings → Integrations → API keys」で発行した API キーと、フォーム URL
            の tally.so/r/ 以降 (例: nPKrb2) を入力してください。
          </Typography>
          <TextField
            size="small"
            type="password"
            label="API キー"
            placeholder={tally.configured ? "設定済み (変更する場合のみ入力)" : ""}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
            fullWidth
          />
          <TextField
            size="small"
            label="フォーム ID"
            value={formId}
            onChange={(event) => setFormId(event.target.value)}
            fullWidth
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, flexWrap: "wrap", gap: 1 }}>
        {tally.configured && (
          <>
            <Button color="error" disabled={busy} onClick={() => void disconnect()}>
              連携を解除
            </Button>
            <Box sx={{ flexGrow: 1 }} />
            <Button startIcon={<RefreshIcon />} disabled={busy} onClick={() => void refresh()}>
              更新
            </Button>
          </>
        )}
        <Button
          variant="contained"
          onClick={() => void save()}
          disabled={busy || !formId.trim() || (!apiKey.trim() && !tally.configured)}
        >
          保存
        </Button>
      </DialogActions>
    </Dialog>
  );
}
