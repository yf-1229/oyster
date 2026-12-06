import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { PRODUCT_NAME } from "../../shared/brand";
import { LocaleSwitch } from "../i18n";

/** ログイン / 新規登録で共有する枠。ブランドヘッダーとカードだけを持つ。 */
export function AuthShell({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 3 }}>
      <Box sx={{ width: "100%", maxWidth: 400 }}>
        <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 1 }}>
          <LocaleSwitch />
        </Box>
        <Box sx={{ textAlign: "center", mb: 4 }}>
          <Typography variant="h3" sx={{ fontSize: 30, color: "primary.main" }}>
            {PRODUCT_NAME}
          </Typography>
        </Box>

        <Paper
          elevation={0}
          sx={{
            p: { xs: 3, sm: 4 },
            border: "1px solid",
            borderRadius: 1,
            borderColor: "divider",
            borderTop: "3px solid",
            borderTopColor: "primary.main",
          }}
        >
          <Typography variant="h5" sx={{ mb: 2 }}>
            {title}
          </Typography>
          {children}
        </Paper>

        {footer && <Box sx={{ textAlign: "center", mt: 2 }}>{footer}</Box>}
      </Box>
    </Box>
  );
}
