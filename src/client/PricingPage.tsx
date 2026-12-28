import { Box, Button, Container, Stack, Typography } from "@mui/material";
import { PRODUCT_NAME } from "../shared/brand";
import { useLocale } from "./i18n";
import { PublicNav } from "./PublicNav";
import { navigate } from "./router";
import { glassSurface } from "./theme";

/**
 * 公開の無料βページ。ログイン不要。/pricing。
 * 2027年12月までの無料βであることと、正式版の予定だけを載せる。
 */

const FACTS = [
  { id: "period" },
  { id: "slots" },
  { id: "features" },
] as const;

export function PricingPage() {
  const { t } = useLocale();
  return (
    <Box sx={{ minHeight: "100dvh" }}>
      <PublicNav current="pricing" />
      <Container maxWidth="lg" sx={{ py: { xs: 5, md: 8 } }}>
        <Typography
          variant="caption"
          sx={{ letterSpacing: "0.08em", fontWeight: 700, color: "text.secondary" }}
        >
          FREE BETA
        </Typography>
        <Typography variant="h3" component="h1" sx={{ mt: 0.5, mb: 1 }}>
          {t("pricing.title")}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 640 }}>
          {t("pricing.intro", { product: PRODUCT_NAME })}
        </Typography>

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" },
            gap: 2,
            mt: { xs: 4, md: 6 },
          }}
        >
          {FACTS.map((fact) => (
            <Box
              component="section"
              key={fact.id}
              sx={{
                p: { xs: 2.5, md: 3 },
                ...glassSurface,
                borderRadius: "var(--oc-radius-surface)",
                bgcolor: "background.paper",
              }}
            >
              <Typography
                variant="caption"
                sx={{ letterSpacing: "0.06em", fontWeight: 700, color: "text.secondary" }}
              >
                {t(`pricing.facts.${fact.id}.label` as const)}
              </Typography>
              <Typography
                sx={{ mt: 0.5, mb: 2, fontSize: { xs: 22, md: 24 }, fontWeight: 600, letterSpacing: "-0.02em" }}
              >
                {t(`pricing.facts.${fact.id}.value` as const)}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t(`pricing.facts.${fact.id}.body` as const)}
              </Typography>
            </Box>
          ))}
        </Box>

        <Box
          sx={{
            mt: { xs: 4, md: 6 },
            p: { xs: 2.5, md: 3 },
            ...glassSurface,
            borderRadius: "var(--oc-radius-surface)",
            bgcolor: "background.paper",
          }}
        >
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            {t("pricing.officialTitle")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("pricing.officialBody")}
          </Typography>
        </Box>

        <Box
          sx={{
            mt: { xs: 2, md: 3 },
            p: { xs: 2.5, md: 3 },
            ...glassSurface,
            borderRadius: "var(--oc-radius-surface)",
            borderColor: "text.primary",
            bgcolor: "background.paper",
          }}
        >
          <Typography variant="h6" component="h2" sx={{ mb: 0.5 }}>
            {t("pricing.joinTitle")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t("pricing.joinBody")}
          </Typography>
          <Stack direction="row" spacing={1.5} sx={{ flexWrap: "wrap", rowGap: 1 }}>
            <Button variant="contained" onClick={() => navigate("/signup")}>
              {t("pricing.ctaSignup")}
            </Button>
            <Button variant="outlined" href="mailto:branchead@zohomail.jp">
              {t("pricing.contactEmail")}
            </Button>
            <Button variant="outlined" href="https://x.com/branc_head" target="_blank" rel="noreferrer">
              {t("pricing.contactX")}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
            {t("pricing.ctaNote")}
          </Typography>
        </Box>
      </Container>
    </Box>
  );
}
