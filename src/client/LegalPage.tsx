import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { Box, Button, Container, Stack, Typography } from "@mui/material";
import { PRODUCT_NAME } from "../shared/brand";
import type { MessageKey } from "../shared/i18n";
import { useLocale } from "./i18n";
import { navigate } from "./router";
import { PublicNav } from "./PublicNav";

/** 利用規約 / プライバシーポリシー / ライセンスの本文。文言は shared/i18n.ts が正。 */
export type LegalDoc = "terms" | "privacy" | "licenses";

const LEGAL_DOCS: Record<
  LegalDoc,
  { updated: string; sections: Array<{ h: MessageKey; b: MessageKey }> }
> = {
  terms: {
    updated: "2026-12-27",
    sections: [
      { h: "legal.terms.s0h", b: "legal.terms.s0b" },
      { h: "legal.terms.s1h", b: "legal.terms.s1b" },
      { h: "legal.terms.s2h", b: "legal.terms.s2b" },
      { h: "legal.terms.s3h", b: "legal.terms.s3b" },
      { h: "legal.terms.s4h", b: "legal.terms.s4b" },
      { h: "legal.terms.s5h", b: "legal.terms.s5b" },
      { h: "legal.terms.s6h", b: "legal.terms.s6b" },
      { h: "legal.terms.s7h", b: "legal.terms.s7b" },
      { h: "legal.terms.s8h", b: "legal.terms.s8b" },
    ],
  },
  privacy: {
    updated: "2026-12-27",
    sections: [
      { h: "legal.privacy.s0h", b: "legal.privacy.s0b" },
      { h: "legal.privacy.s1h", b: "legal.privacy.s1b" },
      { h: "legal.privacy.s2h", b: "legal.privacy.s2b" },
      { h: "legal.privacy.s3h", b: "legal.privacy.s3b" },
      { h: "legal.privacy.s4h", b: "legal.privacy.s4b" },
      { h: "legal.privacy.s5h", b: "legal.privacy.s5b" },
      { h: "legal.privacy.s6h", b: "legal.privacy.s6b" },
      { h: "legal.privacy.s7h", b: "legal.privacy.s7b" },
      { h: "legal.privacy.s8h", b: "legal.privacy.s8b" },
      { h: "legal.privacy.s9h", b: "legal.privacy.s9b" },
    ],
  },
  /** MIT ライセンス下の第三者コンテンツの著作権表示。 */
  licenses: {
    updated: "2026-11-19",
    sections: [{ h: "legal.licenses.s0h", b: "legal.licenses.s0b" }],
  },
};

const DOC_TITLE_KEYS: Record<LegalDoc, MessageKey> = {
  terms: "legal.terms.title",
  privacy: "legal.privacy.title",
  licenses: "legal.licenses.title",
};

export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { t } = useLocale();
  const content = LEGAL_DOCS[doc];
  const others = (Object.keys(LEGAL_DOCS) as LegalDoc[]).filter((key) => key !== doc);
  return (
    <Box sx={{ minHeight: "100dvh" }}>
      <PublicNav current="overview" />
      <Container maxWidth="md" sx={{ py: { xs: 4, md: 6 } }}>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate("/")} sx={{ mb: 2, color: "text.secondary" }}>
          {t("common.backOverview")}
        </Button>
        <Typography variant="h4" component="h1" gutterBottom>
          {t(DOC_TITLE_KEYS[doc])}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 3 }}>
          {t("legal.established", { date: content.updated })}
        </Typography>
        <Stack spacing={3}>
          {content.sections.map((section) => (
            <Box key={section.h} component="section">
              <Typography sx={{ fontSize: 16, fontWeight: 700, mb: 0.5 }}>{t(section.h)}</Typography>
              <Typography variant="body1" color="text.secondary" sx={{ whiteSpace: "pre-line" }}>
                {t(section.b, { product: PRODUCT_NAME })}
              </Typography>
            </Box>
          ))}
        </Stack>
        <Stack direction="row" spacing={1} sx={{ mt: 6 }}>
          {others.map((key) => (
            <Button key={key} size="small" variant="outlined" onClick={() => navigate(`/${key}`)}>
              {t(DOC_TITLE_KEYS[key])}
            </Button>
          ))}
          <Button size="small" onClick={() => navigate("/")}>
            {t("common.backOverview")}
          </Button>
        </Stack>
      </Container>
    </Box>
  );
}
