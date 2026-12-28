import { Box, Stack, Typography } from "@mui/material";
import { createContext, useContext, type ReactNode } from "react";
import { glassSurface, headingRule } from "./theme";

/**
 * 見出しの大きさの階層。グループ画面のように「ページ (グループ) の中にタブがある」
 * 場所では、タブ側の見出しを h6 に落として二重の h3 を作らない。
 */
const HeaderScope = createContext<"page" | "section">("page");

/** この内側の PageHeader を節の見出し (h6) として描く。 */
export function SectionScope({ children }: { children: ReactNode }) {
  return <HeaderScope.Provider value="section">{children}</HeaderScope.Provider>;
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const scope = useContext(HeaderScope);
  return (
    <Box sx={{ mb: 3 }}>
      <Box
        sx={{
          display: "flex",
          // 節の見出しは、モバイルでも「説明は左・操作は右」の 1 行に収める。
          // ページ見出しは題が大きいので、モバイルでは縦に積む。
          flexDirection: scope === "section" ? "row" : { xs: "column", md: "row" },
          alignItems:
            scope === "section"
              ? { xs: "flex-start", md: "center" }
              : { xs: "stretch", md: "flex-end" },
          gap: 1,
        }}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          {scope === "page" && (
            <Box
              aria-hidden
              sx={{
                width: 20,
                height: 3,
                mb: 1.5,
                borderRadius: "999px",
                bgcolor: "text.primary",
              }}
            />
          )}
          {/* ページの題は h1、節の題は h2。h3 から h6 へ飛ぶと読み上げの目次が壊れる。 */}
          <Typography
            variant={scope === "section" ? "h6" : "h3"}
            component={scope === "section" ? "h2" : "h1"}
          >
            {title}
          </Typography>
          {description && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {description}
            </Typography>
          )}
        </Box>
        {action && (
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              rowGap: 1,
              alignItems: "center",
              justifyContent: "flex-end",
            }}
          >
            {action}
          </Box>
        )}
      </Box>
      {/* 見出しの下の 1 本。面の幅いっぱいに引くので、操作ボタンの有無で線の長さが変わらない。 */}
      <Box sx={headingRule} />
    </Box>
  );
}

/**
 * 節の見出し。h6・操作・件数を 1 行に並べ、下に必ず細罫を 1 本引く。
 *
 * 行の高さを 34px に固定してあるので、ボタンがある節と無い節で罫線の位置が揃う。
 */
export function SectionHeader({
  title,
  count,
  action,
}: {
  title: string;
  count?: string;
  action?: ReactNode;
}) {
  return (
    <Box sx={{ mb: 1.5 }}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, minHeight: 34 }}>
        <Typography variant="h6" component="h3">{title}</Typography>
        <Box sx={{ flexGrow: 1 }} />
        {action}
        {count && (
          <Typography variant="caption" color="text.secondary">
            {count}
          </Typography>
        )}
      </Stack>
      <Box sx={headingRule} />
    </Box>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Box
      sx={{
        ...glassSurface,
        px: 2,
        py: 2,
        borderRadius: "var(--oc-radius-surface)",
        color: "var(--oc-text-quiet)",
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        sx={{ alignItems: { xs: "flex-start", sm: "center" } }}
      >
        <Typography variant="body2" sx={{ flexGrow: 1 }}>
          {children}
        </Typography>
        {action}
      </Stack>
    </Box>
  );
}
