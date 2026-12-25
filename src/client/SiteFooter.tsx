import { Box, Container, Link, Stack } from "@mui/material";
import { useLocale } from "./i18n";

/** 全ページ共通の系列フッター。branchead.com・GitHub・問い合わせ先への導線。 */
export function SiteFooter() {
  const { t } = useLocale();
  const linkSx = {
    display: "inline-flex",
    alignItems: "center",
    gap: 1,
    minHeight: 44,
    px: 1,
    color: "text.secondary",
    fontSize: 12.5,
    letterSpacing: "0.02em",
    transition: "color 120ms ease",
    "&:hover": { color: "text.primary" },
    "&:focus-visible": {
      outline: "2px solid",
      outlineColor: "primary.main",
      outlineOffset: 2,
    },
  } as const;

  return (
    <Box
      component="footer"
      sx={{
        mt: "auto",
        pt: { xs: 1.5, md: 2 },
        bgcolor: "background.paper",
      }}
    >
      <Container maxWidth={false} sx={{ px: { xs: 2, md: 4 } }}>
        <Stack direction="row" sx={{ flexWrap: "wrap", alignItems: "center", columnGap: 1 }}>
          <Link
            href="https://branchead.com"
            target="_blank"
            rel="noreferrer"
            underline="none"
            sx={linkSx}
          >
            <Box
              component="span"
              aria-hidden
              sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "error.main" }}
            />
            branchead studio
          </Link>
          <Link
            href="https://github.com/yf-1229/oyster"
            target="_blank"
            rel="noreferrer"
            underline="none"
            sx={linkSx}
          >
            {t("footer.github")}
          </Link>
          <Link href="mailto:branchead@zohomail.jp" underline="none" sx={linkSx}>
            {t("footer.contact")}
          </Link>
          <Link
            href="https://x.com/branc_head"
            target="_blank"
            rel="noreferrer"
            underline="none"
            sx={linkSx}
          >
            @branc_head
          </Link>
        </Stack>
      </Container>
    </Box>
  );
}
