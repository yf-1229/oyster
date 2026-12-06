import { Alert, Box, Button, Divider, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "../auth-client";
import { useLocale } from "../i18n";
import { GoogleButton } from "./GoogleButton";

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
    if (isSignup) rememberInvite(invite);
  };

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setInterval(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn > 0]);

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    if (!email.trim()) return;
    remember();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await authClient.emailOtp.sendVerificationOtp({
      email: email.trim(),
      type: "sign-in",
    });
    setBusy(false);
    if (result.error) {
      setError(t("auth.sendFailed"));
      return;
    }
    setCode("");
    setSent(true);
    setResendIn(60);
    setNotice(t("auth.sentNotice", { email: email.trim() }));
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    remember();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await authClient.signIn.emailOtp({
      email: email.trim(),
      otp: code.trim(),
    });
    setBusy(false);
    if (result.error) {
      if (result.error.code === "OTP_EXPIRED") {
        setError(t("auth.expired"));
      } else if (result.error.code === "TOO_MANY_ATTEMPTS") {
        setError(t("auth.tooMany"));
      } else {
        setError(t("auth.wrongCode"));
      }
      return;
    }
    // 使い終わったコードは消す (次の新規登録に持ち越さない)。
    rememberInvite("");
    onAuthenticated();
  }

  async function signInGoogle() {
    remember();
    setBusy(true);
    setError(null);
    const result = await authClient.signIn.social({
      provider: "google",
      callbackURL: window.location.origin,
    });
    setBusy(false);
    if (result.error) setError(result.error.message ?? t("auth.loginFailed"));
  }

  return (
    <>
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

      {sent ? (
        <Box component="form" onSubmit={verify}>
          <Stack spacing={2}>
            <TextField
              label={t("auth.codeLabel")}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              fullWidth
              slotProps={{ htmlInput: { pattern: "[0-9]*", inputMode: "numeric" } }}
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
              onClick={() => void sendCode()}
              disabled={busy || resendIn > 0}
              sx={{ color: "text.secondary" }}
            >
              {resendIn > 0 ? t("auth.resendIn", { seconds: resendIn }) : t("auth.resend")}
            </Button>
            <Button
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
        <Box component="form" onSubmit={sendCode}>
          <Stack spacing={2}>
            <TextField
              label={t("auth.emailLabel")}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              autoFocus
              required
              fullWidth
            />
            {isSignup && (
              <TextField
                label={t("auth.inviteLabel")}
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
        sx={{ display: "block", mt: 2, lineHeight: 1.6, textAlign: "center" }}
      >
        {sent ? t("auth.captionSent") : isSignup ? t("auth.captionSignup") : t("auth.captionLogin")}
      </Typography>

      <Divider sx={{ my: 2.5 }} />

      <GoogleButton
        label={isSignup ? t("auth.googleSignup") : t("auth.google")}
        disabled={busy}
        onClick={() => void signInGoogle()}
      />
    </>
  );
}
