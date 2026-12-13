import DownloadIcon from "@mui/icons-material/Download";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  FormControlLabel,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { PRODUCT_NAME } from "../shared/brand";
import { EXPORT_LABELS, EXPORT_TYPES, type ExportType } from "../shared/domain";
import { PageHeader } from "./PageHeader";
import { TemplatesPanel } from "./Templates";
import { AutomationsPanel } from "./AutomationsPanel";
import { usePermissions } from "./permissions";

export function SettingsPage({
  version,
  showExport = true,
  groupId,
}: {
  version: number;
  showExport?: boolean;
  groupId?: string | null;
}) {
  const { can, canManageGroup } = usePermissions();

  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<ExportType[]>([...EXPORT_TYPES]);

  async function exportMarkdown() {
    setError(null);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ types, groupId: groupId ?? null }),
      });
      if (!res.ok) throw new Error("export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${PRODUCT_NAME}-${new Date().toISOString().slice(0, 10)}.md`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("エクスポートできませんでした");
    }
  }

  return (
    <Box>
      <PageHeader
        title="エクスポート"
        description={showExport ? "タスク・決定事項・イベント・議事録を Markdown で書き出します" : "Markdown で書き出せます"}
      />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={2} sx={{ maxWidth: 720 }}>

        {showExport && can("export.run") && (
          <Card sx={{ p: 2 }}>
            <Typography sx={{ fontSize: 16, fontWeight: 600 }}>Markdown エクスポート</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
              対象を選んで時系列の markdown を出力します
            </Typography>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mb: 2 }}>
              {EXPORT_TYPES.map((type) => (
                <FormControlLabel
                  key={type}
                  sx={{ ml: 0 }}
                  control={
                    <Checkbox
                      size="small"
                      checked={types.includes(type)}
                      onChange={(event) =>
                        setTypes((current) =>
                          event.target.checked
                            ? [...current, type]
                            : current.filter((value) => value !== type),
                        )
                      }
                    />
                  }
                  label={<Typography variant="body2">{EXPORT_LABELS[type]}</Typography>}
                />
              ))}
            </Stack>
            <Button
              variant="contained"
              startIcon={<DownloadIcon />}
              onClick={() => void exportMarkdown()}
              disabled={types.length === 0}
            >
              エクスポート
            </Button>
          </Card>
        )}

        {groupId && (
          <Card sx={{ p: 2 }}>
            <TemplatesPanel groupId={groupId} version={version} />
          </Card>
        )}

        {groupId && canManageGroup && (
          <Card sx={{ p: 2 }}>
            <AutomationsPanel groupId={groupId} version={version} />
          </Card>
        )}

      </Stack>
    </Box>
  );
}
