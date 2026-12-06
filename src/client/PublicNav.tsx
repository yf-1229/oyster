import { Box, Button, Container, Stack, Typography } from "@mui/material";
import { PRODUCT_NAME } from "../shared/brand";
import { LocaleSwitch, useLocale } from "./i18n";
import { navigate } from "./router";

/** ログアウト状態で表示する上部ナビ。浮いたピルバー。 */
export function PublicNav({ current }: { current: "overview" | "preview" | "docs" | "pricing" }) {
  const { t } = useLocale();
  return (
    <Box
      component="header"
      sx={{
        position: "sticky",
        top: 0,
        zIndex: 10,
        px: { xs: 1.5, md: 3 },
        pt: { xs: 1, md: 1.5 },
      }}
    >
      <Container maxWidth="lg" sx={{ px: { xs: 1, md: 2 } }}>
        <Stack
          direction="row"
          sx={{
            height: 52,
            alignItems: "center",
            gap: 1,
            bgcolor: "background.paper",
            borderBottom: "1px solid",
            borderColor: "divider",
            px: 1,
            overflow: "hidden",
          }}
        >
          <Typography
            component="button"
            type="button"
            onClick={() => navigate("/")}
            sx={{
              all: "unset",
              cursor: "pointer",
              px: 1.5,
              fontSize: 17,
              fontWeight: 600,
              color: "text.primary",
            }}
          >
            {PRODUCT_NAME}
          </Typography>
          <Box sx={{ flexGrow: 1 }} />
          <Button
            size="small"
            onClick={() => navigate("/")}
            sx={{
              color: current === "overview" ? "text.primary" : "text.secondary",
              borderColor: current === "overview" ? "text.primary" : "divider",
            }}
          >
            {t("nav.overview")}
          </Button>
          <Button
            size="small"
            onClick={() => navigate("/preview")}
            sx={{
              display: { xs: "none", sm: "inline-flex" },
              color: current === "preview" ? "text.primary" : "text.secondary",
              borderColor: current === "preview" ? "text.primary" : "divider",
            }}
          >
            {t("nav.preview")}
          </Button>
          <Button
            size="small"
            onClick={() => navigate("/docs")}
            sx={{
              display: { xs: "none", sm: "inline-flex" },
              color: current === "docs" ? "text.primary" : "text.secondary",
              borderColor: current === "docs" ? "text.primary" : "divider",
            }}
          >
            {t("nav.docs")}
          </Button>
          <Button
            size="small"
            onClick={() => navigate("/pricing")}
            sx={{
              color: current === "pricing" ? "text.primary" : "text.secondary",
              borderColor: current === "pricing" ? "text.primary" : "divider",
            }}
          >
            {t("nav.pricing")}
          </Button>
          <LocaleSwitch />
          <Button size="small" onClick={() => navigate("/login")} sx={{ color: "text.secondary" }}>
            {t("nav.login")}
          </Button>
          <Button size="small" variant="contained" onClick={() => navigate("/signup")}>
            {t("nav.signup")}
          </Button>
        </Stack>
      </Container>
    </Box>
  );
}
