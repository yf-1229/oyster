import { Box, Button } from "@mui/material";
import { useLocale } from "./i18n";
import { navigate } from "./router";
import { AuthShell } from "./auth/AuthShell";
import { EmailOtpForm } from "./auth/EmailOtpForm";

/** 既存ユーザーのログイン。アカウント作成は /signup でだけ行う。 */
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
    </AuthShell>
  );
}
