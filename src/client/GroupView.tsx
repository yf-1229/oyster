import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import CategoryOutlinedIcon from "@mui/icons-material/CategoryOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import SwapHorizOutlinedIcon from "@mui/icons-material/SwapHorizOutlined";
import VisibilityOffOutlinedIcon from "@mui/icons-material/VisibilityOffOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { LEVELS, LEVEL_LABELS, type PermissionLevel } from "../shared/permissions";
import type { Group, GroupMember } from "../shared/domain";
import type { AppRole } from "../shared/tasks";
import { api, cacheGet } from "./api";
import { Board } from "./Board";
import { CalendarPage } from "./CalendarPage";
import { DecisionsPage } from "./DecisionsPage";
import { describeError } from "./errors";
import { EventsPage } from "./EventsPage";
import { FileDetailPage } from "./FileDetailPage";
import { FilesPage } from "./FilesPage";
import { GoWithMePage } from "./GoWithMePage";
import { HistoryPage } from "./HistoryPage";
import { Loading } from "./Loading";
import { LogsPage } from "./LogsPage";
import { PageHeader, SectionScope } from "./PageHeader";
import { navigate } from "./router";
import { usePermissions } from "./permissions";
import { Segmented } from "./Segmented";
import { SettingsPage } from "./SettingsPage";
import { SurveyPage } from "./SurveyPage";
import { borderTokens, glassSurface } from "./theme";
import { LimitChip } from "./borders";
import { VerticalNav } from "./VerticalNav";
import { useConfirm } from "./confirm";

type TabKey = "board" | "schedule" | "decisions" | "minutes" | "library" | "settings";

/**
 * 一次ナビは 5 つ + 設定。以前は 8 つあり、スマホでは半分が画面外に隠れていた。
 * 近い目的は 1 つの面にまとめ、面の中でセグメントで切り替える。
 */
const TAB_LABELS: Record<TabKey, string> = {
  board: "ボード",
  schedule: "予定",
  decisions: "決定事項",
  minutes: "議事録",
  library: "資料",
  settings: "設定",
};

const TAB_ICONS: Record<TabKey, typeof DashboardOutlinedIcon> = {
  board: DashboardOutlinedIcon,
  schedule: CalendarMonthOutlinedIcon,
  decisions: PushPinOutlinedIcon,
  minutes: ForumOutlinedIcon,
  library: CategoryOutlinedIcon,
  settings: SettingsOutlinedIcon,
};

type ScheduleView = "calendar" | "events";
type LibraryView = "files" | "surveys" | "find";
/** 「設定」タブ内のサブビュー。メンバーと履歴はグループの manage だけ。 */
type SettingsView = "export" | "members" | "history";

/**
 * 旧タブ名の受け皿。通知・⌘K・ホームの深いリンク (?tab=calendar など) は
 * そのまま届くので、URL の意味を変えずに新しい面へ寄せる。
 */
const LEGACY_TABS: Record<string, { tab: TabKey; view?: string }> = {
  board: { tab: "board" },
  calendar: { tab: "schedule", view: "calendar" },
  events: { tab: "schedule", view: "events" },
  decisions: { tab: "decisions" },
  logs: { tab: "minutes" },
  elements: { tab: "library", view: "files" },
  "go-with-me": { tab: "library", view: "find" },
  settings: { tab: "settings", view: "export" },
};

export function GroupView({
  groupId,
  role,
  userId,
  aiFeaturesEnabled,
  version,
  onChanged,
}: {
  groupId: string;
  role: AppRole;
  userId: string;
  aiFeaturesEnabled: boolean;
  version: number;
  onChanged: () => void;
}) {
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [tab, setTab] = useState<TabKey>(() => tabFromUrl());
  const [scheduleView, setScheduleView] = useState<ScheduleView>(() => viewFromUrl("schedule", ["calendar", "events"], "calendar") as ScheduleView);
  const [libraryView, setLibraryView] = useState<LibraryView>(() => viewFromUrl("library", ["files", "surveys", "find"], "files") as LibraryView);
  const [settingsView, setSettingsView] = useState<SettingsView>(() => viewFromUrl("settings", ["export", "members", "history"], "export") as SettingsView);
  const [historyFocus, setHistoryFocus] = useState<{ entityType: string; entityId: string } | null>(() => focusFromUrl());
  const [surveyFocus, setSurveyFocus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [fileDirty, setFileDirty] = useState(false);
  const [unsaved, setUnsaved] = useState<{ resolve: (accepted: boolean) => void } | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  // 招待コードは画面共有・スクリーンショットに写り込まないよう既定でマスクする。
  const [codeVisible, setCodeVisible] = useState(false);
  const [switchAnchor, setSwitchAnchor] = useState<HTMLElement | null>(null);
  const saveNow = useRef<(() => Promise<void>) | null>(null);

  const { can, canManageGroup, level, loading: permissionsLoading } = usePermissions();
  const confirmDialog = useConfirm();
  // 権限の取得中に 設定 が現れるとナビが 1 項目伸びる。解決までは場所だけ確保する。
  const showSettings = canManageGroup || can("export.run") || permissionsLoading;
  const pendingCount = members.filter((member) => member.status === "pending").length;

  const load = useCallback(async () => {
    const cached = cacheGet<{ group: Group; members?: GroupMember[] }>(`/groups/${groupId}`);
    if (cached) {
      setGroup(cached.group);
      if (cached.members) setMembers(cached.members);
      setError(null);
    }
    try {
      const data = await api<{ group: Group; members?: GroupMember[] }>(`/groups/${groupId}`);
      setGroup(data.group);
      if (data.members) setMembers(data.members);
      setError(null);
    } catch (err) {
      setError(describeError(err, "このグループを開けませんでした。権限が変わった可能性があります。"));
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 切替メニュー用。自分に見えるグループは /groups が返す。
  useEffect(() => {
    api<{ groups: Group[] }>("/groups")
      .then((data) => setGroups(data.groups))
      .catch(() => undefined);
  }, [groupId]);

  const tabs: TabKey[] = [
    "board",
    "schedule",
    "decisions",
    "minutes",
    "library",
    ...(showSettings ? (["settings"] as TabKey[]) : []),
  ];

  const settingsItems: Array<{ value: SettingsView; label: string }> = [
    { value: "export", label: "エクスポート" },
  ];
  if (canManageGroup) {
    settingsItems.push({ value: "members", label: "メンバー" });
    settingsItems.push({ value: "history", label: "履歴" });
  }

  const tabsKey = tabs.join(",");

  // 検索結果・通知・ボードのカードからの ?tab= / ?file= / ?survey= を反映する。
  // 既にグループ画面に居る場合も popstate で追従する。
  useEffect(() => {
    const apply = () => {
      const params = new URLSearchParams(window.location.search);
      const requested = params.get("tab");
      const target = requested ? LEGACY_TABS[requested] : undefined;
      if (target && tabs.includes(target.tab)) {
        setTab(target.tab);
        applyView(target.tab, params.get("view") ?? target.view ?? null);
      } else if (requested && tabs.includes(requested as TabKey)) {
        setTab(requested as TabKey);
        applyView(requested as TabKey, params.get("view"));
      }
      if (params.get("task")) setTab("board");
      const file = params.get("file");
      if (file) {
        setFileId(file);
        setLibraryView("files");
        setTab("library");
      }
      const surveyId = params.get("survey");
      if (surveyId && tabs.includes("library")) {
        setSurveyFocus(surveyId);
        setFileId(null);
        setLibraryView("surveys");
        setTab("library");
      }
      setHistoryFocus(focusFromUrl());
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
    // tabs は毎レンダー新しい配列なので、中身の文字列で比較する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabsKey]);

  // 権限が無いタブ (設定など) を URL で指定された場合はボードに戻す。
  useEffect(() => {
    if (!tabs.includes(tab)) setTab("board");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabsKey, tab]);

  // 保存していない変更があるまま閉じたり再読込したら、ブラウザに確認させる。
  useEffect(() => {
    if (!fileDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [fileDirty]);

  if (!group) {
    if (error) {
      return (
        <Box>
          <Button
            startIcon={<ArrowBackOutlinedIcon sx={{ fontSize: 16 }} />}
            onClick={() => navigate("/home")}
            sx={{ px: 0, border: 0, bgcolor: "transparent", color: "text.secondary", mb: 1, fontSize: 12.5, "&:hover": { bgcolor: "transparent", color: "text.primary" } }}
          >
            ホームに戻る
          </Button>
          <Alert
            severity="error"
            action={
              <Button
                size="small"
                onClick={() => {
                  setError(null);
                  void load();
                }}
              >
                再読み込み
              </Button>
            }
          >
            {error}
          </Alert>
        </Box>
      );
    }
    return <Loading label="グループを読み込み中..." />;
  }

  /** サブビューを URL と state の両方に反映する (リロードしても同じ面に戻る)。 */
  function applyView(target: TabKey, view: string | null) {
    if (!view) return;
    if (target === "schedule" && (view === "calendar" || view === "events")) setScheduleView(view);
    if (target === "library" && (view === "files" || view === "surveys" || view === "find")) setLibraryView(view);
    if (target === "settings") {
      if (view === "export") setSettingsView("export");
      if (view === "members" && canManageGroup) setSettingsView("members");
      if (view === "history" && canManageGroup) setSettingsView("history");
    }
  }

  /** ボードの絞り込みは、他のタブへ移っても URL に残す (戻ったとき同じ面に戻る)。 */
  const FILTER_KEYS = ["q", "assignee", "priority", "label", "overdue"];

  function urlFor(next: TabKey, view?: string) {
    const params = new URLSearchParams();
    if (next !== "board") params.set("tab", next);
    if (view && next !== "board") params.set("view", view);
    const current = new URLSearchParams(window.location.search);
    for (const key of FILTER_KEYS) {
      const value = current.get(key);
      if (value) params.set(key, value);
    }
    const search = params.toString();
    return `/groups/${encodeURIComponent(groupId)}${search ? `?${search}` : ""}`;
  }

  const askUnsaved = () => new Promise<boolean>((resolve) => setUnsaved({ resolve }));

  /** 画面から出る前の共通ガード。未保存なら「保存して移動 / キャンセル」を選ばせる。 */
  async function guardLeave(go: () => void) {
    if (!fileDirty) {
      go();
      return;
    }
    const accepted = await askUnsaved();
    if (!accepted) return;
    // 破棄という選択肢は置かない: オートセーブは 700ms で走るので、ダイアログに
    // 答える頃には保存済みのことが多く、「破棄したのに残っている」方が不誠実になる。
    // ここで必ず書き出してから移動する。
    try {
      await saveNow.current?.();
    } catch (err) {
      setError(describeError(err, "保存できませんでした。通信を確認してください。"));
      return;
    }
    setFileDirty(false);
    go();
  }

  const switchTab = (next: TabKey, view?: string) => {
    void guardLeave(() => {
      setFileId(null);
      setHistoryFocus(null);
      setTab(next);
      applyView(next, view ?? null);
      window.history.pushState(null, "", urlFor(next, view));
      window.scrollTo({ top: 0 });
    });
  };

  const switchView = (next: string) => {
    applyView(tab, next);
    window.history.replaceState(null, "", urlFor(tab, next));
  };

  /** カレンダーから開いたタスクは、ボードの ?task= 詳細に引き継ぐ。 */
  const openTaskFromCalendar = (id: string) => {
    window.history.replaceState(
      null,
      "",
      `/groups/${encodeURIComponent(groupId)}?task=${encodeURIComponent(id)}`,
    );
    setTab("board");
  };

  const openFile = (id: string) => {
    setFileId(id);
    window.history.pushState(
      null,
      "",
      `/groups/${encodeURIComponent(groupId)}?file=${encodeURIComponent(id)}`,
    );
  };

  const closeFile = () => {
    setFileId(null);
    setTab("library");
    window.history.replaceState(
      null,
      "",
      `/groups/${encodeURIComponent(groupId)}?tab=library&view=files`,
    );
  };

  const openHistoryFor = (entityType: string, entityId: string) => {
    void guardLeave(() => {
      setFileId(null);
      setTab("settings");
      setSettingsView("history");
      setHistoryFocus({ entityType, entityId });
      window.history.pushState(
        null,
        "",
        `/groups/${encodeURIComponent(groupId)}?tab=settings&view=history&entity=${encodeURIComponent(entityType)}&id=${encodeURIComponent(entityId)}`,
      );
      window.scrollTo({ top: 0 });
    });
  };

  async function leaveGroup() {
    const ok = await confirmDialog({
      title: "グループから抜ける",
      message: "このグループから抜けます。担当していたタスクからも外れます。",
      confirmLabel: "抜ける",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/groups/${groupId}/leave`, { method: "POST" });
      onChanged();
      navigate("/home");
    } catch (err) {
      setError(describeError(err, "グループから抜けられませんでした"));
    }
  }

  // コピーの結果は帯の中で返す。ページ最上部の赤帯 (読み込み失敗と同居) には出さない。
  async function copyInviteCode() {
    try {
      await navigator.clipboard.writeText(group?.inviteCode ?? "");
      setCodeCopied(true);
      setCodeError(null);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      setCodeError("コピーできませんでした。コードを選択して写してください。");
    }
  }

  // 数字は承認待ちの件数。何の数か分からないと未読と誤解されるので語を添える。
  const settingsLabel =
    pendingCount > 0 ? `設定 (承認待ち ${pendingCount})` : TAB_LABELS.settings;

  return (
    <Box>
      <Button
        startIcon={<ArrowBackOutlinedIcon sx={{ fontSize: 16 }} />}
        onClick={() => void guardLeave(() => navigate("/home"))}
        sx={{ px: 0, border: 0, bgcolor: "transparent", color: "text.secondary", mb: 0.5, fontSize: 12.5, "&:hover": { bgcolor: "transparent", color: "text.primary" } }}
      >
        ホームに戻る
      </Button>
      <PageHeader
        title={group.name}
        description={group.description ?? undefined}
        // 閲覧のみの段階では、この面の先で編集できないことを点罫で示す。
        action={
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            {level === "view" && <LimitChip label="閲覧のみ" />}
            {groups.length > 1 && (
              <Button
                size="small"
                startIcon={<SwapHorizOutlinedIcon sx={{ fontSize: 16 }} />}
                onClick={(event) => setSwitchAnchor(event.currentTarget)}
                aria-haspopup="menu"
                aria-expanded={switchAnchor ? true : undefined}
              >
                グループを切り替え
              </Button>
            )}
          </Stack>
        }
      />

      <Menu
        anchorEl={switchAnchor}
        open={!!switchAnchor}
        onClose={() => setSwitchAnchor(null)}
      >
        {groups.map((item) => (
          <MenuItem
            key={item.id}
            selected={item.id === groupId}
            onClick={() => {
              setSwitchAnchor(null);
              if (item.id === groupId) return;
              void guardLeave(() => navigate(`/groups/${encodeURIComponent(item.id)}`));
            }}
          >
            {item.name}
          </MenuItem>
        ))}
      </Menu>

      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* 作成直後は 1 人だけ。招待コードは 設定 > メンバー の 3 階層下なので、
          最初の 1 回だけ面の上に出す (点罫 = 仮の状態)。 */}
      {canManageGroup && group.inviteCode && members.length === 1 && (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{
            alignItems: { sm: "center" },
            mb: 2,
            px: 2,
            py: 1.5,
            border: borderTokens.draft,
            borderRadius: "var(--oc-radius-surface)",
          }}
        >
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
              このグループはあなた 1 人です
            </Typography>
            <Typography variant="caption" color="text.secondary">
              招待コードを共有すると、相手が参加申請できます (承認制)。
            </Typography>
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography
              sx={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, letterSpacing: 1 }}
              aria-label={codeVisible ? undefined : "招待コード (マスク表示中)"}
            >
              {codeVisible ? group.inviteCode : "••••••••"}
            </Typography>
            {codeError && (
              <Typography variant="caption" sx={{ display: "block", color: "error.main" }}>
                {codeError}
              </Typography>
            )}
          </Box>
          <Button
            size="small"
            startIcon={codeVisible ? <VisibilityOffOutlinedIcon sx={{ fontSize: 16 }} /> : <VisibilityOutlinedIcon sx={{ fontSize: 16 }} />}
            onClick={() => setCodeVisible((prev) => !prev)}
            aria-pressed={codeVisible}
          >
            {codeVisible ? "隠す" : "表示"}
          </Button>
          <Button size="small" onClick={() => void copyInviteCode()} disabled={codeCopied}>
            {codeCopied ? "コピーしました" : "コピー"}
          </Button>
        </Stack>
      )}

      {/* 自分で抜けられるのは manage でないメンバーだけ。破壊的なので面の最上部ではなく
          本文の末尾に置き、確認でも影響を名指しする。 */}
      <Box sx={{ display: { xs: "block", md: "flex" }, gap: 4, alignItems: "flex-start" }}>
        {/* デスクトップ: サブタブを左の縦リストに置く */}
        <Box
          sx={{
            display: { xs: "none", md: "block" },
            width: 200,
            flexShrink: 0,
            position: "sticky",
            top: 80,
          }}
        >
          <VerticalNav
            items={tabs.map((key) => ({
              key,
              label: key === "settings" ? settingsLabel : TAB_LABELS[key],
              icon: TAB_ICONS[key],
            }))}
            value={tab}
            onChange={(next) => switchTab(next)}
            ariaLabel="グループ内ナビゲーション"
          />
        </Box>

        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          {/* モバイル: グループ名と横スクロールのタブを 1 枚のガラスに載せ、ヘッダーの下に固定する。
              横に隠れたタブがあることは端の矢印 (scrollButtons) で示す。 */}
          <Box
            sx={{
              display: { xs: "block", md: "none" },
              mb: 3,
              position: "sticky",
              // ヘッダーは上端 8px + 高さ 56px + 縁 1.5px。その下端に合わせる。
              top: 66,
              zIndex: 10,
              ...glassSurface,
              borderRadius: "var(--oc-radius-surface)",
              bgcolor: "background.paper",
              px: 0.5,
              pt: 0.5,
            }}
          >
            <Stack direction="row" sx={{ alignItems: "center", gap: 1, px: 1, minHeight: 44 }}>
              <Typography
                sx={{
                  flexGrow: 1,
                  minWidth: 0,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "text.secondary",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {group.name}
              </Typography>
              {showSettings && (
                <Tooltip title={pendingCount > 0 ? `設定（承認待ち ${pendingCount} 件）` : "設定"}>
                  <Button
                    size="small"
                    aria-label={
                      pendingCount > 0 ? `グループ設定を開く (承認待ち ${pendingCount} 件)` : "グループ設定を開く"
                    }
                    // タブ列から外したぶん、いま設定に居ることを色だけで示さない。
                    aria-current={tab === "settings" ? "page" : undefined}
                    onClick={() => switchTab("settings")}
                    sx={{
                      minHeight: 44,
                      px: 1,
                      fontSize: 12,
                      ...(tab === "settings" && {
                        bgcolor: "action.selected",
                        borderColor: "border.divider",
                      }),
                    }}
                  >
                    <SettingsOutlinedIcon sx={{ fontSize: 17 }} />
                    {pendingCount > 0 && (
                      <Box component="span" sx={{ ml: 0.5, fontSize: 11, fontWeight: 700 }}>
                        {pendingCount}
                      </Box>
                    )}
                  </Button>
                </Tooltip>
              )}
              {groups.length > 1 && (
                <Button
                  size="small"
                  onClick={(event) => setSwitchAnchor(event.currentTarget)}
                  sx={{ minHeight: 44, px: 1, fontSize: 12 }}
                >
                  切替
                </Button>
              )}
            </Stack>
            <Tabs
              // 設定 はグループ名の行の歯車に移したので、タブは 5 項目。
              value={tab === "settings" ? false : tab}
              onChange={(_, value: TabKey) => switchTab(value)}
              variant="scrollable"
              scrollButtons="auto"
              allowScrollButtonsMobile
              sx={{
                minHeight: 44,
                "& .MuiTab-root": {
                  minHeight: 44,
                  py: 0.75,
                  px: 0.5,
                  fontSize: 12,
                  letterSpacing: 0,
                  minWidth: 0,
                },
                // アイコンを残すと 6 項目が入らない。狭い面では文字だけで読ませる。
                "& .MuiTab-iconWrapper": { display: "none" },
                "& .MuiTabs-flexContainer": { gap: 0.5 },
                "& .MuiTabs-scrollButtons": {
                  width: 28,
                  color: "text.secondary",
                  "&.Mui-disabled": { opacity: 0.24 },
                  "& svg": { fontSize: 20 },
                },
              }}
            >
              {tabs
                .filter((key) => key !== "settings")
                .map((key) => {
                  const Icon = TAB_ICONS[key];
                  return (
                    <Tab
                      key={key}
                      value={key}
                      id={`group-tab-${key}`}
                      // パネルは 1 つしか無いので、選択中のタブだけを関連づける。
                      aria-controls={key === tab ? `group-panel-${key}` : undefined}
                      label={TAB_LABELS[key]}
                      icon={<Icon sx={{ fontSize: 18 }} />}
                      iconPosition="start"
                    />
                  );
                })}
            </Tabs>
          </Box>

          {/* タブ切替のたびに中身が浮き上がる */}
          <Box
            key={`${tab}-${fileId ?? ""}`}
            id={`group-panel-${fileId ? "file" : tab}`}
            role="tabpanel"
            aria-labelledby={fileId ? undefined : `group-tab-${tab}`}
            aria-label={fileId ? "ファイルの詳細" : undefined}
            tabIndex={-1}
            sx={{ animation: "ocFadeUp 300ms cubic-bezier(0.22, 1, 0.36, 1) both", outline: "none" }}
          >
          {fileId ? (
            <FileDetailPage
              fileId={fileId}
              onBack={closeFile}
              onChanged={onChanged}
              onDirtyChange={setFileDirty}
              onSaveReady={(save) => {
                saveNow.current = save;
              }}
              version={version}
            />
          ) : (
            <SectionScope>
              {tab === "board" && (
                <Board
                  version={version}
                  groupId={groupId}
                  currentUserId={userId}
                  onOpenFile={openFile}
                  onOpenHistory={canManageGroup ? openHistoryFor : undefined}
                />
              )}
              {tab === "schedule" && (
                <Box>
                  <Box sx={{ mb: 2 }}>
                    <Segmented
                      value={scheduleView}
                      onChange={(next) => switchView(next)}
                      ariaLabel="予定の表示"
                      items={[
                        { value: "calendar", label: "カレンダー" },
                        { value: "events", label: "出欠" },
                      ]}
                    />
                  </Box>
                  {scheduleView === "calendar" && (
                    <CalendarPage
                      groupId={groupId}
                      version={version}
                      onOpenTask={openTaskFromCalendar}
                      onOpenEvent={() => switchTab("schedule", "events")}
                      onChanged={onChanged}
                    />
                  )}
                  {scheduleView === "events" && (
                    <EventsPage version={version} userId={userId} groupId={groupId} />
                  )}
                </Box>
              )}
              {tab === "decisions" && (
                <DecisionsPage
                  version={version}
                  groupId={groupId}
                  currentUserId={userId}
                  onOpenHistory={canManageGroup ? openHistoryFor : undefined}
                />
              )}
              {tab === "minutes" && (
                <LogsPage
                  version={version}
                  groupId={groupId}
                  aiFeaturesEnabled={aiFeaturesEnabled}
                  onOpenHistory={canManageGroup ? openHistoryFor : undefined}
                />
              )}
              {tab === "library" && (
                <Box>
                  <Box sx={{ mb: 2 }}>
                    <Segmented
                      value={libraryView}
                      onChange={(next) => switchView(next)}
                      ariaLabel="資料の表示"
                      items={[
                        { value: "files", label: "ファイル" },
                        { value: "surveys", label: "アンケート" },
                        { value: "find", label: "探す" },
                      ]}
                    />
                  </Box>
                  {libraryView === "files" && (
                    <FilesPage version={version} groupId={groupId} onOpenFile={openFile} />
                  )}
                  {libraryView === "surveys" && (
                    <SurveyPage
                      version={version}
                      groupId={groupId}
                      onChanged={onChanged}
                      focusId={surveyFocus}
                    />
                  )}
                  {libraryView === "find" && (
                    <GoWithMePage
                      groupId={groupId}
                      aiFeaturesEnabled={aiFeaturesEnabled}
                      version={version}
                      onChanged={onChanged}
                    />
                  )}
                </Box>
              )}
              {tab === "settings" && showSettings && (
                <Box sx={{ maxWidth: 720 }}>
                  {/* 選択肢が 1 つだけの段階 (閲覧のみ) では、切り替えないセグメントを出さない。 */}
                  {settingsItems.length > 1 && (
                    <Box sx={{ mb: 2 }}>
                      <Segmented
                        value={settingsView}
                        onChange={(next) => switchView(next)}
                        ariaLabel="設定の表示"
                        items={settingsItems}
                      />
                    </Box>
                  )}
                  {settingsView === "export" && (
                    <SettingsPage version={version} groupId={groupId} />
                  )}
                  {settingsView === "members" && canManageGroup && (
                    <GroupMembersPanel
                      group={group}
                      onGroupChanged={load}
                      groupId={groupId}
                    />
                  )}
                  {settingsView === "history" && canManageGroup && (
                    <HistoryPage
                      version={version}
                      groupId={groupId}
                      focus={historyFocus ?? undefined}
                      onClearFocus={() => {
                        setHistoryFocus(null);
                        window.history.replaceState(
                          null,
                          "",
                          `/groups/${encodeURIComponent(groupId)}?tab=settings&view=history`,
                        );
                      }}
                    />
                  )}
                </Box>
              )}
            </SectionScope>
          )}
          </Box>

          {group.isMember && !canManageGroup && (
            <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 4 }}>
              <Button size="small" variant="text" color="error" onClick={() => void leaveGroup()}>
                グループから抜ける
              </Button>
            </Box>
          )}
        </Box>
      </Box>

      <Dialog
        open={!!unsaved}
        onClose={() => {
          unsaved?.resolve(false);
          setUnsaved(null);
        }}
        fullWidth
        maxWidth="xs"
        aria-labelledby="unsaved-title"
      >
        <DialogTitle id="unsaved-title" sx={{ fontWeight: 700 }}>
          保存して移動しますか
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            書きかけの変更があります。移動する前に保存します。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              unsaved?.resolve(false);
              setUnsaved(null);
            }}
            sx={{ color: "text.secondary" }}
          >
            キャンセル
          </Button>
          <Button
            variant="contained"
            autoFocus
            onClick={() => {
              unsaved?.resolve(true);
              setUnsaved(null);
            }}
          >
            保存して移動
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function tabFromUrl(): TabKey {
  const requested = new URLSearchParams(window.location.search).get("tab");
  if (!requested) return "board";
  return LEGACY_TABS[requested]?.tab ?? (requested as TabKey);
}

function viewFromUrl(tab: TabKey, allowed: string[], fallback: string) {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("tab");
  const legacy = requested ? LEGACY_TABS[requested] : undefined;
  const view = params.get("view") ?? (legacy?.tab === tab ? legacy.view : undefined);
  return view && allowed.includes(view) ? view : fallback;
}

function focusFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const entityType = params.get("entity");
  const entityId = params.get("id");
  return entityType && entityId ? { entityType, entityId } : null;
}

function GroupMembersPanel({
  groupId,
  group,
  onGroupChanged,
}: {
  groupId: string;
  group: Group | null;
  onGroupChanged: () => Promise<void>;
}) {
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const confirmDialog = useConfirm();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ members: GroupMember[] }>(`/groups/${groupId}`);
      setMembers(data.members);
      setError(null);
    } catch (err) {
      setError(describeError(err, "メンバーを取得できませんでした"));
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(userId: string, action: "approve" | "reject" | "remove") {
    const name = members.find((member) => member.userId === userId)?.name ?? "この人";
    if (action === "reject") {
      const ok = await confirmDialog({
        title: `${name} さんの参加を却下しますか`,
        message: "却下すると、その人はもう一度招待コードを入れ直すまで参加できません。",
        confirmLabel: "却下する",
        danger: true,
      });
      if (!ok) return;
    }
    if (action === "remove") {
      const ok = await confirmDialog({
        title: `${name} さんをグループから除外しますか`,
        message: "担当していたタスクからも外れます。",
        confirmLabel: "除外する",
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(userId);
    setError(null);
    setNotice(null);
    try {
      if (action === "remove") {
        await api(`/groups/${groupId}/members/${userId}`, { method: "DELETE" });
      } else {
        await api(`/groups/${groupId}/members/${userId}/${action}`, { method: "POST" });
      }
      await load();
      setNotice(
        action === "approve"
          ? `${name} さんの参加を承認しました`
          : action === "reject"
            ? `${name} さんの参加を却下しました`
            : `${name} さんをグループから除外しました`,
      );
    } catch (err) {
      setError(
        describeError(
          err,
          action === "approve"
            ? "承認できませんでした"
            : action === "reject"
              ? "却下できませんでした"
              : "除外できませんでした",
        ),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function changeLevel(userId: string, level: PermissionLevel) {
    const name = members.find((member) => member.userId === userId)?.name ?? "この人";
    setBusyId(userId);
    setError(null);
    setNotice(null);
    try {
      await api(`/groups/${groupId}/members/${userId}/level`, {
        method: "PUT",
        body: JSON.stringify({ level }),
      });
      await load();
      setNotice(`${name} さんの段階を「${LEVEL_LABELS[level]}」に変更しました`);
    } catch (err) {
      setError(describeError(err, "段階を変更できませんでした"));
    } finally {
      setBusyId(null);
    }
  }

  // 結果はボタンの隣で返す。帯の外 (パネル上部) に出すと、押した場所と離れて見落とす。
  async function copyCode() {
    if (!group?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(group.inviteCode);
      setCodeCopied(true);
      setCodeError(null);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      setCodeError("コピーできませんでした。コードを選択して写してください。");
    }
  }

  async function rotateCode() {
    const ok = await confirmDialog({
      title: "招待コードを再発行しますか",
      message: "いまのコードはすぐに使えなくなります。共有済みの相手は古いコードで参加できません。",
      confirmLabel: "再発行する",
      danger: true,
    });
    if (!ok) return;
    setRotating(true);
    setError(null);
    try {
      await api(`/groups/${groupId}/invite-code/rotate`, { method: "POST" });
      await onGroupChanged();
    } catch (err) {
      setError(describeError(err, "招待コードを再発行できませんでした"));
    } finally {
      setRotating(false);
    }
  }

  const pending = members.filter((member) => member.status === "pending");
  const active = members.filter((member) => member.status === "active");

  return (
    <Box>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {group?.inviteCode && (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{ alignItems: { sm: "center" }, mb: 2, p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: "var(--oc-radius-surface)" }}
        >
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>招待コード</Typography>
            <Typography variant="caption" color="text.secondary">
              共有すると、コードを持っている人がこのグループへ参加申請できます (承認制)。
            </Typography>
            <Typography sx={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, letterSpacing: 1 }}>
              {group.inviteCode}
            </Typography>
            {codeError && (
              <Typography variant="caption" sx={{ display: "block", color: "error.main" }}>
                {codeError}
              </Typography>
            )}
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignSelf: { xs: "flex-end", sm: "auto" } }}>
            <Button size="small" onClick={() => void copyCode()} disabled={codeCopied}>
              {codeCopied ? "コピーしました" : "コピー"}
            </Button>
            <Button size="small" onClick={() => void rotateCode()} disabled={rotating}>
              再発行
            </Button>
          </Stack>
        </Stack>
      )}

      <Typography
        variant="subtitle2"
        sx={{ mb: 1, color: "text.secondary", fontWeight: 600 }}
      >
        承認待ち ({pending.length})
      </Typography>
      <Stack spacing={1} sx={{ mb: 3 }}>
        {pending.map((member) => (
          <Box
            key={member.userId}
            sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", p: 1.5, border: borderTokens.draft, borderRadius: "var(--oc-radius-surface)" }}
          >
            <Avatar sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "action.hover", color: "primary.main" }}>
              {member.name.slice(0, 1).toUpperCase()}
            </Avatar>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{member.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {member.email}
              </Typography>
            </Box>
            <Button
              variant="contained"
              size="small"
              disabled={busyId === member.userId}
              onClick={() => void act(member.userId, "approve")}
              sx={{ height: 32 }}
            >
              承認
            </Button>
            <Button
              size="small"
              color="error"
              disabled={busyId === member.userId}
              onClick={() => void act(member.userId, "reject")}
              sx={{ height: 32 }}
            >
              却下
            </Button>
          </Box>
        ))}
        {pending.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1 }}>
            承認待ちの参加はありません
          </Typography>
        )}
      </Stack>

      <Typography
        variant="subtitle2"
        sx={{ mb: 1, color: "text.secondary", fontWeight: 600 }}
      >
        メンバー ({active.length})
      </Typography>
      <Stack spacing={1}>
        {active.map((member) => (
          <Box
            key={member.userId}
            sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", p: 1.5, border: borderTokens.line, borderRadius: "var(--oc-radius-surface)" }}
          >
            <Avatar sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "action.hover", color: "primary.main" }}>
              {member.name.slice(0, 1).toUpperCase()}
            </Avatar>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                {member.name}
                {!member.editable && " (自分)"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {member.email}
              </Typography>
            </Box>
            {member.globalRole === "owner" && (
              <Chip size="small" label="オーナー" sx={{ height: 22, fontSize: 11 }} />
            )}
            {member.editable ? (
              <TextField
                select
                size="small"
                value={member.level}
                disabled={busyId === member.userId}
                onChange={(event) => void changeLevel(member.userId, event.target.value as PermissionLevel)}
                sx={{ width: 120 }}
                slotProps={{ select: { inputProps: { "aria-label": `${member.name} の段階` } } }}
              >
                {LEVELS.map((level) => (
                  <MenuItem key={level} value={level}>
                    {LEVEL_LABELS[level]}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              <Chip size="small" label={LEVEL_LABELS[member.level]} sx={{ width: 120 }} />
            )}
            {member.editable && member.globalRole !== "owner" && (
              <IconButton
                aria-label="グループから除外"
                disabled={busyId === member.userId}
                onClick={() => void act(member.userId, "remove")}
              >
                <DeleteOutlinedIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
        ))}
        {active.length === 0 && (
          <Chip label="メンバーがいません" variant="outlined" sx={{ alignSelf: "flex-start" }} />
        )}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2 }}>
        参加は招待コードの共有だけで行います。締め出すときはメンバーから除外してください。
      </Typography>
    </Box>
  );
}
