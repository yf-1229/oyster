import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import ChatBubbleOutlineOutlinedIcon from "@mui/icons-material/ChatBubbleOutlineOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { PRODUCT_NAME } from "../shared/brand";
import { api } from "./api";
import { describeError } from "./errors";
import { PageHeader } from "./PageHeader";
import { CalendarFeedCard } from "./integrations/CalendarFeedCard";
import { PluginCard, type PluginStatus } from "./integrations/PluginCard";
import { TallyPlugin } from "./integrations/TallyPlugin";

type ApiToken = {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
};

/** トークン型連携 1 件の定義。name は API トークン名としても使う。 */
type Service = {
  key: "ChatGPT" | "Claude";
  icon: typeof ChatBubbleOutlineOutlinedIcon;
  summary: string;
  dashboardUrl: string;
  steps: string[];
  /** 手順のあとに表示する補足 (代替手段など)。origin はアプリの URL。 */
  note?: (origin: string) => string;
  values: (secret: string, origin: string) => Array<{ label: string; value: string }>;
  clipboardText: (secret: string, origin: string) => string;
};

const SERVICES: Service[] = [
  {
    key: "ChatGPT",
    icon: ChatBubbleOutlineOutlinedIcon,
    summary:
      "ChatGPT のチャットから、タスク・イベント・出欠を作成・更新できます。Claude と同じ MCP 接続方式です (ブラウザ版の有料プランで利用可)。",
    dashboardUrl: "https://chatgpt.com/settings/plugins-settings",
    steps: [
      "ChatGPT (ブラウザ版) の設定を開き、「プラグイン」または「アプリとコネクタ」→ 詳細設定 (Advanced settings) で「Developer mode」をオンにする",
      "「作成 (Create)」を選んで、新しいカスタムコネクタを追加する",
      "MCP サーバー URL に下の MCP URL を貼り付け、認証方法は「APIキー (API Key)」を選び、下の認証ヘッダーをそのまま設定する",
      `保存する。チャットのツール (プラグイン) メニューで ${PRODUCT_NAME} を有効にして、「${PRODUCT_NAME} のタスク一覧を見せて」などと話しかけると操作できる`,
    ],
    note: (origin) =>
      `代替手段 (GPT を自作する場合): GPT エディタの「アクション」で ${origin}/api/ext/openapi.json を Import し、認証方法「API Key」に下の認証ヘッダーと同じ形式で設定しても接続できます。`,
    values: (secret, origin) => [
      { label: "MCP URL", value: `${origin}/api/ext/mcp` },
      { label: "認証ヘッダー", value: `Authorization: Bearer ${secret}` },
    ],
    clipboardText: (secret, origin) =>
      `MCP URL: ${origin}/api/ext/mcp\n認証ヘッダー: Authorization: Bearer ${secret}`,
  },
  {
    key: "Claude",
    icon: AutoAwesomeOutlinedIcon,
    summary: "Claude のチャットから、タスク・イベント・出欠を作成・更新できます。",
    dashboardUrl: "https://claude.ai/settings/connectors",
    steps: [
      "開いた Claude の設定で「コネクタ」→「カスタムコネクタを追加」を開く",
      "MCP サーバー URL に下の MCP URL を貼り付け、認証方法は「APIキー (API Key)」を選び、下の認証ヘッダーをそのまま設定する",
      `追加する。チャットで「${PRODUCT_NAME} のタスク一覧を見せて」などと話しかけると操作できる`,
    ],
    values: (secret, origin) => [
      { label: "MCP URL", value: `${origin}/api/ext/mcp` },
      { label: "認証ヘッダー", value: `Authorization: Bearer ${secret}` },
    ],
    clipboardText: (secret, origin) =>
      `MCP URL: ${origin}/api/ext/mcp\n認証ヘッダー: Authorization: Bearer ${secret}`,
  },
];

function formatDateTime(value: string | null) {
  if (!value) return null;
  return new Date(value).toLocaleString("ja-JP");
}

/** 有効なプラグインの一覧 (ヘッダー説明用)。無効化された連携は UI に出さない。 */
function pluginNames(features: { llmExt: boolean; tally: boolean }) {
  const names: string[] = [];
  if (features.llmExt) names.push("ChatGPT", "Claude");
  if (features.tally) names.push("Tally");
  return names;
}

async function copyToClipboard(value: string) {
  await navigator.clipboard.writeText(value).catch(() => undefined);
}

/** 連携タブ。ChatGPT / Claude / Tally をプラグインとして提示する。 */
export function IntegrationsPage({ version = 0 }: { version?: number }) {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ service: Service; secret: string } | null>(null);
  // ChatGPT / Claude は LLM_EXT_ENABLED、Tally は TALLY_ENABLED で有効になる。
  // 無効 (未設定) のときはカードを出さず、該当 API もサーバー側で封鎖される。
  const [features, setFeatures] = useState<{ llmExt: boolean; tally: boolean }>({
    llmExt: false,
    tally: false,
  });

  const load = useCallback(async () => {
    try {
      const health = await api<{ ok: true; features: { llmExt: boolean; tally: boolean } }>(
        "/health",
      );
      setFeatures(health.features);
      if (health.features.llmExt) {
        const data = await api<{ tokens: ApiToken[] }>("/me/api-tokens");
        setTokens(data.tokens);
      }
      setError(null);
    } catch {
      setError("連携情報を取得できませんでした");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  /** ワンクリック接続: 専用トークンを発行し、必要な情報をコピーして設定画面を開く。 */
  async function connect(service: Service) {
    setBusy(service.key);
    setError(null);
    try {
      // 同名トークンは失効して作り直す (シークレットは再表示できないため)。
      for (const token of tokens.filter((entry) => entry.name === service.key)) {
        await api(`/me/api-tokens/${token.id}`, { method: "DELETE" });
      }
      const data = await api<{ token: ApiToken; secret: string }>("/me/api-tokens", {
        method: "POST",
        body: JSON.stringify({ name: service.key }),
      });
      setTokens((current) => [
        data.token,
        ...current.filter((entry) => entry.name !== service.key),
      ]);
      const origin = window.location.origin;
      await copyToClipboard(service.clipboardText(data.secret, origin));
      window.open(service.dashboardUrl, "_blank", "noopener");
      setIssued({ service, secret: data.secret });
    } catch (err) {
      setError(describeError(err, "連携の準備に失敗しました"));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(service: Service) {
    const targets = tokens.filter((entry) => entry.name === service.key);
    if (targets.length === 0) return;
    setBusy(service.key);
    setError(null);
    try {
      for (const token of targets) {
        await api(`/me/api-tokens/${token.id}`, { method: "DELETE" });
      }
      setTokens((current) => current.filter((entry) => entry.name !== service.key));
    } catch (err) {
      setError(describeError(err, "連携を解除できませんでした"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Box>
      <PageHeader
        title="連携"
        description={`${pluginNames(features).join("・")} をプラグインとして追加できます。連携は自分のアカウントの権限で動き、操作は履歴に記録されます。`}
      />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Box
        sx={{
          maxWidth: 960,
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" },
          gap: 2,
        }}
      >
        {features.llmExt &&
          SERVICES.map((service) => {
          const Icon = service.icon;
          const myTokens = tokens.filter((entry) => entry.name === service.key);
          const latest = myTokens[0];
          const lastUsed = myTokens.some((entry) => entry.lastUsedAt);
          const status: PluginStatus = !latest ? "unlinked" : lastUsed ? "connected" : "pending";
          return (
            <PluginCard
              key={service.key}
              icon={<Icon />}
              name={service.key}
              status={status}
              summary={service.summary}
              caption={
                latest ? (
                  <>
                    発行: {new Date(latest.createdAt).toLocaleString("ja-JP")}
                    {lastUsed &&
                      ` / 最終利用: ${formatDateTime(
                        myTokens.find((entry) => entry.lastUsedAt)?.lastUsedAt ?? null,
                      )}`}
                  </>
                ) : undefined
              }
              actions={
                <>
                  <Button
                    variant="contained"
                    startIcon={<OpenInNewIcon />}
                    disabled={busy !== null}
                    onClick={() => void connect(service)}
                  >
                    {latest ? "再連携する" : "連携する"}
                  </Button>
                  {latest && (
                    <Button color="error" disabled={busy !== null} onClick={() => void revoke(service)}>
                      解除
                    </Button>
                  )}
                </>
              }
            />
          );
        })}

        {features.tally && <TallyPlugin version={version} />}
      </Box>

      <Box sx={{ maxWidth: 960, mt: 4 }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 1.5 }}>
          カレンダー購読（iCal）
        </Typography>
        <CalendarFeedCard version={version} onError={setError} />
      </Box>

      {(features.llmExt || features.tally) && (
        <Stack spacing={2} sx={{ maxWidth: 960, mt: 2 }}>
          <Alert severity="info" icon={false}>
            ChatGPT と Claude はボタンを押すと、連携に必要な URL とトークンが自動で発行・コピーされ、
            各サービスの設定画面が開きます。開いた画面に貼り付けるだけで連携は完了します。
            Tally は API キーとフォーム ID を設定するだけで使えます。
          </Alert>
        </Stack>
      )}

      <SetupDialog
        issued={issued}
        onClose={() => {
          setIssued(null);
          void load();
        }}
      />
    </Box>
  );
}

function SetupDialog({
  issued,
  onClose,
}: {
  issued: { service: Service; secret: string } | null;
  onClose: () => void;
}) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  useEffect(() => {
    setCopiedIndex(null);
  }, [issued]);

  if (!issued) return null;
  const origin = window.location.origin;
  const values = issued.service.values(issued.secret, origin);

  async function copy(value: string, index: number) {
    await copyToClipboard(value);
    setCopiedIndex(index);
  }

  return (
    <Dialog open={!!issued} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{issued.service.key} との連携手順</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Alert severity="info">
            必要な URL とトークンはクリップボードにコピー済みです。設定画面が開いていない場合は、
            手動で {issued.service.dashboardUrl} を開いてください。
          </Alert>
          <Stack component="ol" spacing={1} sx={{ m: 0, pl: 2.5 }}>
            {issued.service.steps.map((step) => (
              <Typography key={step} variant="body2" component="li">
                {step}
              </Typography>
            ))}
          </Stack>
          {issued.service.note && (
            <Alert severity="info" variant="outlined">
              {issued.service.note(origin)}
            </Alert>
          )}
          {values.map((entry, index) => (
            <Box key={entry.label}>
              <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  {entry.label}
                </Typography>
                <Box sx={{ flexGrow: 1 }} />
                <IconButton size="small" onClick={() => void copy(entry.value, index)} aria-label={`${entry.label}をコピー`}>
                  <ContentCopyIcon fontSize="small" />
                </IconButton>
              </Stack>
              <Typography
                component="code"
                variant="body2"
                sx={{
                  display: "block",
                  wordBreak: "break-all",
                  p: 1,
                  borderRadius: "var(--oc-radius-small)",
                  bgcolor: "action.hover",
                }}
              >
                {entry.value}
              </Typography>
              {copiedIndex === index && (
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                  コピーしました
                </Typography>
              )}
            </Box>
          ))}
          <Alert severity="warning">
            トークンはこの画面を閉じると再表示できません。貼り付けに失敗したときは「再連携する」で発行し直してください。
            連携を解除するとトークンはすぐ使えなくなります。
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>
          完了
        </Button>
      </DialogActions>
    </Dialog>
  );
}
