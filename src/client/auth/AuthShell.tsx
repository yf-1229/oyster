import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { PRODUCT_NAME } from "../../shared/brand";
import { glassSurface } from "../theme";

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
        <Box sx={{ textAlign: "center", mb: 4 }}>
          <Typography
            component="div"
            sx={{ fontSize: 30, fontWeight: 700, color: "primary.main", letterSpacing: "-0.02em" }}
          >
            {PRODUCT_NAME}
          </Typography>
        </Box>

        <Paper
          elevation={0}
          sx={{
            ...glassSurface,
            p: { xs: 3, sm: 4 },
            borderRadius: "var(--oc-radius-surface)",
            bgcolor: "background.paper",
          }}
        >
          <Typography variant="h5" component="h1" sx={{ mb: 2 }}>
            {title}
          </Typography>
          {children}
        </Paper>

        {footer && <Box sx={{ textAlign: "center", mt: 2 }}>{footer}</Box>}
      </Box>
    </Box>
  );
}
