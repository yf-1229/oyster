import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { useId, useState, type FormEvent } from "react";
import type { SessionUser } from "../shared/tasks";
import { authClient } from "./auth-client";
import { authErrorMessageKey } from "./auth/error";
import { useLocale } from "./i18n";

/**
 * メール未確認 / アカウント停止中 / 承認待ち (旧データ) のときに表示する。
 * 利用できない理由とログアウト・再確認の導線だけを持つ。
 */
export function StatusPage({
  user,
  onLogout,
  onRefresh,
}: {
  user: SessionUser;
  onLogout: () => void;
  onRefresh: () => void;
}) {
  const { t } = useLocale();
  const errorId = useId();
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeKind, setNoticeKind] = useState<"ok" | "error">("ok");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");

  const unverified = !user.emailVerified;
  const pending = user.status === "pending";

  const content = unverified
    ? {
        icon: <MarkEmailReadOutlinedIcon sx={{ fontSize: 30 }} />,
        title: "メールを確認してください",
        body: "このアカウントはメール未確認です。確認コードを送信して本人確認してください。",
      }
    : pending
      ? {
          icon: <MarkEmailReadOutlinedIcon sx={{ fontSize: 30 }} />,
          title: "承認待ちです",
          body: "アカウントは管理者の承認待ちです。承認されるとメールでお知らせします。メールを待つか、しばらくしてから「状態を再確認」を押してください。",
        }
      : {
          icon: <BlockOutlinedIcon sx={{ fontSize: 30 }} />,
          title: "このアカウントは利用できません",
          body: "アカウントが停止中です。再開はオーナーにご依頼ください。",
        };

  async function resend() {
    setBusy(true);
    setNotice(null);
    const result = await authClient.emailOtp.sendVerificationOtp({
      email: user.email,
      type: "email-verification",
    });
    setBusy(false);
    if (result.error) {
      setNotice(t(authErrorMessageKey(result.error, "sendFailed")));
      setNoticeKind("error");
      return;
    }
    setCode("");
    setSent(true);
    setNotice(t("auth.sentNotice", { email: user.email }));
    setNoticeKind("ok");
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    const result = await authClient.emailOtp.verifyEmail({ email: user.email, otp: code.trim() });
    setBusy(false);
    if (result.error) {
      setNotice(t(authErrorMessageKey(result.error)));
      setNoticeKind("error");
      return;
    }
    onRefresh();
  }

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 3 }}>
      <Box sx={{ width: "100%", maxWidth: 440, textAlign: "center" }}>
        <Box
          sx={{
            width: 60,
            height: 60,
            border: "1px solid",
            borderRadius: "var(--oc-radius-small)",
            borderColor: "divider",
            bgcolor: "background.paper",
            color: "primary.main",
            display: "grid",
            placeItems: "center",
            mx: "auto",
            mb: 2.5,
          }}
        >
          {content.icon}
        </Box>
        <Typography variant="h5" gutterBottom>
          {content.title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, lineHeight: 1.7 }}>
          {content.body}
        </Typography>

        {notice && (
          <Alert
            id={noticeKind === "error" ? errorId : undefined}
            severity={noticeKind === "error" ? "error" : "success"}
            role={noticeKind === "error" ? "alert" : "status"}
            aria-live={noticeKind === "error" ? "assertive" : "polite"}
            sx={{ mb: 2, textAlign: "left" }}
          >
            {notice}
          </Alert>
        )}

        {unverified && sent ? (
          <Box component="form" onSubmit={verify}>
            <Stack spacing={1.5}>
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
                    "aria-invalid": noticeKind === "error",
                    "aria-describedby": noticeKind === "error" && notice ? errorId : undefined,
                  },
                }}
                helperText={t("auth.codeSentTo", { email: user.email })}
              />
              <Button type="submit" variant="contained" disabled={busy || code.length !== 6}>
                メールを確認
              </Button>
              <Button type="button" onClick={() => void resend()} disabled={busy} sx={{ color: "text.secondary" }}>
                {t("auth.resend")}
              </Button>
              <Button type="button" onClick={onLogout} sx={{ color: "text.secondary" }}>
                ログアウト
              </Button>
            </Stack>
          </Box>
        ) : (
          <Stack spacing={1.5}>
            <Button variant="contained" size="large" onClick={onRefresh} sx={{ height: 44 }}>
              状態を再確認
            </Button>
            {unverified && (
              <Button onClick={() => void resend()} disabled={busy} sx={{ color: "text.secondary" }}>
                確認コードを送信
              </Button>
            )}
            <Button onClick={onLogout} sx={{ color: "text.secondary" }}>
              ログアウト
            </Button>
          </Stack>
        )}
      </Box>
    </Box>
  );
}
