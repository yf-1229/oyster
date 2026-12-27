import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useId, useState, type FormEvent } from "react";
import {
  DIGEST_FREQUENCIES,
  DIGEST_LABELS,
  DIGEST_WEEKDAY_LABELS,
  type DigestFrequency,
} from "../shared/digest";
import type { Group, GroupMember } from "../shared/domain";
import type { SessionUser } from "../shared/tasks";
import type { Locale } from "../shared/i18n";
import { api } from "./api";
import { authClient } from "./auth-client";
import { authErrorKind } from "./auth/error";
import { describeError } from "./errors";
import { useLocale } from "./i18n";
import { PageHeader } from "./PageHeader";

/** DELETE /api/me の dataDeletion。サーバー側の WITHDRAWAL_MODES と同じ値。 */
type DataDeletion = "keep" | "delete_own" | "delete_groups";

function otpError(error: { code?: string; status?: number }, fallback: string) {
  switch (authErrorKind(error)) {
    case "expired": return "認証コードの有効期限が切れています。再送信してください。";
    case "tooMany": return "試行回数が多すぎます。認証コードを再送信してください。";
    case "rateLimited": return "試行回数が上限に達しました。時間をおいてから再試行してください。";
    case "connection": return "サーバーと通信できませんでした。接続を確認して再試行してください。";
    default: return fallback;
  }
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
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [emailDialogOpen, setEmailDialogOpen] = useState(false);
  // 表示言語の切り替えはここだけ。ヘッダー等には置かない。
  const { locale, setLocale } = useLocale();

  const isOwner = user.role === "owner";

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

  async function deleteAccount(dataDeletion: DataDeletion) {
    setBusy(true);
    resetFeedback();
    try {
      await api("/me", {
        method: "DELETE",
        body: JSON.stringify({
          email: user.email,
          dataDeletion,
          ...(dataDeletion === "delete_groups" ? { confirmGroups: true } : {}),
        }),
      });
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
                コンテンツの扱いは削除時に選択できます。この操作は戻せません。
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
        onDelete={(dataDeletion) => void deleteAccount(dataDeletion)}
      />

      <AccountEmailDialog
        open={emailDialogOpen}
        currentEmail={user.email}
        onClose={() => setEmailDialogOpen(false)}
        onEmailChanged={async () => {
          await refreshUser();
          setNotice("メールアドレスを変更しました");
        }}
      />
    </Box>
  );
}

/**
 * メールアドレス変更のダイアログ。
 * 現在と新しい両方のメールアドレスで OTP を確認してはじめて変更される。
 */
function AccountEmailDialog({
  open,
  currentEmail,
  onClose,
  onEmailChanged,
}: {
  open: boolean;
  currentEmail: string;
  onClose: () => void;
  onEmailChanged: () => Promise<void> | void;
}) {
  const [step, setStep] = useState<"email" | "current" | "code">("email");
  const [newEmail, setNewEmail] = useState("");
  const [currentCode, setCurrentCode] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const titleId = useId();
  const errorId = useId();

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
    setCurrentCode("");
    setCode("");
    setError(null);
    setNotice(null);
    setResendIn(0);
  }, [open]);

  const normalized = newEmail.trim().toLowerCase();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);

  async function sendCurrentCode() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email: currentEmail,
        type: "email-verification",
      });
      if (result.error) {
        setError(otpError(result.error, "認証コードを送信できませんでした。時間をおいて再試行してください。"));
        return;
      }
      setStep("current");
      setCurrentCode("");
      setResendIn(60);
      setNotice(`${currentEmail} に認証コードを送信しました。5分以内に入力してください。`);
    } catch {
      setError("サーバーと通信できませんでした。接続を確認して再試行してください。");
    } finally {
      setBusy(false);
    }
  }

  async function submitEmailStep() {
    if (!emailValid) return;
    if (normalized === currentEmail.toLowerCase()) {
      setError("現在のメールアドレスと同じです。");
      return;
    }
    await sendCurrentCode();
  }

  async function requestNewCode() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await authClient.emailOtp.requestEmailChange({
        newEmail: normalized,
        otp: currentCode.trim(),
      });
      if (result.error) {
        setError(otpError(result.error, "現在のアドレスを確認できませんでした。認証コードを確認してください。"));
        return;
      }
      setStep("code");
      setCode("");
      setResendIn(60);
      setNotice(`${normalized} に認証コードを送信しました。5分以内に入力してください。`);
    } catch {
      setError("サーバーと通信できませんでした。接続を確認して再試行してください。");
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await authClient.emailOtp.changeEmail({ newEmail: normalized, otp: code.trim() });
      if (result.error) {
        setError(otpError(result.error, "変更できませんでした。認証コードを確認してください。"));
        return;
      }
      await onEmailChanged();
      onClose();
    } catch {
      setError("変更を確認できませんでした。時間をおいて再試行してください。");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (step === "email") void submitEmailStep();
    else if (step === "current") void requestNewCode();
    else void verifyCode();
  }

  const stepNumber = step === "email" ? 1 : step === "current" ? 2 : 3;
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby={titleId}>
      <Box component="form" onSubmit={submit}>
        <DialogTitle id={titleId}>メールアドレスを変更</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Typography variant="caption" color="text.secondary" role="status">
              手順 {stepNumber} / 3
            </Typography>
            {error && <Alert id={errorId} severity="error" role="alert">{error}</Alert>}
            {notice && <Alert severity="success" role="status" aria-live="polite">{notice}</Alert>}
            {step === "email" && (
              <>
                <Typography variant="body2" color="text.secondary">
                  新しいメールアドレスを入力してください。次に、現在のアドレスで本人確認します。
                </Typography>
                <TextField
                  label="新しいメールアドレス"
                  name="new-email"
                  type="email"
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  autoComplete="email"
                  autoFocus
                  required
                  fullWidth
                  error={newEmail.length > 0 && !emailValid}
                  helperText={newEmail.length > 0 && !emailValid ? "メールアドレスの形式が正しくありません" : ""}
                  slotProps={{
                    htmlInput: {
                      spellCheck: false,
                      autoCapitalize: "none",
                      enterKeyHint: "next",
                      "aria-invalid": Boolean(error),
                      "aria-describedby": error ? errorId : undefined,
                    },
                  }}
                />
              </>
            )}
            {step === "current" && (
              <>
                <Typography variant="body2" color="text.secondary">
                  {currentEmail} 宛に送信した認証コードを入力してください。
                </Typography>
                <TextField
                  label="現在のアドレスの認証コード (6桁)"
                  name="current-otp"
                  value={currentCode}
                  onChange={(event) => setCurrentCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  fullWidth
                  slotProps={{
                    htmlInput: {
                      pattern: "[0-9]{6}",
                      inputMode: "numeric",
                      enterKeyHint: "next",
                      "aria-invalid": Boolean(error),
                      "aria-describedby": error ? errorId : undefined,
                    },
                  }}
                />
                <Button
                  type="button"
                  onClick={() => void sendCurrentCode()}
                  disabled={busy || resendIn > 0}
                  sx={{ color: "text.secondary", alignSelf: "flex-start" }}
                >
                  {resendIn > 0 ? `認証コードを再送信 (${resendIn}秒)` : "認証コードを再送信"}
                </Button>
              </>
            )}
            {step === "code" && (
              <>
                <Typography variant="body2" color="text.secondary">
                  {normalized} 宛に送信した認証コードを入力してください。
                </Typography>
                <TextField
                  label="新しいアドレスの認証コード (6桁)"
                  name="new-otp"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  fullWidth
                  slotProps={{
                    htmlInput: {
                      pattern: "[0-9]{6}",
                      inputMode: "numeric",
                      enterKeyHint: "done",
                      "aria-invalid": Boolean(error),
                      "aria-describedby": error ? errorId : undefined,
                    },
                  }}
                />
                <Button
                  type="button"
                  onClick={() => void sendCurrentCode()}
                  disabled={busy}
                  sx={{ color: "text.secondary", alignSelf: "flex-start" }}
                >
                  現在のアドレスの確認からやり直す
                </Button>
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button type="button" onClick={onClose} disabled={busy} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" disabled={busy}>
            {step === "email" ? "現在のアドレスにコードを送信" : step === "current" ? "新しいアドレスにコードを送信" : "認証して変更"}
          </Button>
        </DialogActions>
      </Box>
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
  onDelete: (dataDeletion: DataDeletion) => void;
}) {
  const { t, locale } = useLocale();
  const [confirmText, setConfirmText] = useState("");
  const [dataDeletion, setDataDeletion] = useState<DataDeletion>("keep");
  const [confirmGroups, setConfirmGroups] = useState(false);
  /** 唯一管理者のグループ名。null は取得中、取得失敗時は adminCheckFailed。 */
  const [soleAdminGroups, setSoleAdminGroups] = useState<string[] | null>(null);
  const [adminCheckFailed, setAdminCheckFailed] = useState(false);

  // 開くたびに状態をリセットする (既定はコンテンツを残す)
  useEffect(() => {
    if (!open) return;
    setConfirmText("");
    setDataDeletion("keep");
    setConfirmGroups(false);
    setSoleAdminGroups(null);
    setAdminCheckFailed(false);

    // 既存 API (グループ一覧 + 各グループのメンバー一覧) で唯一管理者のグループを調べる。
    let cancelled = false;
    void (async () => {
      try {
        const { groups } = await api<{ groups: Group[] }>("/groups");
        const active = groups.filter((group) => group.memberStatus === "active");
        const isAdmin = (member: GroupMember) =>
          member.status === "active" && (member.level === "manage" || member.globalRole === "owner");
        const mine = email.trim().toLowerCase();
        const names = await Promise.all(
          active.map(async (group) => {
            const data = await api<{ members?: GroupMember[] }>(`/groups/${group.id}`);
            const members = data.members ?? [];
            const selfAdmin = members.some((m) => isAdmin(m) && m.email.toLowerCase() === mine);
            const otherAdmins = members.filter((m) => isAdmin(m) && m.email.toLowerCase() !== mine);
            return selfAdmin && otherAdmins.length === 0 ? group.name : null;
          }),
        );
        if (!cancelled) setSoleAdminGroups(names.filter((name): name is string => name !== null));
      } catch {
        // 一覧が取れない場合は一般的な注意文にフォールバックする。
        if (!cancelled) setAdminCheckFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, email]);

  const matched = confirmText.trim().toLowerCase() === email.toLowerCase();
  const groupsConfirmed = dataDeletion !== "delete_groups" || confirmGroups;

  const modes: { value: DataDeletion; label: string; desc: string }[] = [
    { value: "keep", label: t("withdraw.modeKeep"), desc: t("withdraw.modeKeepDesc") },
    { value: "delete_own", label: t("withdraw.modeDeleteOwn"), desc: t("withdraw.modeDeleteOwnDesc") },
    { value: "delete_groups", label: t("withdraw.modeDeleteGroups"), desc: t("withdraw.modeDeleteGroupsDesc") },
  ];

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("withdraw.dialogTitle")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t("withdraw.intro")}
          </Typography>
          <RadioGroup
            aria-label={t("withdraw.dataDeletionLabel")}
            value={dataDeletion}
            onChange={(event) => setDataDeletion(event.target.value as DataDeletion)}
          >
            {modes.map((mode) => (
              <FormControlLabel
                key={mode.value}
                value={mode.value}
                disabled={busy}
                sx={{ m: 0, alignItems: "flex-start", gap: 1 }}
                control={<Radio />}
                label={
                  <Stack spacing={0.5}>
                    <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{mode.label}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {mode.desc}
                    </Typography>
                  </Stack>
                }
              />
            ))}
          </RadioGroup>
          {dataDeletion === "delete_groups" && (
            <>
              <Alert severity="warning">{t("withdraw.modeDeleteGroupsWarning")}</Alert>
              <FormControlLabel
                sx={{ m: 0, alignItems: "flex-start", gap: 1 }}
                control={
                  <Checkbox
                    checked={confirmGroups}
                    disabled={busy}
                    onChange={(event) => setConfirmGroups(event.target.checked)}
                  />
                }
                label={<Typography variant="body2">{t("withdraw.confirmGroups")}</Typography>}
              />
            </>
          )}
          {dataDeletion !== "delete_groups" && soleAdminGroups && soleAdminGroups.length > 0 && (
            <Alert severity="warning">
              {t("withdraw.soleAdminWarning", {
                groups: soleAdminGroups.join(locale === "ja" ? "、" : ", "),
              })}
            </Alert>
          )}
          {dataDeletion !== "delete_groups" && adminCheckFailed && (
            <Typography variant="body2" color="text.secondary">
              {t("withdraw.adminNote")}
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary">
            {t("withdraw.auditNote")}
          </Typography>
          <TextField
            label={t("withdraw.emailLabel")}
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder={email}
            autoFocus
            fullWidth
            error={confirmText.length > 0 && !matched}
            helperText={confirmText.length > 0 && !matched ? t("withdraw.emailMismatch") : ""}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ color: "text.secondary" }}>
          {t("withdraw.cancel")}
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={!matched || !groupsConfirmed || busy}
          onClick={() => onDelete(dataDeletion)}
        >
          {t("withdraw.submit")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
