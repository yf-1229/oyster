/** アンケート分析: アップロード → 自動ラベリング → 条件を変えて確認。 */

import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DownloadIcon from "@mui/icons-material/Download";
import {
  Alert,
  Box,
  Button,
  Card,
  Divider,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Survey, SurveyAnalysis } from "../shared/domain";
import { mergeColumnLabels, type ColumnLabel } from "../shared/labels";
import { api, cacheGet } from "./api";
import { detectSeparator } from "../shared/csv";
import { describeError } from "./errors";
import { LinkifyText } from "./LinkifyText";
import { ListSkeleton } from "./Loading";
import { Empty, PageHeader } from "./PageHeader";
import { usePermissions } from "./permissions";
import { SurveyAnalyze } from "./survey/Analyze";
import { AddSurveySheet } from "./survey/AddSheet";
import { SurveyPreview } from "./survey/Preview";
import { useConfirm } from "./confirm";
import {
  deleteAnalysis,
  fetchAnalyses,
  fetchSurveyDetail,
  needsPreview,
  saveLabels,
} from "./survey/data";

type SurveyData = {
  csv: string;
  columns: string[];
  rows: string[][];
};

export function SurveyPage({
  version,
  groupId,
  onChanged,
  focusId,
}: {
  version: number;
  groupId: string;
  onChanged: () => void;
  /** 指定すると初回読み込み時にこのアンケートを選択する (?survey= の宛先)。 */
  focusId?: string | null;
}) {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const confirmDialog = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Survey | null>(null);
  const [data, setData] = useState<SurveyData | null>(null);
  const [labels, setLabels] = useState<ColumnLabel[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const focusedOnce = useRef(false);
  const { can } = usePermissions();
  const canImport = can("survey.import");
  const canDelete = can("survey.delete");
  const query = `?groupId=${encodeURIComponent(groupId)}`;

  const load = useCallback(async () => {
    const cached = cacheGet<{ surveys: Survey[] }>(`/surveys${query}`);
    if (cached) {
      setSurveys(cached.surveys);
      setError(null);
      setLoading(false);
    }
    try {
      const list = await api<{ surveys: Survey[] }>(`/surveys${query}`);
      setSurveys(list.surveys);
      setError(null);
    } catch (caught) {
      setError(describeError(caught, "処理に失敗しました。"));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const openSurvey = useCallback(
    async (target: Survey, forcePreview = false) => {
      setLoadingDetail(true);
      setSelected(target);
      setData(null);
      setAppliedAnalysis(null);
      try {
        const detail = await fetchSurveyDetail(target.id);
        setData({ csv: detail.csv, columns: detail.columns, rows: detail.rows });
        // 保存済みラベルと列を突き合わせる。古い取り込みで列名がずれていても
        // 位置で引き継ぎ、足りない列は推定で埋める (列が 1 枚も欠けない)。
        const stored = detail.survey.columnLabels;
        setLabels(mergeColumnLabels(detail.columns, detail.rows, stored));
        if (forcePreview || needsPreview(detail.survey) || stored.length !== detail.columns.length) {
          setMode("preview");
        } else {
          setMode("analyze");
        }
        setError(null);
      } catch (caught) {
        setError(describeError(caught, "アンケートを読み込めませんでした。"));
        setSelected(null);
      } finally {
        setLoadingDetail(false);
      }
    },
    [],
  );

  const [mode, setMode] = useState<"preview" | "analyze">("preview");
  const [analyses, setAnalyses] = useState<SurveyAnalysis[]>([]);
  const [appliedAnalysis, setAppliedAnalysis] = useState<SurveyAnalysis | null>(null);
  const canSaveAnalysis = can("survey.saveAnalysis");

  const loadAnalyses = useCallback(async (surveyId: string) => {
    try {
      setAnalyses(await fetchAnalyses(surveyId));
    } catch {
      setAnalyses([]);
    }
  }, []);

  // まとめ一覧と分析画面は同じデータで動くので、アンケートを開いたときに一緒に取得する。
  useEffect(() => {
    if (selected && mode === "analyze") void loadAnalyses(selected.id);
  }, [selected, mode, loadAnalyses]);

  // focusId (?survey=) は初回の一覧取得後に一度だけ開く。
  useEffect(() => {
    if (focusedOnce.current || !focusId || surveys.length === 0) return;
    const target = surveys.find((survey) => survey.id === focusId);
    if (!target) return;
    focusedOnce.current = true;
    void openSurvey(target);
  }, [focusId, surveys, openSurvey]);

  async function upload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("groupId", groupId);
      const result = await api<{ survey: Survey }>("/surveys", { method: "POST", body: form });
      await load();
      onChanged();
      await openSurvey({ ...result.survey }, true);
    } catch (caught) {
      setError(describeError(caught, "アップロードに失敗しました。"));
    } finally {
      setUploading(false);
    }
  }

  async function analyze() {
    if (!selected) return;
    setSaving(true);
    try {
      const saved = await saveLabels(selected.id, labels);
      setSurveys((current) =>
        current.map((survey) => (survey.id === saved.id ? saved : survey)),
      );
      setSelected(saved);
      setMode("analyze");
      setError(null);
    } catch (caught) {
      setError(describeError(caught, "ラベルの保存に失敗しました。"));
    } finally {
      setSaving(false);
    }
  }

  async function remove(survey: Survey) {
    if (!(await confirmDialog({ title: `「${survey.title}」を削除`, message: "削除しますか?", confirmLabel: "削除", danger: true }))) return;
    try {
      await api(`/surveys/${survey.id}`, { method: "DELETE" });
      if (selected?.id === survey.id) {
        setSelected(null);
        setData(null);
      }
      await load();
      onChanged();
    } catch (caught) {
      setError(describeError(caught, "処理に失敗しました。"));
    }
  }

  async function downloadOriginal(survey: Survey) {
    try {
      const detail = await fetchSurveyDetail(survey.id);
      // Excel (日本語) でそのまま開けるように BOM を付ける。再取り込み時は BOM を捨てる。
      // カンマ以外で保存された表は、Excel が 1 列に潰さないよう sep= のヒントも付ける。
      const separator = detectSeparator(detail.csv);
      const hint = separator === "," ? "" : `sep=${separator}\r\n`;
      const url = URL.createObjectURL(
        new Blob([`\uFEFF${hint}${detail.csv}`], { type: "text/csv;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = survey.fileName || `${survey.title}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(describeError(caught, "ダウンロードに失敗しました。"));
    }
  }

  return (
    <Box>
      <PageHeader
        title="アンケート分析"
        description="CSVをアップロードすると自動でラベル付けし、条件を変えながら集計を確認できます。"
      />
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {canImport && (
        <Button startIcon={<AddIcon />} variant="outlined" sx={{ mb: 2 }} onClick={() => setAddOpen(true)}>
          アンケートを追加
        </Button>
      )}
      <AddSurveySheet
        open={addOpen}
        groupId={groupId}
        surveys={surveys}
        uploading={uploading}
        onClose={() => setAddOpen(false)}
        onUpload={upload}
        onSelect={(survey) => void openSurvey(survey)}
        onImported={async () => {
          await load();
          onChanged();
        }}
        onError={setError}
      />

      {selected && data ? (
        mode === "preview" ? (
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>{selected.title} — ラベルの確認</Typography>
            <SurveyPreview
              survey={selected}
              labels={labels}
              rows={data.rows}
              columns={data.columns}
              saving={saving}
              onLabelsChange={setLabels}
              onAnalyze={analyze}
            />
          </Box>
        ) : (
          <Box>
            {analyses.length > 0 && (
              <Stack spacing={1} sx={{ mb: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  保存されたまとめ — タップするとその条件で開きます
                </Typography>
                {analyses.map((analysis) => (
                  <Card
                    key={analysis.id}
                    variant="outlined"
                    sx={{
                      p: 1.5,
                      cursor: "pointer",
                      bgcolor: appliedAnalysis?.id === analysis.id ? "action.selected" : undefined,
                    }}
                    onClick={() => setAppliedAnalysis(analysis)}
                  >
                    <Stack direction="row" sx={{ alignItems: "flex-start", gap: 1 }}>
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 700 }}>{analysis.title}</Typography>
                        {analysis.memo && (
                          <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
                          >
                            <LinkifyText text={analysis.memo} />
                          </Typography>
                        )}
                      </Box>
                      {canSaveAnalysis && (
                        <IconButton
                          aria-label="まとめを削除"
                          onClick={async (event) => {
                            event.stopPropagation();
                            if (!(await confirmDialog({ title: `「${analysis.title}」を削除`, message: "削除しますか?", confirmLabel: "削除", danger: true }))) return;
                            try {
                              await deleteAnalysis(selected.id, analysis.id);
                              await loadAnalyses(selected.id);
                              if (appliedAnalysis?.id === analysis.id) setAppliedAnalysis(null);
                            } catch (caught) {
                              setError(describeError(caught, "まとめの削除に失敗しました。"));
                            }
                          }}
                        >
                          <DeleteOutlinedIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  </Card>
                ))}
                <Divider sx={{ mb: 1 }} />
              </Stack>
            )}
            <SurveyAnalyze
              survey={selected}
              columns={data.columns}
              rows={data.rows}
              labels={labels}
              appliedAnalysis={appliedAnalysis}
              onAnalysisApplied={() => setAppliedAnalysis(null)}
              onAnalysesChanged={() => void loadAnalyses(selected.id)}
              onEditLabels={() => setMode("preview")}
              onBack={() => {
                setSelected(null);
                setData(null);
                setAppliedAnalysis(null);
              }}
              onError={setError}
            />
          </Box>
        )
      ) : (
        <>
          {loading || loadingDetail ? (
            <ListSkeleton count={3} height={64} />
          ) : surveys.length === 0 ? (
            <Empty>まだアンケートがありません。「アンケートを追加」から始められます。</Empty>
          ) : (
            <Stack spacing={1} sx={{ mb: 3 }}>
              {surveys.map((survey) => (
                <Card
                  key={survey.id}
                  variant="outlined"
                  sx={{
                    p: 1.5,
                    display: "flex",
                    alignItems: "center",
                    gap: 2,
                    cursor: "pointer",
                    bgcolor: selected?.id === survey.id ? "action.selected" : undefined,
                  }}
                  onClick={() => void openSurvey(survey)}
                >
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700 }}>{survey.title}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {survey.rowCount}行・{survey.columns.length}列・{survey.fileName}
                    </Typography>
                  </Box>
                  <IconButton
                    aria-label="ダウンロード"
                    onClick={(event) => {
                      event.stopPropagation();
                      void downloadOriginal(survey);
                    }}
                  >
                    <DownloadIcon fontSize="small" />
                  </IconButton>
                  {canDelete && (
                    <IconButton
                      aria-label="削除"
                      onClick={(event) => {
                        event.stopPropagation();
                        void remove(survey);
                      }}
                    >
                      <DeleteOutlinedIcon fontSize="small" />
                    </IconButton>
                  )}
                </Card>
              ))}
            </Stack>
          )}
        </>
      )}
    </Box>
  );
}
