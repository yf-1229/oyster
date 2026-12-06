import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ExtensionOutlinedIcon from "@mui/icons-material/ExtensionOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import { Alert, Box, Chip, Skeleton, Stack, Tab, Tabs, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import {
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  compareDuePriority,
  type SessionUser,
  type Task,
} from "../shared/tasks";
import type { Group } from "../shared/domain";
import { formatDueWithWeekday, isOverdue } from "../shared/time";
import { api, cacheGet } from "./api";
import { LabelChips } from "./Labels";
import { GroupSection } from "./sections/GroupSection";
import { NewsSection } from "./sections/NewsSection";
import { IntegrationsPage } from "./IntegrationsPage";
import { AdminPage } from "./AdminPage";
import { PersonalSettingsPage } from "./PersonalSettingsPage";
import { navigate } from "./router";
import { Segmented } from "./Segmented";
import { VerticalNav } from "./VerticalNav";

type TabKey = "home" | "groups" | "settings" | "integrations";
/** 設定タブ内のセグメント。管理 (ファネル) は owner だけに出る。 */
type SettingsView = "personal" | "owner";

const TABS: Array<{ key: TabKey; label: string; icon: typeof HomeOutlinedIcon }> = [
  { key: "home", label: "ホーム", icon: HomeOutlinedIcon },
  { key: "groups", label: "グループ", icon: GroupsOutlinedIcon },
  { key: "settings", label: "設定", icon: SettingsOutlinedIcon },
  { key: "integrations", label: "連携", icon: ExtensionOutlinedIcon },
];

/** ログイン後のホーム。サイドバーで ホーム / グループ / 設定 / 連携 を切り替える。 */
export function HomeHub({
  user,
  version,
  onUserChanged,
}: {
  user: SessionUser;
  version: number;
  onUserChanged: (user: SessionUser) => void;
}) {
  const isOwner = user.role === "owner";
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 連携コールバックなど URL (?tab=xxx) で特定タブを開けるようにする
  const [settingsView, setSettingsView] = useState<SettingsView>("personal");
  const [tab, setTab] = useState<TabKey>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    const valid = new Set(TABS.map((item) => item.key));
    return valid.has(requested as TabKey) ? (requested as TabKey) : "home";
  });

  // 検索結果や通知の /home?tab=... を、既にホームに居る場合も反映する。
  // 旧タブ (?tab=personal / members / admin) はホームとして扱う。
  useEffect(() => {
    const apply = () => {
      const requested = new URLSearchParams(window.location.search).get("tab");
      const valid = new Set(TABS.map((item) => item.key));
      if (requested && valid.has(requested as TabKey)) setTab(requested as TabKey);
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, []);

  const selectTab = (value: TabKey) => {
    setTab(value);
    window.history.replaceState(
      null,
      "",
      value === "home" ? "/home" : `/home?tab=${encodeURIComponent(value)}`,
    );
  };

  const load = useCallback(async () => {
    const cached = cacheGet<{ tasks: Task[] }>("/tasks");
    if (cached) {
      setTasks(cached.tasks);
      setError(null);
      setTasksLoading(false);
    }
    try {
      const data = await api<{ tasks: Task[] }>("/tasks");
      setTasks(data.tasks);
      setError(null);
    } catch {
      setError("タスクを取得できませんでした");
    } finally {
      setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  const tabs = TABS;

  return (
    <Box sx={{ display: { xs: "block", md: "flex" }, gap: 4, alignItems: "flex-start" }}>
      <Box
        sx={{
          display: { xs: "none", md: "block" },
          width: 220,
          flexShrink: 0,
          position: "sticky",
          top: 80,
        }}
      >
        <VerticalNav items={tabs} value={tab} onChange={selectTab} ariaLabel="メインナビゲーション" />
      </Box>

      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
        <Tabs
          value={tab}
          onChange={(_, value: TabKey) => selectTab(value)}
          variant="scrollable"
          scrollButtons={false}
          allowScrollButtonsMobile
          sx={{
            display: { xs: "flex", md: "none" },
            mx: { xs: -2, md: 0 },
            mb: 3,
            position: { xs: "sticky", md: "static" },
            top: { xs: 56, md: 0 },
            zIndex: 10,
            bgcolor: "background.paper",
            borderBottom: "1px solid",
            borderColor: "divider",
            "& .MuiTab-root": { alignItems: "center", gap: 0.5 },
          }}
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <Tab
                key={item.key}
                value={item.key}
                label={item.label}
                icon={<Icon sx={{ fontSize: 18 }} />}
                iconPosition="start"
              />
            );
          })}
        </Tabs>

        {/* タブを切り替えるたびに中身が浮き上がる */}
        <Box key={tab} sx={{ animation: "ocFadeUp 300ms cubic-bezier(0.22, 1, 0.36, 1) both" }}>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {tab === "home" && <HomeDashboard user={user} tasks={tasks} loading={tasksLoading} onOpenGroups={() => selectTab("groups")} />}
        {tab === "groups" && <GroupSection />}
        {tab === "integrations" && <IntegrationsPage version={version} />}
        {tab === "settings" && (
          <Box sx={{ maxWidth: 720 }}>
            {isOwner && (
              <Box sx={{ mb: 2 }}>
                <Segmented
                  value={settingsView}
                  onChange={setSettingsView}
                  items={[
                    { value: "personal", label: "個人設定" },
                    { value: "owner", label: "管理" },
                  ]}
                />
              </Box>
            )}
            {isOwner && settingsView === "owner" ? (
              <AdminPage />
            ) : (
              <PersonalSettingsPage user={user} onUserChanged={onUserChanged} />
            )}
          </Box>
        )}
        </Box>
      </Box>
    </Box>
  );
}

type GroupHomeRow = Group & { memberCount: number };

function SectionHeader({ title, count, action }: { title: string; count?: string; action?: React.ReactNode }) {
  return (
    <Stack
      direction="row"
      sx={{
        mx: { xs: -2, md: -4 },
        px: { xs: 2, md: 4 },
        pb: 1,
        alignItems: "baseline",
        justifyContent: "space-between",
        borderBottom: "1px solid",
        borderColor: "divider",
      }}
    >
      <Typography variant="h6">{title}</Typography>
      <Box sx={{ flexGrow: 1 }} />
      {action}
      {count && (
        <Typography variant="caption" color="text.secondary">
          {count}
        </Typography>
      )}
    </Stack>
  );
}

function HomeDashboard({
  user,
  tasks,
  loading,
  onOpenGroups,
}: {
  user: SessionUser;
  tasks: Task[];
  loading: boolean;
  onOpenGroups: () => void;
}) {
  const [groups, setGroups] = useState<GroupHomeRow[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(true);

  // ホームから目的のグループへ 1 クリックで入れるように、冒頭でグループ一覧を引く。
  useEffect(() => {
    let alive = true;
    setGroupsLoading(true);
    api<{ groups: GroupHomeRow[] }>("/groups")
      .then((data) => {
        if (!alive) return;
        const cached = cacheGet<{ groups: GroupHomeRow[] }>("/groups");
        setGroups(cached?.groups ?? data.groups);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setGroupsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const mine = tasks.filter((task) => task.assigneeIds.includes(user.id));
  const myTasks = mine
    .filter((task) => task.status !== "done")
    .sort(compareDuePriority);
  const overdue = myTasks.filter((task) => isOverdue(task.dueDate)).length;

  const stats = [
    { label: "未対応", value: myTasks.filter((task) => task.status === "todo").length },
    { label: "進行中", value: myTasks.filter((task) => task.status === "doing").length },
    { label: "期限切れ", value: overdue, alert: overdue > 0 },
    { label: "完了", value: mine.filter((task) => task.status === "done").length },
  ];

  return (
    <Box>
      <Box sx={{ mb: 3 }}>
        <Typography variant="h3">ホーム</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {user.name} さん、{loading ? "タスクを確認しています..." : myTasks.length > 0 ? `今日は ${myTasks.length} 件のタスクがあります` : "担当タスクはありません"}
        </Typography>
      </Box>

      <Box
        sx={{
          ml: { xs: -1, md: -3 },
          mr: { xs: -1, md: -4 },
          mb: 4,
          display: "grid",
          gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(4, minmax(0, 1fr))" },
          gap: "1px",
          bgcolor: "divider",
          borderTop: "1px solid",
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        {stats.map((stat, index) => (
          <StatTile
            key={stat.label}
            label={stat.label}
            value={loading ? undefined : stat.value}
            alert={stat.alert}
            sx={{ animation: `ocFadeUp 260ms ease-out ${index * 50}ms both` }}
          />
        ))}
      </Box>

      <Box
        component="button"
        type="button"
        onClick={() => navigate("/docs")}
        sx={{
          all: "unset",
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          width: "100%",
          boxSizing: "border-box",
          px: 2,
          py: 1.75,
          mb: 4,
          border: "1px solid",
          borderColor: "divider",
          bgcolor: "background.paper",
          cursor: "pointer",
          "&:hover": { bgcolor: "action.hover" },
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
        }}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 14.5, fontWeight: 700 }}>
            使い方 — 最新機能ガイド
          </Typography>
          <Typography variant="caption" color="text.secondary">
            カレンダー、繰り返し、テンプレート、自動化、保存ビュー、ダイジェスト、横断検索
          </Typography>
        </Box>
        <ChevronRightIcon fontSize="small" sx={{ color: "text.secondary" }} />
      </Box>

      <SectionHeader
        title="グループ"
        count={groupsLoading ? "—" : `${groups.length} 件`}
        action={
          <Typography
            component="button"
            type="button"
            onClick={onOpenGroups}
            sx={{
              all: "unset",
              cursor: "pointer",
              fontSize: 12.5,
              fontWeight: 600,
              color: "text.secondary",
              mr: 1.5,
              "&:hover": { color: "text.primary" },
            }}
          >
            すべて見る
          </Typography>
        }
      />
      <Box
        sx={{
          mt: 2,
          mb: 5,
          border: "1px solid",
          borderRadius: 1,
          borderColor: "divider",
          bgcolor: "background.paper",
        }}
      >
        {groupsLoading &&
          [0, 1].map((key) => (
            <Box key={key} sx={{ px: 2, py: 2.25, borderBottom: "1px solid", borderColor: "divider" }}>
              <Skeleton width="38%" height={20} />
              <Skeleton width="18%" height={16} sx={{ mt: 1 }} />
            </Box>
          ))}
        {!groupsLoading &&
          groups.slice(0, 6).map((group) => (
            <Box
              key={group.id}
              component="button"
              type="button"
              onClick={() => navigate(`/groups/${group.id}`)}
              sx={{
                all: "unset",
                display: "flex",
                width: "100%",
                alignItems: "center",
                gap: 1.5,
                boxSizing: "border-box",
                px: 2,
                py: 1.5,
                cursor: "pointer",
                borderBottom: "1px solid",
                borderColor: "divider",
                transition: "background-color 140ms ease",
                "&:hover": { bgcolor: "action.hover" },
                "&:last-of-type": { borderBottom: 0 },
                "&:focus-visible": {
                  outline: "2px solid",
                  outlineColor: "primary.main",
                  outlineOffset: -2,
                },
              }}
            >
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  border: "1px solid",
                  borderRadius: 1,
                  borderColor: "divider",
                  bgcolor: "background.default",
                  color: "text.secondary",
                }}
              >
                <GroupsOutlinedIcon sx={{ fontSize: 18 }} />
              </Box>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14.5, fontWeight: 600 }}>{group.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {group.memberCount} 人
                </Typography>
              </Box>
              {group.memberStatus === "pending" && (
                <Chip size="small" label="承認待ち" sx={{ height: 22, fontSize: 11 }} />
              )}
              <ChevronRightIcon sx={{ color: "text.secondary", fontSize: 20 }} />
            </Box>
          ))}
        {!groupsLoading && groups.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 2 }}>
            参加しているグループはありません
          </Typography>
        )}
      </Box>

      <SectionHeader title="自分のタスク" count={loading ? "—" : `${myTasks.length} 件`} />

      <Box
        sx={{
          mt: 2,
          mb: 5,
          border: "1px solid",
          borderRadius: 1,
          borderColor: "divider",
          bgcolor: "background.paper",
        }}
      >
        {loading &&
          [0, 1, 2].map((key) => (
            <Box key={key} sx={{ px: 2, py: 2.25, borderBottom: "1px solid", borderColor: "divider" }}>
              <Skeleton width="45%" height={20} />
              <Skeleton width="30%" height={16} sx={{ mt: 1 }} />
            </Box>
          ))}
        {!loading &&
          myTasks.map((task, index) => {
          const late = isOverdue(task.dueDate);
          return (
            <Box
              key={task.id}
              sx={{
                px: 2,
                py: 1.5,
                borderBottom: "1px solid",
                borderColor: "divider",
                transition: "background-color 140ms ease",
                animation: `ocFadeUp 320ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(index, 8) * 40}ms both`,
                "&:hover": { bgcolor: "action.hover" },
                "&:last-child": { borderBottom: 0 },
              }}
            >
              <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", columnGap: 1, rowGap: 0.75 }}>
                <Typography sx={{ fontSize: 14.5, fontWeight: 600, flexGrow: 1, minWidth: 160 }}>
                  {task.title}
                </Typography>
                <Chip size="small" label={TASK_STATUS_LABELS[task.status]} />
                <Chip size="small" variant="outlined" label={PRIORITY_LABELS[task.priority]} />
                {task.dueDate && (
                  <Chip
                    size="small"
                    variant="outlined"
                    label={formatDueWithWeekday(task.dueDate)}
                    sx={{
                      color: late ? "error.main" : "text.secondary",
                      borderColor: late ? "error.main" : "divider",
                      fontWeight: late ? 600 : 500,
                    }}
                  />
                )}
              </Stack>
              {task.labels.length > 0 && (
                <Box sx={{ mt: 1 }}>
                  <LabelChips labels={task.labels} />
                </Box>
              )}
            </Box>
          );
        })}
        {!loading && myTasks.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 2 }}>
            担当タスクはありません
          </Typography>
        )}
      </Box>

      <NewsSection isOwner={user.role === "owner"} />
    </Box>
  );
}

function StatTile({ label, value, alert, sx }: { label: string; value?: number; alert?: boolean; sx?: object }) {
  return (
    <Box
      sx={{
        p: 2.25,
        bgcolor: "background.paper",
        ...sx,
      }}
    >
      <Typography
        variant="caption"
        sx={{
          color: alert ? "error.main" : "text.secondary",
          fontWeight: 500,
          letterSpacing: "0.05em",
          textTransform: "uppercase",
        }}
      >
        {label}
      </Typography>
      <Typography
        sx={{
          mt: 1.25,
          fontSize: 32,
          fontWeight: 600,
          letterSpacing: "-0.04em",
          lineHeight: 1,
          fontVariantNumeric: "tabular-nums",
          color: alert ? "error.main" : "text.primary",
        }}
      >
        {value ?? <Skeleton width={48} height={32} />}
      </Typography>
    </Box>
  );
}
