import MenuIcon from "@mui/icons-material/Menu";
import { Box, Button, Container, IconButton, Menu, MenuItem, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { PRODUCT_NAME } from "../shared/brand";
import { useLocale } from "./i18n";
import { navigate } from "./router";
import { glassSurface } from "./theme";

type Section = { key: "overview" | "preview" | "docs" | "pricing"; label: "nav.overview" | "nav.preview" | "nav.docs" | "nav.pricing"; path: string };

const SECTIONS: Section[] = [
  { key: "overview", label: "nav.overview", path: "/" },
  { key: "preview", label: "nav.preview", path: "/preview" },
  { key: "docs", label: "nav.docs", path: "/docs" },
  { key: "pricing", label: "nav.pricing", path: "/pricing" },
];

/**
 * ログアウト状態で表示する上部ナビ。浮いたピルバー。
 *
 * 幅が足りない端末 (390px) では、節のリンクをメニューに畳んで
 * ログイン / 新規登録だけを残す。以前は 6 つを 1 行に詰めていたため、
 * ラベルが 2 行に折り返し、右端のボタンが見えないまま切れていた。
 */
export function PublicNav({ current }: { current: "overview" | "preview" | "docs" | "pricing" }) {
  const { t } = useLocale();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const linkSx = (key: Section["key"]) => ({
    whiteSpace: "nowrap" as const,
    flexShrink: 0,
    px: { xs: 1.25, md: 2 },
    color: current === key ? "text.primary" : "text.secondary",
    borderColor: current === key ? "text.primary" : "divider",
  });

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
            gap: { xs: 0.5, md: 1 },
            ...glassSurface,
            borderRadius: "var(--oc-radius-control)",
            bgcolor: "background.paper",
            px: { xs: 1, md: 1.5 },
            // はみ出した操作を黙って切らない (切ると押せないボタンが残る)。
            overflow: "visible",
          }}
        >
          <Typography
            component="button"
            type="button"
            onClick={() => navigate("/")}
            sx={{
              all: "unset",
              cursor: "pointer",
              px: { xs: 0.75, md: 1.5 },
              fontSize: 17,
              fontWeight: 600,
              whiteSpace: "nowrap",
              flexShrink: 0,
              color: "text.primary",
            }}
          >
            {PRODUCT_NAME}
          </Typography>
          <Box sx={{ flexGrow: 1 }} />

          {/* 広い面では節のリンクを並べる */}
          {SECTIONS.map((section) => (
            <Button
              key={section.key}
              size="small"
              onClick={() => navigate(section.path)}
              sx={{ display: { xs: "none", md: "inline-flex" }, ...linkSx(section.key) }}
            >
              {t(section.label)}
            </Button>
          ))}

          {/* 狭い面では節のリンクを 1 つのメニューに畳む */}
          <IconButton
            size="small"
            aria-label={t("nav.menu")}
            aria-haspopup="menu"
            aria-expanded={menu ? true : undefined}
            onClick={(event) => setMenu(event.currentTarget)}
            sx={{ display: { xs: "inline-flex", md: "none" }, color: "text.secondary" }}
          >
            <MenuIcon fontSize="small" />
          </IconButton>

          <Button
            size="small"
            onClick={() => navigate("/login")}
            sx={{ whiteSpace: "nowrap", flexShrink: 0, px: { xs: 1.25, md: 2 }, color: "text.secondary" }}
          >
            {t("nav.login")}
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={() => navigate("/signup")}
            sx={{ whiteSpace: "nowrap", flexShrink: 0, px: { xs: 1.25, md: 2 } }}
          >
            {t("nav.signup")}
          </Button>
        </Stack>
      </Container>

      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        {SECTIONS.map((section) => (
          <MenuItem
            key={section.key}
            selected={current === section.key}
            onClick={() => {
              setMenu(null);
              navigate(section.path);
            }}
          >
            {t(section.label)}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
