import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useId, useState, type FormEvent } from "react";
import { authClient } from "../auth-client";
import { useLocale } from "../i18n";
import { authErrorMessageKey } from "./error";

/**
 * グループ招待コードはアカウント作成時 (better-auth の hook) にだけ読む。
 * https では `__Host-` 接頭辞を使い、兄弟サブドメインが `Domain=` で仕込んだ cookie に
 * すり替えられないようにする (http の開発環境では接頭辞を使えない)。
 */
const INVITE_COOKIE = "__Host-oclabo_group_invite";
const DEV_INVITE_COOKIE = "oclabo_group_invite";

/** 招待コードを cookie に載せる。空なら消す (前の登録の値を持ち越さない)。 */
function rememberInvite(value: string) {
  const normalized = value.trim().toUpperCase();
  const https = window.location.protocol === "https:";
  const secure = https ? "; Secure" : "";
  const maxAge = normalized ? "Max-Age=600" : "Max-Age=0";
  const name = https ? INVITE_COOKIE : DEV_INVITE_COOKIE;
  document.cookie = `${name}=${encodeURIComponent(normalized)}; Path=/; ${maxAge}; SameSite=Lax${secure}`;
  // 名前を切り替えたときに古い値が残らないよう、もう一方も消す。
  document.cookie = `${https ? DEV_INVITE_COOKIE : INVITE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

/**
 * メール OTP の入力。ログイン画面では招待コードを触らず、
 * 新規登録画面だけがグループ招待コードを cookie に載せる。
 */
export function EmailOtpForm({
  mode,
  defaultInvite = "",
  onAuthenticated,
}: {
  mode: "login" | "signup";
  defaultInvite?: string;
  onAuthenticated: () => void;
}) {
  const { t } = useLocale();
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  // ?invite=<code> の紹介リンクと手入力の両方を受ける (新規登録のみ)。
  const [invite, setInvite] = useState(() => defaultInvite.trim().toUpperCase());
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const isSignup = mode === "signup";
  const remember = () => {
    // ログイン経路で前の登録の招待 cookie を消費しない。
    if (isSignup) rememberInvite(invite);
    else rememberInvite("");
  };

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setInterval(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn > 0]);

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setError(t("auth.validation.emailRequired"));
      return;
    }
    // ブラウザ標準の英語ツールチップではなく、サイト側の多言語メッセージで検証する。
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(t("auth.validation.emailInvalid"));
      return;
    }
    remember();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await authClient.emailOtp.sendVerificationOtp({
      email: trimmed,
      type: "sign-in",
    });
    setBusy(false);
    if (result.error) {
      setError(t(authErrorMessageKey(result.error, "sendFailed")));
      return;
    }
    setCode("");
    setSent(true);
    setResendIn(60);
    setNotice(t("auth.sentNotice", { email: trimmed }));
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    const trimmedCode = code.trim();
    if (trimmedCode.length !== 6) {
      setError(t("auth.validation.codeRequired"));
      return;
    }
    remember();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await authClient.signIn.emailOtp({
      email: email.trim(),
      otp: trimmedCode,
    });
    setBusy(false);
    if (result.error) {
      setError(t(authErrorMessageKey(result.error)));
      return;
    }
    // 使い終わったコードは消す (次の新規登録に持ち越さない)。
    rememberInvite("");
    onAuthenticated();
  }

  return (
    <>
      {error && (
        <Alert id={errorId} severity="error" role="alert" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" role="status" aria-live="polite" sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}

      {sent ? (
        <Box component="form" onSubmit={verify} noValidate>
          <Stack spacing={2}>
            <TextField
              label={t("auth.codeLabel")}
              name="otp"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              fullWidth
              slotProps={{
                htmlInput: {
                  pattern: "[0-9]*",
                  inputMode: "numeric",
                  enterKeyHint: "done",
                  "aria-invalid": Boolean(error),
                  "aria-describedby": error ? errorId : undefined,
                },
              }}
              helperText={t("auth.codeSentTo", { email })}
            />
            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={busy || code.length !== 6}
              sx={{ height: 44 }}
            >
              {isSignup ? t("auth.signup") : t("auth.login")}
            </Button>
            <Button
              type="button"
              onClick={() => void sendCode()}
              disabled={busy || resendIn > 0}
              sx={{ color: "text.secondary" }}
            >
              {resendIn > 0 ? t("auth.resendIn", { seconds: resendIn }) : t("auth.resend")}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setSent(false);
                setCode("");
                setError(null);
                setNotice(null);
              }}
              sx={{ color: "text.secondary" }}
            >
              {t("auth.changeEmail")}
            </Button>
          </Stack>
        </Box>
      ) : (
        <Box component="form" onSubmit={sendCode} noValidate>
          <Stack spacing={2}>
            <TextField
              label={t("auth.emailLabel")}
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete={isSignup ? "email" : "username"}
              autoFocus
              required
              fullWidth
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
            {isSignup && (
              <TextField
                label={t("auth.inviteLabel")}
                name="invite"
                value={invite}
                onChange={(event) => setInvite(event.target.value.toUpperCase())}
                autoComplete="off"
                fullWidth
                helperText={t("auth.inviteHelp")}
                slotProps={{
                  htmlInput: {
                    maxLength: 40,
                    style: { letterSpacing: "0.15em", fontFamily: "monospace" },
                  },
                }}
              />
            )}
            <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ height: 44 }}>
              {t("auth.sendCode")}
            </Button>
          </Stack>
        </Box>
      )}

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", mt: 2, mb: 2.5, lineHeight: 1.6, textAlign: "center" }}
      >
        {sent ? t("auth.captionSent") : isSignup ? t("auth.captionSignup") : t("auth.captionLogin")}
      </Typography>
    </>
  );
}
