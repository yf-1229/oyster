import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { glassSurface, headingRule } from "./theme";

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Box
      sx={{
        mb: 3,
        display: "flex",
        flexDirection: { xs: "column", md: "row" },
        alignItems: { xs: "stretch", md: "flex-end" },
        gap: 1,
      }}
    >
      <Box sx={{ ...headingRule, flexGrow: 1, minWidth: 0 }}>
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
        <Typography variant="h3">{title}</Typography>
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
            justifyContent: { xs: "flex-start", md: "flex-end" },
          }}
        >
          {action}
        </Box>
      )}
    </Box>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        ...glassSurface,
        px: 2,
        py: 2,
        borderRadius: "20px",
        color: "text.secondary",
      }}
    >
      <Typography variant="body2">{children}</Typography>
    </Box>
  );
}
