import { Box, Container, Link } from "@mui/material";

/** 全ページ共通の系列フッター。branchead.com (系列の玄関) への戻りリンク 1 本だけ。 */
export function SiteFooter() {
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
        <Link
          href="https://branchead.com"
          target="_blank"
          rel="noreferrer"
          underline="none"
          sx={{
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
          }}
        >
          <Box
            component="span"
            aria-hidden
            sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "error.main" }}
          />
          branchead studio
        </Link>
      </Container>
    </Box>
  );
}
