import { Box, Button, Stack } from "@mui/material";
import { useLocale } from "./i18n";
import { navigate } from "./router";
import { AuthShell } from "./auth/AuthShell";
import { EmailOtpForm } from "./auth/EmailOtpForm";

/** 既存ユーザー向けのログイン。v1 は OTP sign-in の登録兼用を許容し、招待 cookie だけを /signup に限定する。 */
export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const { t } = useLocale();
  return (
    <AuthShell
      title={t("auth.titleLogin")}
      footer={
        <Button size="small" onClick={() => navigate("/signup")} sx={{ color: "text.secondary" }}>
          {t("auth.toSignup")}
        </Button>
      }
    >
      <EmailOtpForm mode="login" onAuthenticated={onAuthenticated} />
      <Box sx={{ textAlign: "center", mt: 2 }}>
        <Button size="small" onClick={() => navigate("/")} sx={{ color: "text.secondary" }}>
          {t("auth.toOverview")}
        </Button>
      </Box>
      <Stack direction="row" spacing={1} sx={{ justifyContent: "center", mt: 1 }}>
        <Button size="small" href="/terms" sx={{ color: "text.secondary" }}>
          {t("home.footerTerms")}
        </Button>
        <Button size="small" href="/privacy" sx={{ color: "text.secondary" }}>
          {t("home.footerPrivacy")}
        </Button>
      </Stack>
    </AuthShell>
  );
}
