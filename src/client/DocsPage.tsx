import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import {
  Box,
  Button,
  Chip,
  Container,
  Stack,
  Typography,
} from "@mui/material";
import { PRODUCT_NAME } from "../shared/brand";
import { docsSections } from "../shared/docs";
import { appShellLocale, translate, type MessageKey } from "../shared/i18n";
import { BorderLegend } from "./borders";
import { useLocale } from "./i18n";
import { PublicNav } from "./PublicNav";
import { navigate } from "./router";

/**
 * 機能ガイド。/docs で公開し、ログイン前は公開ナビ、ログイン後はアプリの
 * ヘッダー付きで表示する。内容は shared/docs.ts が正。
 * ログイン後の画面は日本語のみ (AGENTS.md) なので、シェルと同じく
 * appShellLocale 経由で ja に揃える。未ログインの公開ページは locale のまま。
 */
export function DocsPage({ authenticated }: { authenticated: boolean }) {
  const { locale } = useLocale();
  const docsLocale = appShellLocale(locale, authenticated);
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(docsLocale, key, vars);
  const sections = docsSections(docsLocale);
  return (
    <Box sx={{ minHeight: "100dvh" }}>
      {!authenticated && <PublicNav current="docs" />}
      <Container maxWidth="lg" sx={{ py: { xs: 4, md: 6 } }}>
        <Button
          size="small"
          startIcon={<ArrowBackIcon />}
          onClick={() => navigate(authenticated ? "/home" : "/")}
          sx={{ color: "text.secondary", mb: 2 }}
        >
          {authenticated ? t("common.backHome") : t("common.backOverview")}
        </Button>
        <Typography variant="h4" component="h1" sx={{ mb: 1 }}>
          {t("docs.title")}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 720 }}>
          {t("docs.intro", { product: PRODUCT_NAME })}
        </Typography>

        <Box sx={{ display: { xs: "block", md: "flex" }, gap: 5, alignItems: "flex-start", mt: 3 }}>
          {/* モバイルではデスクトップの目次が消えるので、本文の前に横スクロールできる
              チップ列で代替する。アンカーはデスクトップと同じ #section.id。 */}
          <Box
            component="nav"
            aria-label={t("docs.toc")}
            sx={{
              display: { xs: "flex", md: "none" },
              gap: 1,
              mb: 3,
              overflowX: "auto",
              scrollbarWidth: "none",
            }}
          >
            {sections.map((section, index) => (
              <Chip
                key={section.id}
                component="a"
                href={`#${section.id}`}
                clickable
                size="small"
                label={`${String(index + 1).padStart(2, "0")} ${section.title}`}
                sx={{ flexShrink: 0 }}
              />
            ))}
          </Box>

          <Box
            component="nav"
            aria-label={t("docs.toc")}
            sx={{
              display: { xs: "none", md: "block" },
              width: 220,
              flexShrink: 0,
              position: "sticky",
              top: 76,
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
              {t("docs.toc")}
            </Typography>
            <Stack spacing={0.25} sx={{ mt: 1 }}>
              {sections.map((section, index) => (
                <Typography
                  key={section.id}
                  component="a"
                  href={`#${section.id}`}
                  variant="body2"
                  sx={{
                    color: "text.secondary",
                    textDecoration: "none",
                    py: 0.25,
                    "&:hover": { color: "text.primary" },
                  }}
                >
                  {String(index + 1).padStart(2, "0")} {section.title}
                </Typography>
              ))}
            </Stack>
          </Box>

          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Stack spacing={{ xs: 4, md: 5 }}>
              {sections.map((section, index) => (
                <Box
                  component="section"
                  key={section.id}
                  id={section.id}
                  sx={{ scrollMarginTop: 76 }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "baseline", mb: 0.75 }}>
                    <Typography
                      sx={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: "text.secondary",
                        letterSpacing: "0.08em",
                      }}
                    >
                      {String(index + 1).padStart(2, "0")}
                    </Typography>
                    <Typography variant="h6" component="h2">{section.title}</Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
                    {section.summary}
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                    {section.points.map((point) => (
                      <Typography
                        key={point}
                        component="li"
                        variant="body2"
                        sx={{ mb: 0.5, lineHeight: 1.7 }}
                      >
                        {point}
                      </Typography>
                    ))}
                  </Box>
                  {section.link && authenticated && (
                    <Button
                      size="small"
                      onClick={() => navigate(section.link!.href)}
                      sx={{ mt: 1 }}
                    >
                      {section.link.label} →
                    </Button>
                  )}
                </Box>
              ))}
            </Stack>

            {/* 罫線が意味を運ぶので、線種の読み方をここに 1 つだけ置く。 */}
            <Box sx={{ mt: { xs: 4, md: 5 } }}>
              <BorderLegend />
            </Box>
          </Box>
        </Box>
      </Container>
    </Box>
  );
}
