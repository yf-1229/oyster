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
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import {
  DIGEST_FREQUENCIES,
  DIGEST_LABELS,
  DIGEST_WEEKDAY_LABELS,
  type DigestFrequency,
} from "../shared/digest";
import type { SessionUser } from "../shared/tasks";
import type { Locale } from "../shared/i18n";
import { api } from "./api";
import { authClient } from "./auth-client";
import { describeError } from "./errors";
import { useLocale } from "./i18n";
import { PageHeader } from "./PageHeader";

type Accounts = { google: boolean; googleEnabled: boolean };

function otpError(error: { code?: string }, fallback: string) {
  if (error.code === "OTP_EXPIRED") return "認証コードの有効期限が切れています。再送信してください。";
  if (error.code === "TOO_MANY_ATTEMPTS") return "試行回数が多すぎます。認証コードを再送信してください。";
  return fallback;
}

export function PersonalSettingsPage({
  user,
  onUserChanged,
}: {
  user: SessionUser;
  onUserChanged: (user: SessionUser) => void;
}) {
  const [name, setName] = useState(user.name);
  const [aiEnabled, setAiEnabled] = useState(user.aiEnabled ?? true);
  const [digestFrequency, setDigestFrequency] = useState<DigestFrequency>(user.digestFrequency ?? "off");
  const [digestHour, setDigestHour] = useState(user.digestHour ?? 9);
  const [digestWeekday, setDigestWeekday] = useState(user.digestWeekday ?? 1);
  const [digestBusy, setDigestBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Google 連携のコールバック (?google=...) で戻ってきたときの通知
  const [notice, setNotice] = useState<string | null>(() => {
    const flag = new URLSearchParams(window.location.search).get("google");
    if (flag === "linked") return "Google連携を更新しました。";
    if (flag === "error") return "Google連携できませんでした。";
    return null;
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [emailDialogOpen, setEmailDialogOpen] = useState(false);
  const [googleDialogOpen, setGoogleDialogOpen] = useState(false);
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  // 表示言語の切り替えはここだけ。ヘッダー等には置かない。
  const { locale, setLocale } = useLocale();

  const isOwner = user.role === "owner";

  useEffect(() => {
    let alive = true;
    api<Accounts>("/me/accounts")
      .then((data) => {
        if (alive) setAccounts(data);
      })
      .catch(() => {
        if (alive) setAccounts(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  function resetFeedback() {
    setError(null);
    setNotice(null);
  }

  async function patchMe(body: {
    aiEnabled?: boolean;
    name?: string;
    digestFrequency?: DigestFrequency;
    digestHour?: number;
    digestWeekday?: number;
    locale?: Locale;
  }) {
    setBusy(true);
    resetFeedback();
    try {
      const data = await api<{ user: SessionUser }>("/me", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setAiEnabled(data.user.aiEnabled ?? true);
      setDigestFrequency(data.user.digestFrequency ?? "off");
      setDigestHour(data.user.digestHour ?? 9);
      setDigestWeekday(data.user.digestWeekday ?? 1);
      onUserChanged(data.user);
      setNotice("保存しました");
    } catch (err) {
      setError(describeError(err, "保存できませんでした"));
    } finally {
      setBusy(false);
    }
  }

  async function changeAi(next: boolean) {
    setAiEnabled(next);
    await patchMe({ aiEnabled: next });
  }

  async function saveName() {
    await patchMe({ name });
  }

  /** 言語は表示を先に切り替え、DB (マイ設定) にも保存して次回ログインでも維持する。 */
  async function changeLocale(next: Locale) {
    setLocale(next);
    await patchMe({ locale: next });
  }

  async function sendTestDigest() {
    setDigestBusy(true);
    resetFeedback();
    try {
      const data = await api<{ logged: boolean }>("/digest/test", { method: "POST" });
      setNotice(
        data.logged
          ? "テスト送信しました (RESEND_API_KEY 未設定のため開発ログに出力)"
          : "テスト送信しました",
      );
    } catch (err) {
      setError(describeError(err, "メールを送信できませんでした"));
    } finally {
      setDigestBusy(false);
    }
  }

  /** メールアドレス変更の反映。セッション cookie は better-auth が更新済み。 */
  async function refreshUser() {
    const data = await api<{ user: SessionUser }>("/me");
    onUserChanged(data.user);
  }

  async function deleteAccount() {
    setBusy(true);
    resetFeedback();
    try {
      await api("/me", { method: "DELETE", body: JSON.stringify({ email: user.email }) });
      // セッションはサーバー側で消えているため、アプリを最初から読み込み直す
      window.location.assign("/");
    } catch (err) {
      setError(describeError(err, "アカウントを削除できませんでした"));
      setBusy(false);
    }
  }

  return (
    <Box>
      <PageHeader title="マイ設定" description="自分のアカウントにだけ適用されます" />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}

      <Stack spacing={2} sx={{ maxWidth: 720 }}>
        <Card sx={{ p: 2 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, mb: 0.5 }}>プロフィール</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            名前はボードや履歴に表示されます。
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              label="名前"
              value={name}
              onChange={(event) => setName(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 50 } }}
              fullWidth
              size="small"
              sx={{ maxWidth: 360 }}
            />
            <Button
              variant="outlined"
              disabled={busy || name.trim().length === 0 || name.trim() === user.name}
              onClick={() => void saveName()}
              sx={{ height: 40 }}
            >
              保存
            </Button>
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mt: 1.5, alignItems: "flex-start" }}>
            <TextField
              label="メールアドレス"
              value={user.email}
              fullWidth
              size="small"
              slotProps={{ input: { readOnly: true } }}
              sx={{ maxWidth: 360 }}
              helperText="ログインと通知に使うアドレスです。変更には新しいアドレスへの認証コードが必要です。"
            />
            <Button variant="outlined" onClick={() => setEmailDialogOpen(true)} sx={{ height: 40 }}>
              変更
            </Button>
          </Stack>
        </Card>

        <Card sx={{ p: 2 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, mb: 0.5 }}>言語</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            英語に対応しているのは公開ページ (概要・使い方・料金・ログイン) だけです。
            ログイン後の画面は日本語で表示されます。
          </Typography>
          <TextField
            select
            size="small"
            label="表示言語"
            value={locale}
            disabled={busy}
            onChange={(event) => void changeLocale(event.target.value === "en" ? "en" : "ja")}
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="ja">日本語</MenuItem>
            <MenuItem value="en">English</MenuItem>
          </TextField>
        </Card>

        {accounts?.googleEnabled && (
          <Card sx={{ p: 2 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography sx={{ fontSize: 16, fontWeight: 600, flexGrow: 1 }}>Google連携</Typography>
              <Chip
                size="small"
                variant="outlined"
                label={accounts.google ? "連携済み" : "未連携"}
                color={accounts.google ? "success" : "default"}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
              Google アカウントでログインできます。別の Google アカウントに変えるときは、
              新しいメールアドレスに届く認証コードで本人確認が必要です。
            </Typography>
            <Button variant="outlined" onClick={() => setGoogleDialogOpen(true)}>
              {accounts.google ? "Google連携を変更" : "Googleと連携する"}
            </Button>
          </Card>
        )}

        <Card sx={{ p: 2 }}>
          <FormControlLabel
            sx={{ m: 0, alignItems: "flex-start", gap: 1 }}
            control={
              <Switch
                checked={aiEnabled}
                disabled={busy}
                onChange={(event) => void changeAi(event.target.checked)}
              />
            }
            label={
              <Stack spacing={0.5}>
                <Typography sx={{ fontSize: 16, fontWeight: 600 }}>AIを使う</Typography>
                <Typography variant="body2" color="text.secondary">
                  オフにすると go-with-me はキーワード検索だけになり、コピーは手動選択になります。
                </Typography>
              </Stack>
            }
          />
        </Card>

        <Card sx={{ p: 2 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, mb: 0.5 }}>メールダイジェスト</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            期限が近いタスク、7日以内のイベント (出欠未回答)、新しい決定事項をまとめてメールします。
          </Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: "flex-end", flexWrap: "wrap", rowGap: 1 }}>
            <TextField
              select
              size="small"
              label="配信頻度"
              value={digestFrequency}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value as DigestFrequency;
                setDigestFrequency(next);
                void patchMe({ digestFrequency: next });
              }}
              sx={{ minWidth: 200 }}
            >
              {DIGEST_FREQUENCIES.map((frequency) => (
                <MenuItem key={frequency} value={frequency}>
                  {DIGEST_LABELS[frequency]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="配信時刻 (JST)"
              value={digestHour}
              disabled={busy}
              onChange={(event) => {
                const next = Number(event.target.value);
                setDigestHour(next);
                void patchMe({ digestHour: next });
              }}
              sx={{ minWidth: 130 }}
            >
              {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => (
                <MenuItem key={hour} value={hour}>
                  {hour}:00
                </MenuItem>
              ))}
            </TextField>
            {digestFrequency === "weekly" && (
              <TextField
                select
                size="small"
                label="曜日"
                value={digestWeekday}
                disabled={busy}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setDigestWeekday(next);
                  void patchMe({ digestWeekday: next });
                }}
                sx={{ minWidth: 110 }}
              >
                {DIGEST_WEEKDAY_LABELS.map((label, weekday) => (
                  <MenuItem key={weekday} value={weekday}>
                    {label}曜日
                  </MenuItem>
                ))}
              </TextField>
            )}
            <Button
              variant="outlined"
              disabled={digestBusy || digestFrequency === "off"}
              onClick={() => void sendTestDigest()}
            >
              テスト送信
            </Button>
          </Stack>
        </Card>

        <Card sx={{ p: 2, borderColor: "error.main" }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, color: "error.main", mb: 0.5 }}>
            危険区域
          </Typography>
          {isOwner ? (
            <Typography variant="body2" color="text.secondary">
              オーナーは削除できません。
            </Typography>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                アカウントを削除すると、ログイン手段とグループ所属・通知は消え、名前は「退会したユーザー」になります。
                タスクやファイルなどのコンテンツは残ります。この操作は戻せません。
              </Typography>
              <Button variant="outlined" color="error" onClick={() => setDeleteOpen(true)}>
                アカウントを削除
              </Button>
            </>
          )}
        </Card>
      </Stack>

      <DeleteAccountDialog
        open={deleteOpen}
        email={user.email}
        busy={busy}
        onClose={() => setDeleteOpen(false)}
        onDelete={() => void deleteAccount()}
      />

      <AccountEmailDialog
        open={emailDialogOpen}
        currentEmail={user.email}
        linkGoogle={false}
        onClose={() => setEmailDialogOpen(false)}
        onEmailChanged={async () => {
          await refreshUser();
          setNotice("メールアドレスを変更しました");
        }}
      />

      <AccountEmailDialog
        open={googleDialogOpen}
        currentEmail={user.email}
        linkGoogle
        onClose={() => setGoogleDialogOpen(false)}
        onEmailChanged={refreshUser}
      />
    </Box>
  );
}

/**
 * メールアドレス変更 (と Google連携変更) のダイアログ。
 * 新しいメールアドレスに認証コード (OTP) を送り、認証してはじめて変更される。
 * linkGoogle が true のときは認証後に Google OAuth で連携を差し替える。
 */
function AccountEmailDialog({
  open,
  currentEmail,
  linkGoogle,
  onClose,
  onEmailChanged,
}: {
  open: boolean;
  currentEmail: string;
  linkGoogle: boolean;
  onClose: () => void;
  onEmailChanged: () => Promise<void> | void;
}) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [newEmail, setNewEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setInterval(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn > 0]);

  // 開くたびに状態をリセットする
  useEffect(() => {
    if (!open) return;
    setStep("email");
    setNewEmail("");
    setCode("");
    setError(null);
    setNotice(null);
    setResendIn(0);
  }, [open]);

  const normalized = newEmail.trim().toLowerCase();
  const sameAsCurrent = normalized === currentEmail.toLowerCase();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);

  async function linkSocial() {
    setBusy(true);
    setError(null);
    const result = await authClient.linkSocial({
      provider: "google",
      callbackURL: `${window.location.origin}/home?tab=personal&google=linked`,
      errorCallbackURL: `${window.location.origin}/home?tab=personal&google=error`,
    });
    setBusy(false);
    if (result.error) setError("Google の認証画面に移動できませんでした。時間をおいて再試行してください。");
    // 成功時はブラウザ全体が Google へ遷移する
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    const result = await authClient.emailOtp.requestEmailChange({ newEmail: normalized });
    setBusy(false);
    if (result.error) {
      setError("認証コードを送信できませんでした。時間をおいて再試行してください。");
      return;
    }
    setStep("code");
    setCode("");
    setResendIn(60);
    setNotice(`${normalized} に認証コードを送信しました。5分以内に入力してください。`);
  }

  async function submitEmailStep() {
    if (!emailValid) return;
    if (sameAsCurrent) {
      // 現在のメールアドレスは認証済み。Google 連携ならそのまま OAuth へ。
      if (linkGoogle) {
        await linkSocial();
      } else {
        setError("現在のメールアドレスと同じです。");
      }
      return;
    }
    await sendCode();
  }

  async function verifyCode() {
    setBusy(true);
    setError(null);
    const result = await authClient.emailOtp.changeEmail({ newEmail: normalized, otp: code.trim() });
    if (result.error) {
      setBusy(false);
      setError(otpError(result.error, "変更できませんでした。認証コードを確認してください。"));
      return;
    }
    await onEmailChanged();
    if (linkGoogle) {
      await linkSocial();
      return;
    }
    setBusy(false);
    onClose();
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        {linkGoogle ? "Google連携" : "メールアドレスを変更"}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {notice && <Alert severity="success">{notice}</Alert>}
          {step === "email" ? (
            <>
              <Typography variant="body2" color="text.secondary">
                {linkGoogle
                  ? "連携する Google アカウントのメールアドレスを入力してください。現在のメールアドレスと異なる場合は、新しいアドレスに認証コードを送って本人確認します。"
                  : "新しいメールアドレスを入力してください。そのアドレスに認証コードを送り、認証してはじめて変更されます。"}
              </Typography>
              <TextField
                label={linkGoogle ? "Google アカウントのメールアドレス" : "新しいメールアドレス"}
                type="email"
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
                autoFocus
                fullWidth
                error={newEmail.length > 0 && !emailValid}
                helperText={
                  newEmail.length > 0 && !emailValid ? "メールアドレスの形式が正しくありません" : ""
                }
              />
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                {normalized} 宛に送信した認証コードを入力してください。
              </Typography>
              <TextField
                label="認証コード (6桁)"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                fullWidth
                slotProps={{ htmlInput: { pattern: "[0-9]*", inputMode: "numeric" } }}
              />
              <Button
                onClick={() => void sendCode()}
                disabled={busy || resendIn > 0}
                sx={{ color: "text.secondary", alignSelf: "flex-start" }}
              >
                {resendIn > 0 ? `認証コードを再送信 (${resendIn}秒)` : "認証コードを再送信"}
              </Button>
              <Button
                onClick={() => {
                  setStep("email");
                  setError(null);
                  setNotice(null);
                }}
                sx={{ color: "text.secondary", alignSelf: "flex-start" }}
              >
                メールアドレスを入力し直す
              </Button>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ color: "text.secondary" }}>
          キャンセル
        </Button>
        {step === "email" ? (
          <Button
            variant="contained"
            disabled={busy || !emailValid}
            onClick={() => void submitEmailStep()}
          >
            {linkGoogle && sameAsCurrent ? "Googleで認証する" : "認証コードを送信"}
          </Button>
        ) : (
          <Button
            variant="contained"
            disabled={busy || code.length !== 6}
            onClick={() => void verifyCode()}
          >
            {linkGoogle ? "認証して連携" : "認証して変更"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function DeleteAccountDialog({
  open,
  email,
  busy,
  onClose,
  onDelete,
}: {
  open: boolean;
  email: string;
  busy: boolean;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [confirmText, setConfirmText] = useState("");

  const matched = confirmText.trim().toLowerCase() === email.toLowerCase();

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>アカウントを削除しますか?</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            確認のため、自分のメールアドレスを入力してください。この操作は取り消せません。
          </Typography>
          <TextField
            label="メールアドレス"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder={email}
            autoFocus
            fullWidth
            error={confirmText.length > 0 && !matched}
            helperText={confirmText.length > 0 && !matched ? "メールアドレスが一致しません" : ""}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ color: "text.secondary" }}>
          キャンセル
        </Button>
        <Button variant="contained" color="error" disabled={!matched || busy} onClick={onDelete}>
          アカウントを削除
        </Button>
      </DialogActions>
    </Dialog>
  );
}
