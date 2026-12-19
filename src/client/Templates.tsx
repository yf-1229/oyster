import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import {
  TEMPLATE_KINDS,
  TEMPLATE_KIND_LABELS,
  describeTemplate,
  templatePermission,
  type Template,
  type TemplateKind,
  type TemplatePayload,
} from "../shared/templates";
import { api } from "./api";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { quietText } from "./theme";

/**
 * 入力フォームの上に置くテンプレート選択。選択すると buildPayload の内容を保存し、
 * 選んだテンプレートを onApply でフォームへ流し込む。
 */
export function TemplateBar({
  groupId,
  kind,
  buildPayload,
  onApply,
}: {
  groupId: string | null;
  kind: TemplateKind;
  buildPayload: () => TemplatePayload;
  onApply: (payload: TemplatePayload) => void;
}) {
  const { can } = usePermissions();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selected, setSelected] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSave = can(templatePermission(kind));

  const load = useCallback(async () => {
    if (!groupId) return;
    try {
      const data = await api<{ templates: Template[] }>(
        `/templates?groupId=${encodeURIComponent(groupId)}&kind=${kind}`,
      );
      setTemplates(data.templates);
      setError(null);
    } catch {
      setTemplates([]);
      setError("テンプレートを取得できませんでした");
    }
  }, [groupId, kind]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!groupId) return null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/templates", {
        method: "POST",
        body: JSON.stringify({ kind, groupId, name, payload: buildPayload() }),
      });
      setSaveOpen(false);
      setName("");
      await load();
    } catch {
      setError("保存できませんでした (同じ名前があるかもしれません)");
    } finally {
      setBusy(false);
    }
  }

  if (templates.length === 0 && !canSave && !error) return null;

  return (
    <Box>
      {(templates.length > 0 || canSave) && (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
          {templates.length > 0 && (
            <>
              <TextField
                select
                size="small"
                value={selected}
                onChange={(event) => {
                  const value = event.target.value;
                  setSelected("");
                  const template = templates.find((item) => item.id === value);
                  if (template) onApply(template.payload);
                }}
                slotProps={{ select: { displayEmpty: true }, htmlInput: { "aria-label": "テンプレート" } }}
                sx={{ minWidth: 180 }}
              >
                <MenuItem value="">テンプレート</MenuItem>
                {templates.map((template) => (
                  <MenuItem key={template.id} value={template.id}>
                    {template.name}
                  </MenuItem>
                ))}
              </TextField>
              <Typography variant="caption" sx={quietText}>
                {templates.length} 件
              </Typography>
            </>
          )}
          {canSave && (
            <Button size="small" startIcon={<SaveOutlinedIcon />} onClick={() => setSaveOpen(true)}>
              {templates.length === 0 ? "テンプレートとして保存" : "現在の内容を保存"}
            </Button>
          )}
        </Stack>
      )}
      {error && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {error}
        </Alert>
      )}

      <Dialog open={saveOpen} onClose={() => setSaveOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 600 }}>テンプレートとして保存</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label="テンプレート名"
            value={name}
            onChange={(event) => setName(event.target.value)}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setSaveOpen(false)} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button variant="contained" disabled={busy || !name.trim()} onClick={() => void save()}>
            保存
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** 設定タブに置く、グループのテンプレート一覧。 */
export function TemplatesPanel({ groupId, version }: { groupId: string; version: number }) {
  const { can } = usePermissions();
  const confirmDialog = useConfirm();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ templates: Template[] }>(
        `/templates?groupId=${encodeURIComponent(groupId)}`,
      );
      setTemplates(data.templates);
      setError(null);
    } catch {
      setError("テンプレートを取得できませんでした");
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function remove(template: Template) {
    if (
      !(await confirmDialog({
        title: `「${template.name}」を削除しますか`,
        confirmLabel: "削除",
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api(`/templates/${template.id}`, { method: "DELETE" });
      await load();
    } catch {
      setError("削除できませんでした");
    }
  }

  return (
    <Box>
      <Typography sx={{ fontSize: 15, fontWeight: 700, mb: 0.5 }}>テンプレート</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        タスク・議事録の入力内容を再利用できます。各フォームの「テンプレート」から選べます。
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {templates.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          まだテンプレートがありません。タスクや議事録の追加画面から保存できます。
        </Typography>
      ) : (
        <Stack spacing={1}>
          {TEMPLATE_KINDS.map((kind) => {
            const list = templates.filter((template) => template.kind === kind);
            if (list.length === 0) return null;
            return (
              <Box key={kind}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  {TEMPLATE_KIND_LABELS[kind]}
                </Typography>
                <Stack spacing={0.5} sx={{ mt: 0.5 }}>
                  {list.map((template) => (
                    <Stack
                      key={template.id}
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: "center",
                        border: "1px solid",
                        borderColor: "divider",
                        px: 1.25,
                        py: 0.75,
                      }}
                    >
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Typography sx={{ fontSize: 14, fontWeight: 600 }} noWrap>
                          {template.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                          {describeTemplate(template.kind, template.payload)}
                        </Typography>
                      </Box>
                      {can(templatePermission(template.kind)) && (
                        <IconButton size="small" aria-label="削除" onClick={() => void remove(template)}>
                          <DeleteOutlinedIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  ))}
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
