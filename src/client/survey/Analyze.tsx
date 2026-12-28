/** 分析画面: テンプレート集計カード (棒+円) + 条件ボトムシート + n数・除外・確認/却下 + まとめ保存 + PDF。 */

import AddCommentOutlinedIcon from "@mui/icons-material/AddCommentOutlined";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FilterListOutlinedIcon from "@mui/icons-material/FilterListOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  IconButton,
  Slider,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  applyStudyFilters,
  composition,
  formatNumber,
  multiResponse,
  numericSummary,
  periodRange,
  scaleDistribution,
  textAnalysis,
  timeSeries,
  type StudyFilter,
} from "../../shared/analysis";
import type {
  Survey,
  SurveyAnalysis,
  SurveyDismissReason,
  SurveyFeedback,
  SurveyFeedbackStatus,
} from "../../shared/domain";
import { SURVEY_DISMISS_REASON_LABELS, SURVEY_DISMISS_REASONS } from "../../shared/domain";
import { toNumber, type ColumnLabel } from "../../shared/labels";
import { describeError } from "../errors";
import { borderTokens, glassSurface } from "../theme";
import { fetchFeedback, saveAnalysis, saveFeedback } from "./data";
import { DonutChart, exportSvgToPng, HorizontalBars, VerticalBars } from "./charts";
import { exportSurveyPdf, type PdfSection } from "./pdf";

type Draft = {
  category: Record<string, string[]>;
  range: Record<string, [number, number]>;
  periodDays: number | null;
  customFrom: string;
  customTo: string;
  excludeShort: boolean;
};

type ColumnStats = {
  labels: ColumnLabel[];
  categoryChoices: Record<string, string[]>;
  profileColumns: string[];
  numberExtents: Record<string, { min: number; max: number }>;
  dateColumn: string | null;
  secondsColumn: string | null;
  period: { from: string; to: string } | null;
};

type AnalysisBody = {
  charts: ReactNode[];
  n: number;
  note: string;
  freeTextEntries?: Array<{ text: string; profile: Array<{ label: string; value: string }> }>;
};

const EMPTY_DRAFT: Draft = {
  category: {},
  range: {},
  periodDays: null,
  customFrom: "",
  customTo: "",
  excludeShort: false,
};

const SMALL_N = 30;

function collectStats(survey: Survey, columns: string[], rows: string[][], labels: ColumnLabel[]): ColumnStats {
  const labelOf = (name: string) => labels.find((label) => label.name === name);
  const categoryChoices: Record<string, string[]> = {};
  const profileColumns: string[] = [];
  const numberExtents: Record<string, { min: number; max: number }> = {};
  let dateColumn: string | null = null;
  let period: { from: string; to: string } | null = null;
  let secondsColumn: string | null = null;

  columns.forEach((column, index) => {
    const label = labelOf(column);
    if (!label) return;
    if (label.role === "category") {
      const counted = new Map<string, number>();
      for (const row of rows) {
        const cell = (row[index] ?? "").trim();
        if (cell !== "") counted.set(cell, (counted.get(cell) ?? 0) + 1);
      }
      const choices = [...counted.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30)
        .map(([value]) => value);
      if (choices.length > 1) categoryChoices[column] = choices;
      // 自由記述のプロフィール表示に使う属性列 (学年・性別・部活動など)。
      if (choices.length > 1 && choices.length <= 30) profileColumns.push(column);
    } else if (label.role === "amount" || label.role === "quantity") {
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      for (const row of rows) {
        const value = toNumber(row[index] ?? "");
        if (value === null) continue;
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      if (Number.isFinite(min) && Number.isFinite(max)) numberExtents[column] = { min, max };
      if (/秒|seconds?|所要|所要時間|回答時間/.test(column)) secondsColumn = secondsColumn ?? column;
    } else if (label.role === "date" && !dateColumn) {
      dateColumn = column;
      period = periodRange(rows, index);
    }
  });

  return { labels, categoryChoices, profileColumns, numberExtents, dateColumn, secondsColumn, period };
}

function draftFilters(draft: Draft, stats: ColumnStats): StudyFilter[] {
  const filters: StudyFilter[] = [];
  for (const [column, values] of Object.entries(draft.category)) {
    if (values.length > 0) filters.push({ kind: "category", column, values });
  }
  for (const [column, [min, max]] of Object.entries(draft.range)) {
    const extent = stats.numberExtents[column];
    if (extent && (min !== extent.min || max !== extent.max)) {
      filters.push({ kind: "range", column, min, max });
    }
  }
  if (stats.dateColumn && (draft.periodDays !== null || draft.customFrom || draft.customTo)) {
    filters.push({
      kind: "period",
      column: stats.dateColumn,
      days: draft.periodDays,
      from: draft.customFrom,
      to: draft.customTo,
    });
  }
  if (stats.secondsColumn && draft.excludeShort) {
    filters.push({ kind: "excludeShortSeconds", column: stats.secondsColumn, seconds: 10 });
  }
  return filters;
}

/** 保存されたまとめの条件 (StudyFilter[]) をシートの編集状態に戻す。 */
function draftFromFilters(filters: StudyFilter[]): Draft {
  const draft: Draft = { ...EMPTY_DRAFT, category: {}, range: {} };
  for (const filter of filters) {
    if (filter.kind === "category") {
      draft.category[filter.column] = [...filter.values];
    } else if (filter.kind === "range") {
      draft.range[filter.column] = [filter.min, filter.max];
    } else if (filter.kind === "period") {
      draft.periodDays = filter.days;
      draft.customFrom = filter.from || "";
      draft.customTo = filter.to || "";
    } else if (filter.kind === "excludeShortSeconds") {
      draft.excludeShort = true;
    }
  }
  return draft;
}

function isStudyFilter(value: unknown): value is StudyFilter {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === "category" ||
    kind === "range" ||
    kind === "period" ||
    kind === "excludeShortSeconds"
  );
}

function describeFilter(filter: StudyFilter): string {
  switch (filter.kind) {
    case "category":
      return `${filter.column} = ${filter.values.join(", ")}`;
    case "range":
      return `${filter.column} ${formatNumber(filter.min)}〜${formatNumber(filter.max)}`;
    case "period":
      if (filter.days !== null) return `${filter.column} 過去${filter.days}日`;
      return `${filter.column} ${filter.from || "〜"}〜${filter.to || "〜"}`;
    case "excludeShortSeconds":
      return `${filter.column} ${filter.seconds}秒未満を除外`;
  }
}

/** 役割ごとのテンプレ集計。カード表示と PDF 出力の両方から使う。 */
function templateBody(
  role: ColumnLabel["role"],
  rows: string[][],
  index: number,
  chartId: string,
  profileColumns: string[],
  columns: string[],
): AnalysisBody {
  if (role === "multi") {
    const { rows: items, answered } = multiResponse(rows, index);
    return {
      charts: [
        <HorizontalBars
          key="bars"
          id={chartId}
          items={items.slice(0, 12).map((item) => ({ ...item, ratio: item.rate }))}
          percent
        />,
      ],
      n: answered,
      note: "複数選択 — 回答率 (回答者数が分母)",
    };
  }
  if (role === "scale") {
    const result = scaleDistribution(rows, index);
    return {
      charts: [
        <HorizontalBars key="bars" id={chartId} items={result.rows} percent />,
        ...(result.rows.length > 1
          ? [<DonutChart key="pie" id={`${chartId}-pie`} items={result.rows} />]
          : []),
      ],
      n: result.answered,
      note:
        result.average !== null
          ? `尺度 — 度数分布 (平均 ${formatNumber(result.average)})`
          : "尺度 — 度数分布",
    };
  }
  if (role === "freetext") {
    const result = textAnalysis(rows, index);
    const profileIndexes = profileColumns.map((column) => ({
      label: column,
      index: columns.indexOf(column),
      value: "",
    }));
    const freeTextEntries = rows
      .map((row) => {
        const text = (row[index] ?? "").trim();
        if (!text) return null;
        return {
          text,
          profile: profileIndexes.map(({ label, index: columnIndex }) => ({
            label,
            value: (row[columnIndex] ?? "").trim(),
          })),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    return {
      charts: [],
      n: result.answered,
      note: `フリーテキスト — 平均 ${formatNumber(result.averageLength)} 文字 / 最長 ${result.maxLength} 文字`,
      freeTextEntries,
    };
  }
  if (role === "date") {
    const { points } = timeSeries(rows, index);
    return {
      charts: [<VerticalBars key="bars" id={chartId} items={points} rotateLabels />],
      n: points.reduce((acc, point) => acc + point.count, 0),
      note: "日付 — 時系列の回答数",
    };
  }
  if (role === "amount" || role === "quantity") {
    const { summary, bins } = numericSummary(rows, index);
    return {
      charts: [<VerticalBars key="bars" id={chartId} items={bins} rotateLabels />],
      n: summary.count,
      note: `${role === "amount" ? "金額" : "数量"} — 最小 ${formatNumber(summary.min)} / 中央値 ${formatNumber(summary.median)} / 平均 ${formatNumber(summary.average)} / 最大 ${formatNumber(summary.max)}`,
    };
  }
  const items = composition(rows, index);
  return {
    charts: [
      <HorizontalBars key="bars" id={chartId} items={items} percent />,
      ...(items.length > 1
        ? [<DonutChart key="pie" id={`${chartId}-pie`} items={items} />]
        : []),
    ],
    n: rows.length,
    note: "カテゴリ — 構成比",
  };
}

/** 分析画面。条件を変えると全カードが即時再計算される。 */
export function SurveyAnalyze({
  survey,
  columns,
  rows,
  labels,
  appliedAnalysis,
  onAnalysisApplied,
  onAnalysesChanged,
  onEditLabels,
  onBack,
  onError,
}: {
  survey: Survey;
  columns: string[];
  rows: string[][];
  labels: ColumnLabel[];
  /** まとめ一覧で選択されたビュー。初回に条件を復元しメモを表示する。 */
  appliedAnalysis: SurveyAnalysis | null;
  onAnalysisApplied: () => void;
  onAnalysesChanged: () => void;
  onEditLabels: () => void;
  onBack: () => void;
  onError: (message: string | null) => void;
}) {
  const stats = useMemo(
    () => collectStats(survey, columns, rows, labels),
    [survey, columns, rows, labels],
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [exporting, setExporting] = useState<"png" | "pdf" | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [saveMemo, setSaveMemo] = useState("");
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [feedback, setFeedback] = useState<SurveyFeedback[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);

  useEffect(() => {
    let active = true;
    fetchFeedback(survey.id)
      .then((list) => {
        if (active) setFeedback(list);
      })
      .catch(() => {
        if (active) setFeedback([]);
      });
    return () => {
      active = false;
    };
  }, [survey.id]);

  // まとめが指定されたら条件を復元する (1回だけ)。
  const restoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!appliedAnalysis) return;
    if (restoredRef.current === appliedAnalysis.id) return;
    restoredRef.current = appliedAnalysis.id;
    const saved = (Array.isArray(appliedAnalysis.filters)
      ? (appliedAnalysis.filters as unknown[]).filter(isStudyFilter)
      : []) as StudyFilter[];
    setDraft(draftFromFilters(saved));
  }, [appliedAnalysis]);

  const filters = useMemo(() => draftFilters(draft, stats), [draft, stats]);

  const boundTime = useMemo(() => {
    if (!stats.dateColumn) return null;
    const index = columns.indexOf(stats.dateColumn);
    const range = periodRange(rows, index);
    return range ? Date.parse(`${range.to}T00:00:00Z`) : null;
  }, [stats.dateColumn, columns, rows]);

  const filtered = useMemo(
    () => applyStudyFilters(rows, columns, filters, boundTime),
    [rows, columns, filters, boundTime],
  );

  const excludedByShort = useMemo(() => {
    if (!stats.secondsColumn || !draft.excludeShort) return 0;
    const kept = applyStudyFilters(
      rows,
      columns,
      [{ kind: "excludeShortSeconds", column: stats.secondsColumn, seconds: 10 }],
      null,
    );
    return rows.length - kept.length;
  }, [stats.secondsColumn, draft.excludeShort, rows, columns]);

  const removeFilter = (target: StudyFilter) => {
    setDraft((current) => {
      const next: Draft = { ...current };
      if (target.kind === "category") {
        const category = { ...current.category };
        delete category[target.column];
        next.category = category;
      } else if (target.kind === "range") {
        const range = { ...current.range };
        delete range[target.column];
        next.range = range;
      } else if (target.kind === "period") {
        next.periodDays = null;
        next.customFrom = "";
        next.customTo = "";
      } else {
        next.excludeShort = false;
      }
      return next;
    });
  };

  const setFeedbackFor = useCallback(
    async (
      column: string,
      cardKey: string,
      input:
        | { status: SurveyFeedbackStatus; reason?: SurveyDismissReason }
        | { unset: true },
    ) => {
      try {
        if ("unset" in input) {
          await saveFeedback(survey.id, { columnName: column, cardKey, unset: true });
          setFeedback((current) =>
            current.filter(
              (item) => !(item.columnName === column && item.cardKey === cardKey),
            ),
          );
        } else {
          await saveFeedback(survey.id, {
            columnName: column,
            cardKey,
            status: input.status,
            reason: input.reason,
          });
          setFeedback(await fetchFeedback(survey.id));
        }
        onError(null);
      } catch (caught) {
        onError(describeError(caught, "フィードバックの保存に失敗しました。"));
      }
    },
    [survey.id, onError],
  );

  const saveChart = useCallback(
    async (chartId: string, column: string) => {
      const element = document.getElementById(chartId) as SVGSVGElement | null;
      if (!element) return;
      setExporting("png");
      try {
        await exportSvgToPng(element, `${survey.title}-${column}.png`);
      } catch (caught) {
        onError(describeError(caught, "画像の保存に失敗しました。"));
      } finally {
        setExporting(null);
      }
    },
    [survey.title, onError],
  );

  const submitSavedAnalysis = useCallback(async () => {
    if (!saveTitle.trim()) return;
    setSavingAnalysis(true);
    try {
      await saveAnalysis(survey.id, {
        title: saveTitle.trim(),
        memo: saveMemo,
        filters,
      });
      setSaveOpen(false);
      setSaveTitle("");
      setSaveMemo("");
      onAnalysesChanged();
      onError(null);
    } catch (caught) {
      onError(describeError(caught, "まとめの保存に失敗しました。"));
    } finally {
      setSavingAnalysis(false);
    }
  }, [survey.id, saveTitle, saveMemo, filters, onAnalysesChanged, onError]);

  const savePdf = useCallback(async () => {
    setExporting("pdf");
    try {
      const sections: PdfSection[] = [];
      columns.forEach((column, index) => {
        const label = stats.labels.find((item) => item.name === column);
        if (!label || label.role === "id") return;
        const chartId = `chart-${survey.id}-${index}`;
        const body = templateBody(label.role, filtered, index, chartId, stats.profileColumns, columns);
        const svgs = [chartId, `${chartId}-pie`]
          .map((id) => document.getElementById(id) as SVGSVGElement | null)
          .filter((element): element is SVGSVGElement => element !== null);
        sections.push({
          columnName: column,
          note: body.note,
          n: body.n,
          svg: svgs[0] ?? null,
          moreSvgs: svgs.slice(1),
          feedback: feedback.find(
            (item) => item.columnName === column && item.cardKey === label.role,
          ),
        });
      });
      const summary = [
        `全 ${rows.length.toLocaleString()} 件中 ${filtered.length.toLocaleString()} 件が該当 (条件 ${filters.length} 件)`,
        ...(stats.period ? [`回収期間: ${stats.period.from}〜${stats.period.to}`] : []),
        ...(excludedByShort > 0 ? [`直回答 (10秒未満) ${excludedByShort.toLocaleString()} 件を除外`] : []),
        ...(appliedAnalysis ? [`まとめ: ${appliedAnalysis.title} — ${appliedAnalysis.memo}`] : []),
        ...filters.map((filter) => `条件: ${describeFilter(filter)}`),
      ];
      await exportSurveyPdf(survey, summary, sections);
      onError(null);
    } catch (caught) {
      onError(describeError(caught, "PDF の出力に失敗しました。"));
    } finally {
      setExporting(null);
    }
  }, [
    columns,
    stats,
    survey,
    filtered,
    feedback,
    rows.length,
    filters,
    excludedByShort,
    appliedAnalysis,
    onError,
  ]);

  return (
    <Stack spacing={2} sx={{ pb: 8 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <Button size="small" onClick={onBack}>← 一覧</Button>
        <Button size="small" onClick={onEditLabels}>ラベルを修正</Button>
        <Button
          size="small"
          startIcon={<SaveOutlinedIcon />}
          onClick={() => {
            setSaveTitle(appliedAnalysis ? "" : `${survey.title} の結果`);
            setSaveOpen(true);
          }}
        >
          この結果をまとめとして保存
        </Button>
        <Button
          size="small"
          startIcon={<DownloadOutlinedIcon />}
          disabled={exporting !== null}
          onClick={() => void savePdf()}
        >
          {exporting === "pdf" ? "PDF 生成中..." : "レポート PDF"}
        </Button>
      </Stack>

      {appliedAnalysis && (
        <Alert
          severity="info"
          icon={false}
          action={
            <IconButton aria-label="閉じる" size="small" onClick={onAnalysisApplied}>
              <CloseIcon fontSize="small" />
            </IconButton>
          }
        >
          <Typography sx={{ fontWeight: 700 }}>{appliedAnalysis.title}</Typography>
          {appliedAnalysis.memo && (
            <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
              {appliedAnalysis.memo}
            </Typography>
          )}
        </Alert>
      )}

      <Card variant="outlined" sx={{ p: 2 }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>全体サマリ</Typography>
        <Stack direction="row" spacing={2} sx={{ flexWrap: "wrap", gap: 2 }}>
          <Box>
            <Typography variant="body2" color="text.secondary">有効回答数 (除外後)</Typography>
            <Typography sx={{ fontWeight: 700, fontSize: 20 }}>{filtered.length.toLocaleString()}</Typography>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary">全行数</Typography>
            <Typography sx={{ fontWeight: 700, fontSize: 20 }}>{rows.length.toLocaleString()}</Typography>
          </Box>
          {stats.period && (
            <Box>
              <Typography variant="body2" color="text.secondary">回収期間</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: 20 }}>{stats.period.from}〜{stats.period.to}</Typography>
            </Box>
          )}
          {excludedByShort > 0 && (
            <Box>
              <Typography variant="body2" color="text.secondary">除外 (直回答)</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: 20 }}>{excludedByShort.toLocaleString()} 件</Typography>
            </Box>
          )}
        </Stack>
        <Typography variant="body2" sx={{ mt: 1 }}>
          {rows.length.toLocaleString()} 件中 {filtered.length.toLocaleString()} 件が該当
          {filtered.length < SMALL_N && filtered.length > 0 && " — 母数が少ないため参考値"}
        </Typography>
        {filters.length > 0 && (
          <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", gap: 0.75, mt: 1.5 }}>
            {filters.map((filter, index) => (
              <Chip
                key={`${filter.kind}-${filter.column}-${index}`}
                label={describeFilter(filter)}
                size="small"
                onDelete={() => removeFilter(filter)}
              />
            ))}
            <Chip
              label="すべて解除"
              size="small"
              variant="outlined"
              onClick={() => setDraft(EMPTY_DRAFT)}
            />
          </Stack>
        )}
      </Card>

      {columns.map((column, index) => {
        const label = stats.labels.find((item) => item.name === column);
        if (!label || label.role === "id") return null;
        const chartId = `chart-${survey.id}-${index}`;
        return (
          <AnalysisCard
            key={column}
            chartId={chartId}
            column={column}
            role={label.role}
            rows={filtered}
            index={index}
            columns={columns}
            profileColumns={stats.profileColumns}
            smallN={filtered.length < SMALL_N}
            feedback={feedback.find(
              (item) => item.columnName === column && item.cardKey === label.role,
            )}
            saving={exporting !== null}
            onSetFeedback={(input) => setFeedbackFor(column, label.role, input)}
            onEditLabels={onEditLabels}
            onSave={() => saveChart(chartId, column)}
          />
        );
      })}

      <SaveAnalysisDialog
        open={saveOpen}
        title={saveTitle}
        memo={saveMemo}
        saving={savingAnalysis}
        matches={filtered.length}
        total={rows.length}
        filterCount={filters.length}
        onTitle={setSaveTitle}
        onMemo={setSaveMemo}
        onClose={() => setSaveOpen(false)}
        onSubmit={submitSavedAnalysis}
      />

      <FilterSheet
        open={sheetOpen}
        draft={draft}
        stats={stats}
        matches={filtered.length}
        total={rows.length}
        onClose={() => setSheetOpen(false)}
        onChange={setDraft}
      />

      <Box
        sx={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          mx: 1.5,
          mb: 1.5,
          zIndex: (theme) => theme.zIndex.appBar,
          ...glassSurface,
          borderRadius: "var(--oc-radius-surface)",
          bgcolor: "background.paper",
          overflow: "hidden",
          px: 1.5,
          py: 1,
        }}
      >
        <Button
          fullWidth
          startIcon={<FilterListOutlinedIcon />}
          onClick={() => setSheetOpen(true)}
        >
          {filters.length === 0
            ? `条件なし — ${filtered.length.toLocaleString()} 件`
            : `条件 ${filters.length} 件適用中 · ${filtered.length.toLocaleString()}/${rows.length.toLocaleString()} 件`}
        </Button>
      </Box>
    </Stack>
  );
}

function SaveAnalysisDialog({
  open,
  title,
  memo,
  saving,
  matches,
  total,
  filterCount,
  onTitle,
  onMemo,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  memo: string;
  saving: boolean;
  matches: number;
  total: number;
  filterCount: number;
  onTitle: (value: string) => void;
  onMemo: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogContent sx={{ px: 3, pt: 2.5, display: "grid", gap: 2 }}>
        <Typography sx={{ fontWeight: 700 }}>
          現在の結果をまとめとして保存
        </Typography>
        <Typography variant="body2" color="text.secondary">
          条件 {filterCount} 件 ({matches.toLocaleString()}/{total.toLocaleString()} 件が該当) とその時点の
          ラベルで保存され、グループのメンバーがアンケートページから確認できます。
        </Typography>
        <TextField
          label="タイトル"
          value={title}
          onChange={(event) => onTitle(event.target.value)}
          fullWidth
          size="small"
        />
        <TextField
          label="メモ (気づき・用途など)"
          value={memo}
          onChange={(event) => onMemo(event.target.value)}
          multiline
          minRows={3}
          fullWidth
          size="small"
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>キャンセル</Button>
        <Button variant="contained" disabled={saving || !title.trim()} onClick={onSubmit}>
          {saving ? "保存中..." : "保存"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AnalysisCard({
  chartId,
  column,
  role,
  rows,
  index,
  columns,
  profileColumns,
  smallN,
  feedback,
  saving,
  onSetFeedback,
  onEditLabels,
  onSave,
}: {
  chartId: string;
  column: string;
  role: ColumnLabel["role"];
  rows: string[][];
  index: number;
  columns: string[];
  profileColumns: string[];
  smallN: boolean;
  feedback: SurveyFeedback | undefined;
  saving: boolean;
  onSetFeedback: (
    input: { status: SurveyFeedbackStatus; reason?: SurveyDismissReason } | { unset: true },
  ) => void;
  onEditLabels: () => void;
  onSave: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [answersOpen, setAnswersOpen] = useState(false);
  const body = useMemo(
    () => templateBody(role, rows, index, chartId, profileColumns, columns),
    [role, rows, index, chartId, profileColumns, columns],
  );

  return (
    <Card variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "flex-start", gap: 1 }}>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700 }} noWrap>{column}</Typography>
          <Typography variant="caption" color="text.secondary">{body.note}</Typography>
        </Box>
        <Tooltip title="カードを画像として保存">
          <IconButton size="small" aria-label="画像を保存" onClick={onSave} disabled={saving || body.charts.length === 0}>
            <DownloadOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.5, mb: 1 }}>
        <Chip label={`n=${body.n.toLocaleString()}`} size="small" variant="outlined" />
        {smallN && <Chip label="母数が少ないため参考値" size="small" color="warning" />}
        {feedback?.status === "confirmed" && (
          <Chip size="small" color="success" icon={<CheckIcon />} label="確認済み" />
        )}
        {feedback?.status === "dismissed" && feedback.reason && (
          <Chip
            size="small"
            color="error"
            icon={<CloseIcon />}
            label={`却下 (${SURVEY_DISMISS_REASON_LABELS[feedback.reason]})`}
          />
        )}
      </Stack>
      {body.charts.length === 2 ? (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: "flex-start" }}>
          {body.charts}
        </Stack>
      ) : (
        body.charts
      )}

      {body.freeTextEntries && body.freeTextEntries.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <Button
            size="small"
            startIcon={<AddCommentOutlinedIcon />}
            endIcon={answersOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            onClick={() => setAnswersOpen((current) => !current)}
          >
            回答全文を{answersOpen ? "閉じる" : "表示"} ({body.freeTextEntries.length} 件)
          </Button>
          {answersOpen && (
            <Stack
              spacing={1.5}
              sx={{
                ...glassSurface,
                mt: 1.5,
                maxHeight: 360,
                overflow: "auto",
                borderRadius: "var(--oc-radius-surface)",
                bgcolor: "background.paper",
                p: 1.5,
              }}
            >
              {body.freeTextEntries.map((entry, entryIndex) => (
                <Box key={entryIndex}>
                  <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", gap: 0.5, mb: 0.5 }}>
                    {entry.profile
                      .filter((item) => item.value !== "")
                      .map((item) => (
                        <Chip
                          key={item.label}
                          size="small"
                          variant="outlined"
                          label={`${item.label}: ${item.value}`}
                        />
                      ))}
                  </Stack>
                  <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {entry.text}
                  </Typography>
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      )}

      <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", gap: 0.75, mt: 1.5 }}>
        <Chip
          label="確認"
          size="small"
          color={feedback?.status === "confirmed" ? "primary" : "default"}
          variant={feedback?.status === "confirmed" ? "filled" : "outlined"}
          disabled={saving}
          onClick={() => {
            setChoosing(false);
            onSetFeedback(feedback?.status === "confirmed" ? { unset: true } : { status: "confirmed" });
          }}
        />
        <Chip
          label="却下"
          size="small"
          color={feedback?.status === "dismissed" ? "error" : "default"}
          variant={feedback?.status === "dismissed" ? "filled" : "outlined"}
          disabled={saving}
          onClick={() => setChoosing((current) => !current)}
        />
        {feedback && (
          <Chip
            label="評価を削除"
            size="small"
            variant="outlined"
            disabled={saving}
            onClick={() => {
              setChoosing(false);
              onSetFeedback({ unset: true });
            }}
          />
        )}
      </Stack>
      {choosing && (
        <Box
          sx={{
            mt: 1,
            p: 1.5,
            border: borderTokens.line,
            borderRadius: "var(--oc-radius-surface)",
            "& .MuiChip-root": { borderColor: "warning.main", color: "warning.dark" },
          }}
        >
          <Typography variant="caption" sx={{ fontWeight: 700, color: "warning.dark" }}>
            却下の理由を選ぶ
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", gap: 0.75, mt: 0.75 }}>
            {SURVEY_DISMISS_REASONS.map((reason) => (
              <Chip
                key={reason}
                label={SURVEY_DISMISS_REASON_LABELS[reason]}
                size="small"
                variant="outlined"
                disabled={saving}
                onClick={() => {
                  setChoosing(false);
                  onSetFeedback({ status: "dismissed", reason });
                }}
              />
            ))}
          </Stack>
        </Box>
      )}
      {feedback?.status === "dismissed" && feedback.reason === "wrong_label" && (
        <Button size="small" sx={{ mt: 1 }} onClick={onEditLabels}>
          ラベルを修正する
        </Button>
      )}
    </Card>
  );
}

function FilterSheet({
  open,
  draft,
  stats,
  matches,
  total,
  onClose,
  onChange,
}: {
  open: boolean;
  draft: Draft;
  stats: ColumnStats;
  matches: number;
  total: number;
  onClose: () => void;
  onChange: (draft: Draft) => void;
}) {
  const toggleCategory = (column: string, value: string) => {
    const current = draft.category[column] ?? [];
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    onChange({ ...draft, category: { ...draft.category, [column]: next } });
  };

  const sectionTitle = (text: string, hint: string) => (
    <Box>
      <Typography sx={{ fontWeight: 700 }}>{text}</Typography>
      <Typography variant="caption" color="text.secondary">{hint}</Typography>
    </Box>
  );

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <Stack direction="row" sx={{ alignItems: "center", px: 3, pt: 2.5, gap: 1 }}>
        <Typography sx={{ fontSize: 17, fontWeight: 700, flexGrow: 1 }}>条件を変更</Typography>
        <IconButton size="small" aria-label="閉じる" onClick={onClose} sx={{ color: "text.secondary" }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <DialogContent sx={{ px: 3, pt: 1.5, pb: 2 }}>
        <Card variant="outlined" sx={{ p: 1.5, mb: 2, bgcolor: "action.selected" }}>
          <Typography variant="body2">
            全 {total.toLocaleString()} 件中{" "}
            <strong>{matches.toLocaleString()} 件</strong> が該当 — 変更は即時に反映されます
          </Typography>
        </Card>
        <Stack spacing={2.5}>
          {Object.entries(stats.categoryChoices).length > 0 && (
            <Box>
              {sectionTitle("属性で絞る", "学年・性別・部活動など。選ばなければ全件。")}
              <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                {Object.entries(stats.categoryChoices).map(([column, values]) => {
                  const selected = draft.category[column] ?? [];
                  return (
                    <Box key={column}>
                      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.75 }}>
                        {column}
                        {selected.length > 0 && ` (選択中 ${selected.length}/${values.length})`}
                      </Typography>
                      <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", gap: 0.75 }}>
                        {values.map((value) => (
                          <Chip
                            key={value}
                            label={value}
                            color={selected.includes(value) ? "primary" : "default"}
                            variant={selected.includes(value) ? "filled" : "outlined"}
                            onClick={() => toggleCategory(column, value)}
                          />
                        ))}
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            </Box>
          )}

          {stats.dateColumn && (
            <Box>
              {sectionTitle("期間を絞る", "回答日が対象。")}
              <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: "wrap", gap: 1 }}>
                {[7, 30].map((days) => (
                  <Chip
                    key={days}
                    label={`過去${days}日`}
                    variant={draft.periodDays === days ? "filled" : "outlined"}
                    color={draft.periodDays === days ? "primary" : "default"}
                    onClick={() =>
                      onChange({
                        ...draft,
                        periodDays: draft.periodDays === days ? null : days,
                        customFrom: "",
                        customTo: "",
                      })
                    }
                  />
                ))}
                <Chip
                  label="全期間"
                  variant={draft.periodDays === null && !draft.customFrom && !draft.customTo ? "filled" : "outlined"}
                  color={draft.periodDays === null && !draft.customFrom && !draft.customTo ? "primary" : "default"}
                  onClick={() => onChange({ ...draft, periodDays: null, customFrom: "", customTo: "" })}
                />
              </Stack>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mt: 1.5 }}>
                <TextField
                  label="開始日"
                  type="date"
                  size="small"
                  fullWidth
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={draft.customFrom}
                  onChange={(event) =>
                    onChange({ ...draft, customFrom: event.target.value, periodDays: null })
                  }
                />
                <TextField
                  label="終了日"
                  type="date"
                  size="small"
                  fullWidth
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={draft.customTo}
                  onChange={(event) =>
                    onChange({ ...draft, customTo: event.target.value, periodDays: null })
                  }
                />
              </Stack>
            </Box>
          )}

          {Object.entries(stats.numberExtents).length > 0 && (
            <Box>
              {sectionTitle("数値の範囲", "スライダーを動かすとその範囲だけに絞ります。")}
              <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                {Object.entries(stats.numberExtents).map(([column, extent]) => {
                  const value = draft.range[column] ?? [extent.min, extent.max];
                  return (
                    <Box key={column}>
                      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.75 }}>
                        {column} ({formatNumber(value[0])}〜{formatNumber(value[1])})
                      </Typography>
                      <Slider
                        min={extent.min}
                        max={extent.max}
                        value={value}
                        valueLabelDisplay="auto"
                        onChange={(_, next) =>
                          onChange({ ...draft, range: { ...draft.range, [column]: next as [number, number] } })
                        }
                        marks={
                          extent.max - extent.min > 4
                            ? undefined
                            : Array.from({ length: extent.max - extent.min + 1 }, (_, i) => ({
                                value: extent.min + i,
                                label: String(extent.min + i),
                              }))
                        }
                      />
                    </Box>
                  );
                })}
              </Stack>
            </Box>
          )}

          {stats.secondsColumn && (
            <Box>
              {sectionTitle("回答の品質", "極端に短い回答時間の行を分析から外します。")}
              <Stack direction="row" sx={{ alignItems: "center", mt: 1 }}>
                <Typography variant="body2" sx={{ flexGrow: 1 }}>
                  回答時間10秒未満を除外 ({stats.secondsColumn})
                </Typography>
                <Switch
                  checked={draft.excludeShort}
                  onChange={(event) => onChange({ ...draft, excludeShort: event.target.checked })}
                />
              </Stack>
            </Box>
          )}

          <Stack direction="row" spacing={1} sx={{ pt: 0.5 }}>
            <Button
              color="inherit"
              onClick={() =>
                onChange({ ...EMPTY_DRAFT, category: {}, range: {} })
              }
            >
              すべてリセット
            </Button>
            <Button variant="contained" fullWidth onClick={onClose}>
              完了
            </Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
