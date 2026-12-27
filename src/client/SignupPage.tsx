import { Box, Button, Stack } from "@mui/material";
import { useLocale } from "./i18n";
import { navigate } from "./router";
import { AuthShell } from "./auth/AuthShell";
import { EmailOtpForm } from "./auth/EmailOtpForm";

/** 新規登録。グループ招待コード (任意) を一緒に受け取れる。 */
export function SignupPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const { t } = useLocale();
  const invite = new URLSearchParams(window.location.search).get("invite") ?? "";
  return (
    <AuthShell
      title={t("auth.titleSignup")}
      footer={
        <Button size="small" onClick={() => navigate("/login")} sx={{ color: "text.secondary" }}>
          {t("auth.toLogin")}
        </Button>
      }
    >
      <EmailOtpForm mode="signup" defaultInvite={invite} onAuthenticated={onAuthenticated} />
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
