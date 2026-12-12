import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import CategoryOutlinedIcon from "@mui/icons-material/CategoryOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import EventAvailableOutlinedIcon from "@mui/icons-material/EventAvailableOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  IconButton,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { LEVELS, LEVEL_LABELS, type PermissionLevel } from "../shared/permissions";
import type { Group, GroupMember } from "../shared/domain";
import type { AppRole } from "../shared/tasks";
import { api, cacheGet } from "./api";
import { Board } from "./Board";
import { CalendarPage } from "./CalendarPage";
import { DecisionsPage } from "./DecisionsPage";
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

type TabKey =
  | "board"
  | "calendar"
  | "decisions"
  | "events"
  | "logs"
  | "elements"
  | "go-with-me"
  | "settings";

type ElementView = "files" | "surveys";
/** 「設定」タブ内のサブビュー。メンバーと履歴はグループの manage だけ。 */
type SettingsView = "basic" | "members" | "history";

const TAB_LABELS: Record<TabKey, string> = {
  board: "ボード",
  calendar: "カレンダー",
  decisions: "決定事項",
  events: "出欠",
  logs: "議事録",
  elements: "要素",
  "go-with-me": "go-with-me",
  settings: "設定",
};

const TAB_ICONS: Record<TabKey, typeof DashboardOutlinedIcon> = {
  board: DashboardOutlinedIcon,
  calendar: CalendarMonthOutlinedIcon,
  decisions: PushPinOutlinedIcon,
  events: EventAvailableOutlinedIcon,
  logs: ForumOutlinedIcon,
  elements: CategoryOutlinedIcon,
  "go-with-me": AutoAwesomeOutlinedIcon,
  settings: SettingsOutlinedIcon,
};

export function GroupView({
  groupId,
  role,
  userId,
  aiEnabled,
  version,
  onChanged,
}: {
  groupId: string;
  role: AppRole;
  userId: string;
  aiEnabled: boolean;
  version: number;
  onChanged: () => void;
}) {
  const [group, setGroup] = useState<Group | null>(null);
  const [tab, setTab] = useState<TabKey>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return requested && Object.hasOwn(TAB_LABELS, requested) ? (requested as TabKey) : "board";
  });
  const [elementView, setElementView] = useState<ElementView>("files");
  const [settingsView, setSettingsView] = useState<SettingsView>("basic");
  const [surveyFocus, setSurveyFocus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [fileDirty, setFileDirty] = useState(false);

  const { can, canManageGroup, level } = usePermissions();
  const confirmDialog = useConfirm();
  const showSettings = canManageGroup || can("export.run");

  const load = useCallback(async () => {
    const cached = cacheGet<{ group: Group }>(`/groups/${groupId}`);
    if (cached) {
      setGroup(cached.group);
      setError(null);
    }
    try {
      const data = await api<{ group: Group }>(`/groups/${groupId}`);
      setGroup(data.group);
      setError(null);
    } catch {
      setError("グループを表示できません。割り当てを確認してください。");
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 履歴・メンバーは個別タブではなく「設定」タブ配下に置き、グループ内の行き先を絞る。
  const tabs: TabKey[] = [
    "board",
    "calendar",
    "decisions",
    "events",
    "logs",
    "elements",
    "go-with-me",
    ...(showSettings ? (["settings"] as TabKey[]) : []),
  ];

  const settingsItems: Array<{ value: SettingsView; label: string }> = [
    { value: "basic", label: "グループ設定" },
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
      if (requested && tabs.includes(requested as TabKey)) {
        setTab(requested as TabKey);
      }
      const taskId = params.get("task");
      if (taskId) setTab("board");
      const file = params.get("file");
      if (file) {
        setFileId(file);
        setTab("elements");
      }
      const surveyId = params.get("survey");
      if (surveyId) {
        setSurveyFocus(surveyId);
        setFileId(null);
        setElementView("surveys");
        setTab("elements");
      }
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

  if (error) {
    return (
      <Box>
        <Alert severity="error">{error}</Alert>
      </Box>
    );
  }

  if (!group) {
    return <Loading label="グループを読み込み中..." />;
  }

  const switchTab = async (next: TabKey) => {
    if (fileDirty && !(await confirmDialog({ title: "保存していない変更があります", message: "移動しますか?", confirmLabel: "移動する" }))) return;
    setFileId(null);
    setTab(next);
    window.history.replaceState(
      null,
      "",
      next === "board"
        ? `/groups/${encodeURIComponent(groupId)}`
        : `/groups/${encodeURIComponent(groupId)}?tab=${encodeURIComponent(next)}`,
    );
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
    window.history.replaceState(
      null,
      "",
      `/groups/${encodeURIComponent(groupId)}?file=${encodeURIComponent(id)}`,
    );
  };

  const closeFile = () => {
    setFileId(null);
    setTab("elements");
    window.history.replaceState(
      null,
      "",
      `/groups/${encodeURIComponent(groupId)}?tab=elements`,
    );
  };

  async function leaveGroup() {
    const ok = await confirmDialog({
      title: "グループから抜ける",
      message: "このグループから抜けます。担当していたタスクからも外れます。",
      confirmLabel: "抜ける",
    });
    if (!ok) return;
    try {
      await api(`/groups/${groupId}/leave`, { method: "POST" });
      onChanged();
      navigate("/home");
    } catch {
      setError("グループから抜けられませんでした");
    }
  }

  return (
    <Box>
      <Button
        startIcon={<ArrowBackOutlinedIcon sx={{ fontSize: 16 }} />}
        onClick={() => navigate("/home")}
        sx={{ px: 0, border: 0, bgcolor: "transparent", color: "text.secondary", mb: 0.5, fontSize: 12.5, "&:hover": { bgcolor: "transparent", color: "text.primary" } }}
      >
        ホームに戻る
      </Button>
      <PageHeader
        title={group?.name ?? "グループ"}
        description={group?.description ?? undefined}
        // 閲覧のみの段階では、この面の先で編集できないことを点罫で示す。
        action={level === "view" ? <LimitChip label="閲覧のみ" /> : undefined}
      />

      {/* Admin でないメンバーは自分で抜けられる (Admin はメンバー設定から除外する) */}
      {group?.isMember && !canManageGroup && (
        <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 1 }}>
          <Button size="small" variant="outlined" color="error" onClick={() => void leaveGroup()}>
            グループから抜ける
          </Button>
        </Box>
      )}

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
            items={tabs.map((key) => ({ key, label: TAB_LABELS[key], icon: TAB_ICONS[key] }))}
            value={tab}
            onChange={switchTab}
            ariaLabel="グループ内ナビゲーション"
          />
        </Box>

        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          {/* モバイル: 横スクロールのタブ。スクロール中も切替できるようヘッダーの下に固定する。
              横に隠れたタブがあることは、端の矢印 (scrollButtons) で示す。矢印を出さないと
              画面外に続きがあること自体に気づけない。 */}
          <Tabs
            value={tab}
            onChange={(_, value: TabKey) => switchTab(value)}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{
              display: { xs: "flex", md: "none" },
              mb: 3,
              position: { xs: "sticky", md: "static" },
              top: { xs: 56, md: 0 },
              zIndex: 10,
              ...glassSurface,
              borderRadius: "999px",
              bgcolor: "background.paper",
              p: 0.5,
              "& .MuiTabs-flexContainer": { gap: 0.5 },
              "& .MuiTab-root": { alignItems: "center", gap: 0.5 },
              "& .MuiTabs-scrollButtons": {
                width: 28,
                color: "text.secondary",
                "&.Mui-disabled": { opacity: 0.24 },
                "& svg": { fontSize: 20 },
              },
            }}
          >
            {tabs.map((key) => {
              const Icon = TAB_ICONS[key];
              return (
                <Tab
                  key={key}
                  value={key}
                  label={TAB_LABELS[key]}
                  icon={<Icon sx={{ fontSize: 18 }} />}
                  iconPosition="start"
                />
              );
            })}
          </Tabs>

          {/* タブ切替のたびに中身が浮き上がる */}
          <Box key={`${tab}-${fileId ?? ""}`} sx={{ animation: "ocFadeUp 300ms cubic-bezier(0.22, 1, 0.36, 1) both" }}>
          {fileId ? (
            <FileDetailPage
              fileId={fileId}
              onBack={closeFile}
              onChanged={onChanged}
              onDirtyChange={setFileDirty}
              version={version}
            />
          ) : (
            <SectionScope>
              {tab === "board" && (
                <Board version={version} groupId={groupId} currentUserId={userId} onOpenFile={openFile} />
              )}
              {tab === "calendar" && (
                <CalendarPage
                  groupId={groupId}
                  version={version}
                  onOpenTask={openTaskFromCalendar}
                  onOpenEvent={() => void switchTab("events")}
                  onChanged={onChanged}
                />
              )}
              {tab === "decisions" && <DecisionsPage version={version} groupId={groupId} />}
              {tab === "events" && <EventsPage version={version} userId={userId} groupId={groupId} />}
              {tab === "logs" && <LogsPage version={version} groupId={groupId} />}
              {tab === "elements" && (
                <Box>
                  <Box sx={{ mb: 2 }}>
                    <Segmented
                      value={elementView}
                      onChange={setElementView}
                      items={[
                        { value: "files", label: "ファイル" },
                        { value: "surveys", label: "アンケート" },
                      ]}
                    />
                  </Box>
                  {elementView === "files" && (
                    <FilesPage version={version} groupId={groupId} onOpenFile={openFile} />
                  )}
                  {elementView === "surveys" && (
                    <SurveyPage
                      version={version}
                      groupId={groupId}
                      onChanged={onChanged}
                      focusId={surveyFocus}
                    />
                  )}
                </Box>
              )}
              {tab === "go-with-me" && (
                <GoWithMePage
                  groupId={groupId}
                  aiEnabled={aiEnabled}
                  version={version}
                  onChanged={onChanged}
                />
              )}
              {tab === "settings" && showSettings && (
                <Box sx={{ maxWidth: 720 }}>
                  <Box sx={{ mb: 2 }}>
                    <Segmented
                      value={settingsView}
                      onChange={setSettingsView}
                      items={settingsItems}
                    />
                  </Box>
                  {settingsView === "basic" && (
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
                    <HistoryPage version={version} groupId={groupId} />
                  )}
                </Box>
              )}
            </SectionScope>
          )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [rotating, setRotating] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ members: GroupMember[] }>(`/groups/${groupId}`);
      setMembers(data.members);
      setError(null);
    } catch {
      setError("メンバーを取得できませんでした");
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(userId: string, action: "approve" | "reject" | "remove") {
    setBusyId(userId);
    setError(null);
    try {
      if (action === "remove") {
        await api(`/groups/${groupId}/members/${userId}`, { method: "DELETE" });
      } else {
        await api(`/groups/${groupId}/members/${userId}/${action}`, { method: "POST" });
      }
      await load();
    } catch {
      setError(
        action === "approve"
          ? "承認できませんでした"
          : action === "reject"
            ? "却下できませんでした"
            : "除外できませんでした",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function changeLevel(userId: string, level: PermissionLevel) {
    setBusyId(userId);
    setError(null);
    try {
      await api(`/groups/${groupId}/members/${userId}/level`, {
        method: "PUT",
        body: JSON.stringify({ level }),
      });
      await load();
    } catch {
      setError("段階を変更できませんでした");
    } finally {
      setBusyId(null);
    }
  }

  async function copyCode() {
    if (!group?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(group.inviteCode);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      setError("コピーできませんでした");
    }
  }

  async function rotateCode() {
    setRotating(true);
    setError(null);
    try {
      await api(`/groups/${groupId}/invite-code/rotate`, { method: "POST" });
      await onGroupChanged();
    } catch {
      setError("招待コードを再発行できませんでした");
    } finally {
      setRotating(false);
    }
  }

  const pending = members.filter((member) => member.status === "pending");
  const active = members.filter((member) => member.status === "active");

  return (
    <Box sx={{ maxWidth: 720 }}>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {group?.inviteCode && (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{ alignItems: { sm: "center" }, mb: 2, p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: "20px" }}
        >
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>招待コード</Typography>
            <Typography variant="caption" color="text.secondary">
              共有すると、コードを持っている人がこのグループへ参加申請できます (承認制)。
            </Typography>
            <Typography sx={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, letterSpacing: 1 }}>
              {group.inviteCode}
            </Typography>
          </Box>
          <Button size="small" onClick={() => void copyCode()} disabled={codeCopied}>
            {codeCopied ? "コピーしました" : "コピー"}
          </Button>
          <Button size="small" onClick={() => void rotateCode()} disabled={rotating}>
            再発行
          </Button>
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
            sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", p: 1.5, border: borderTokens.draft, borderRadius: "20px" }}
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
            sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", p: 1.5, border: borderTokens.line, borderRadius: "20px" }}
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
