import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { buildAiBundle, type AiFileResult, type AiSearchResponse } from "../shared/ai";
import { api } from "./api";
import { LabelChips } from "./Labels";
import { Empty, PageHeader } from "./PageHeader";
import { usePermissions } from "./permissions";
import { glassSurface } from "./theme";

const SOURCE_LABELS: Record<AiFileResult["source"], string> = {
  manual: "手動ラベル",
  ai: "AI判定",
  keyword: "キーワード",
};

type Suggestion = {
  fileId: string;
  filename: string;
  labels: string[];
  confirmed?: string[];
};

export function GoWithMePage({
  groupId,
  aiFeaturesEnabled,
  version,
  onChanged,
}: {
  groupId: string;
  aiFeaturesEnabled: boolean;
  version: number;
  onChanged: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [availableLabels, setAvailableLabels] = useState<Array<{ name: string; count: number }>>([]);
  const [results, setResults] = useState<AiFileResult[]>([]);
  const [selectedChunkIds, setSelectedChunkIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [indexStatus, setIndexStatus] = useState({ indexed: 0, pending: 0 });
  const [cached, setCached] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [labeling, setLabeling] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);

  const { can } = usePermissions();
  const canSearch = can("goWithMe.search");
  const canReindex = can("goWithMe.reindex");
  const canLabel = can("goWithMe.label");

  const load = useCallback(async () => {
    try {
      const [labelData, statusData] = await Promise.all([
        api<{ labels: Array<{ name: string; count: number }>; defaults: string[] }>(
          `/go-with-me/labels?groupId=${encodeURIComponent(groupId)}`,
        ),
        api<{ indexed: number; pending: number }>(
          `/go-with-me/status?groupId=${encodeURIComponent(groupId)}`,
        ),
      ]);
      const merged = [...labelData.labels];
      for (const name of labelData.defaults) {
        if (!merged.some((label) => label.name === name)) merged.push({ name, count: 0 });
      }
      setAvailableLabels(merged);
      const names = new Set(merged.map((label) => label.name));
      setSelectedLabels((current) => current.filter((label) => names.has(label)));
      setIndexStatus(statusData);
      setError(null);
    } catch {
      setError("ラベルとインデックス状況を取得できませんでした");
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  function toggleLabel(name: string) {
    setSelectedLabels((current) => {
      if (current.includes(name)) return current.filter((label) => label !== name);
      return current.length >= 10 ? current : [...current, name];
    });
  }

  async function search() {
    if (!canSearch) return;
    setError(null);
    setNotice(null);
    if (!query.trim() && selectedLabels.length === 0) {
      setError("キーワードかラベルを指定してください");
      return;
    }
    setLoading(true);
    setCached(false);
    try {
      const data = await api<AiSearchResponse>("/go-with-me/search", {
        method: "POST",
        body: JSON.stringify({ query, groupId, labels: selectedLabels, limit: 20 }),
      });
      setResults(data.files);
      setIndexStatus(data.indexStatus);
      setCached(data.cached);
      setSelectedChunkIds(new Set());
    } catch {
      setCached(false);
      setError("検索できませんでした");
    } finally {
      setLoading(false);
    }
  }

  function toggleChunk(id: string) {
    setSelectedChunkIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectFileChunks(file: AiFileResult) {
    setSelectedChunkIds((current) => {
      const next = new Set(current);
      for (const chunk of file.chunks) next.add(chunk.id);
      return next;
    });
  }

  const selectedChars = results.reduce(
    (total, file) =>
      total +
      file.chunks.reduce(
        (sum, chunk) => (selectedChunkIds.has(chunk.id) ? sum + chunk.charCount : sum),
        0,
      ),
    0,
  );

  async function copyBundle() {
    setError(null);
    setNotice(null);
    try {
      const bundle = buildAiBundle(
        query.trim() || selectedLabels.join(" / "),
        results,
        [...selectedChunkIds],
        new Date().toISOString(),
      );
      await navigator.clipboard.writeText(bundle);
      setNotice("Markdownをコピーしました");
    } catch {
      setError("クリップボードにコピーできませんでした");
    }
  }

  async function reindex() {
    setReindexing(true);
    setError(null);
    setNotice(null);
    let capped = false;
    let processed = 0;
    try {
      for (let index = 0; index < 33; index += 1) {
        const data = await api<{ processed: number; remaining: number }>("/go-with-me/reindex", {
          method: "POST",
          body: JSON.stringify({ groupId }),
        });
        processed += data.processed;
        setIndexStatus((current) => ({
          indexed: current.indexed + data.processed,
          pending: data.remaining,
        }));
        if (data.remaining === 0 || data.processed === 0) break;
        if (index === 32) capped = true;
      }
      if (processed > 0) {
        setNotice(
          capped
            ? "インデックス再構築は上限に達しました。もう一度実行してください。"
            : "インデックスを再構築しました",
        );
      }
    } catch {
      setError("インデックスを再構築できませんでした");
    } finally {
      setReindexing(false);
    }
  }

  async function labelBatch() {
    setLabeling(true);
    setError(null);
    setNotice(null);
    let capped = false;
    let added = 0;
    try {
      for (let index = 0; index < 20; index += 1) {
        const data = await api<{
          processed: number;
          remaining: number;
          suggestions: Suggestion[];
        }>("/go-with-me/label", {
          method: "POST",
          body: JSON.stringify({ groupId, labels: selectedLabels }),
        });
        added += data.suggestions.length;
        setSuggestions((current) => {
          const merged = [...current];
          for (const suggestion of data.suggestions) {
            if (!merged.some((item) => item.fileId === suggestion.fileId)) merged.push(suggestion);
          }
          return merged;
        });
        if (data.remaining === 0 || data.processed === 0) break;
        if (index === 19) capped = true;
      }
      if (added > 0) {
        setNotice(
          capped
            ? "ラベル提案は上限に達しました。もう一度実行してください。"
            : "ラベル候補を作成しました",
        );
      }
    } catch {
      setError("ラベル候補を作成できませんでした");
    } finally {
      setLabeling(false);
    }
  }

  async function confirmSuggestion(fileId: string, labels: string[]) {
    setConfirming(fileId);
    setError(null);
    setNotice(null);
    try {
      await api(`/files/${fileId}`, {
        method: "PATCH",
        body: JSON.stringify({ labels }),
      });
      setSuggestions((current) => current.filter((item) => item.fileId !== fileId));
      setNotice("ラベルを確定しました");
      onChanged();
    } catch {
      setError("ラベルを確定できませんでした");
    } finally {
      setConfirming(null);
    }
  }

  async function confirmOne(suggestion: Suggestion, label: string) {
    const next = [...new Set([...(suggestion.confirmed ?? []), label])];
    setConfirming(suggestion.fileId);
    setError(null);
    setNotice(null);
    try {
      await api(`/files/${suggestion.fileId}`, {
        method: "PATCH",
        body: JSON.stringify({ labels: next }),
      });
      setSuggestions((current) =>
        current.flatMap((item) => {
          if (item.fileId !== suggestion.fileId) return [item];
          const labels = item.labels.filter((candidate) => candidate !== label);
          return labels.length === 0 ? [] : [{ ...item, labels, confirmed: next }];
        }),
      );
      setNotice("ラベルを確定しました");
      onChanged();
    } catch {
      setError("ラベルを確定できませんでした");
    } finally {
      setConfirming(null);
    }
  }

  return (
    <Box>
      <PageHeader title="探す" description="関連ファイルを集めて AI に渡す (go-with-me)" />

      {notice && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {!aiFeaturesEnabled && (
        <Alert severity="info" sx={{ mb: 2 }}>
          AI検索はオフです (マイ設定でオンにできます)。キーワード検索で表示しています。
        </Alert>
      )}

      <Stack spacing={2}>
        <Card sx={{ p: 2 }}>
          <TextField
            multiline
            minRows={2}
            fullWidth
            label="トピック"
            placeholder="例: 次回イベントの予算について"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mt: 1.5 }}>
            {availableLabels.map((label) => {
              const selected = selectedLabels.includes(label.name);
              return (
                <Chip
                  key={label.name}
                  size="small"
                  label={`${label.name} (${label.count})`}
                  variant={selected ? "filled" : "outlined"}
                  color={selected ? "primary" : "default"}
                  aria-pressed={selected}
                  onClick={() => toggleLabel(label.name)}
                />
              );
            })}
            {availableLabels.length === 0 && (
              <Typography variant="caption" color="text.secondary">
                ラベルはまだありません
              </Typography>
            )}
          </Stack>
          <Button
            variant="contained"
            startIcon={<SearchIcon />}
            onClick={() => void search()}
            disabled={loading || !canSearch}
            sx={{ mt: 2 }}
          >
            {loading ? "検索中..." : "検索"}
          </Button>
        </Card>

        <Box>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}
          >
            <Typography sx={{ fontSize: 16, fontWeight: 600 }}>検索結果</Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              {cached && <Chip size="small" label="キャッシュ" />}
              <Typography variant="caption" color="text.secondary">
                選択中: {selectedChars}文字
              </Typography>
              <Button
                variant="outlined"
                startIcon={<ContentCopyIcon />}
                disabled={selectedChunkIds.size === 0}
                onClick={() => void copyBundle()}
              >
                Markdownをコピー
              </Button>
            </Stack>
          </Stack>

          <Stack spacing={1} sx={{ mt: 1 }}>
            {results.map((file) => (
              <Card key={file.id} sx={{ p: 1.5 }}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}
                >
                  <Typography sx={{ fontSize: 14, fontWeight: 600, flexGrow: 1, minWidth: 0 }}>
                    {file.filename}
                  </Typography>
                  <Chip
                    size="small"
                    label={SOURCE_LABELS[file.source]}
                    sx={{ height: 20, fontSize: 11 }}
                  />
                  <Typography variant="caption" color="text.secondary">
                    スコア {file.score.toFixed(2)}
                  </Typography>
                  <Button size="small" onClick={() => selectFileChunks(file)}>
                    すべて選択
                  </Button>
                </Stack>
                {file.labels.length > 0 && (
                  <Box sx={{ mt: 0.75 }}>
                    <LabelChips labels={file.labels} />
                  </Box>
                )}
                {file.truncated && (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", mt: 0.75 }}
                  >
                    候補が多いため一部の抜粋のみ表示しています
                  </Typography>
                )}
                <Stack spacing={0.5} sx={{ mt: 1 }}>
                  {file.chunks.map((chunk) => (
                    <Box
                      key={chunk.id}
                      sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
                    >
                      <Checkbox
                        size="small"
                        checked={selectedChunkIds.has(chunk.id)}
                        onChange={() => toggleChunk(chunk.id)}
                        slotProps={{
                          input: {
                            "aria-label": `${file.filename} の抜粋 ${chunk.index + 1}`,
                          },
                        }}
                      />
                      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                        <Typography variant="caption" color="text.secondary">
                          {chunk.kind === "metadata" ? "メタデータ" : `抜粋 ${chunk.index + 1}`} /{" "}
                          {chunk.charCount}文字
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            whiteSpace: "pre-wrap",
                            maxHeight: 160,
                            overflow: "auto",
                            wordBreak: "break-word",
                          }}
                        >
                          {chunk.text}
                        </Typography>
                      </Box>
                    </Box>
                  ))}
                </Stack>
              </Card>
            ))}
            {results.length === 0 && (
              <Empty>
                {indexStatus.indexed === 0
                  ? "まだ索引がありません。ファイルをアップロードするか、再構築してください。"
                  : "該当するファイルはありません。キーワードかラベルで検索してください。"}
              </Empty>
            )}
          </Stack>
        </Box>


        <Card sx={{ p: 2 }}>
          <Stack
            direction="row"
            spacing={2}
            sx={{ alignItems: "center", justifyContent: "space-between" }}
          >
            <Box>
              <Typography sx={{ fontSize: 16, fontWeight: 600 }}>インデックス</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                インデックス済み {indexStatus.indexed}件 / 未処理 {indexStatus.pending}件
              </Typography>
            </Box>
            {canReindex && (
              <Button
                startIcon={<RefreshIcon />}
                onClick={() => void reindex()}
                disabled={reindexing}
              >
                {reindexing ? "再構築中..." : "インデックス再構築"}
              </Button>
            )}
          </Stack>
        </Card>

        {canLabel && (
          <Card sx={{ p: 2 }}>
            <Stack
              direction="row"
              spacing={2}
              sx={{ alignItems: "center", justifyContent: "space-between" }}
            >
              <Box>
                <Typography sx={{ fontSize: 16, fontWeight: 600 }}>ラベル一括提案</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  ラベルのないファイルに候補を作成します
                </Typography>
              </Box>
              <Button
                startIcon={<AutoAwesomeOutlinedIcon />}
                onClick={() => void labelBatch()}
                disabled={labeling}
              >
                {labeling ? "提案中..." : "ラベル候補を作成"}
              </Button>
            </Stack>
            {suggestions.length > 0 && (
              <Stack spacing={1} sx={{ mt: 2 }}>
                {suggestions.map((suggestion) => (
                  <Box
                    key={suggestion.fileId}
                    sx={{
                      p: 1.5,
                      ...glassSurface,
                      borderRadius: "var(--oc-radius-surface)",
                      pointerEvents: confirming === suggestion.fileId ? "none" : "auto",
                      opacity: confirming === suggestion.fileId ? 0.6 : 1,
                    }}
                  >
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center", justifyContent: "space-between" }}
                    >
                      <Typography
                        sx={{
                          fontSize: 14,
                          fontWeight: 600,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {suggestion.filename}
                      </Typography>
                      <Button
                        size="small"
                        onClick={() =>
                          void confirmSuggestion(suggestion.fileId, [
                            ...(suggestion.confirmed ?? []),
                            ...suggestion.labels,
                          ])
                        }
                      >
                        すべて確定
                      </Button>
                    </Stack>
                    <Box sx={{ mt: 0.75 }}>
                      <LabelChips
                        labels={[]}
                        suggested={suggestion.labels}
                        onAccept={(label) => void confirmOne(suggestion, label)}
                      />
                    </Box>
                  </Box>
                ))}
              </Stack>
            )}
          </Card>
        )}

      </Stack>
    </Box>
  );
}
