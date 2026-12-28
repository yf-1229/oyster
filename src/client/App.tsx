import GavelOutlinedIcon from "@mui/icons-material/GavelOutlined";
import LogoutOutlinedIcon from "@mui/icons-material/LogoutOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import PrivacyTipOutlinedIcon from "@mui/icons-material/PrivacyTipOutlined";
import NotificationsIcon from "@mui/icons-material/Notifications";
import SearchIcon from "@mui/icons-material/Search";
import {
  Avatar,
  Badge,
  Box,
  Button,
  Container,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useColorScheme } from "@mui/material/styles";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { PRODUCT_NAME } from "../shared/brand";
import { appShellLocale, parseLocale, translate, type MessageKey } from "../shared/i18n";
import type { SessionUser } from "../shared/tasks";
import { api, ApiError, clearCache } from "./api";
import { authClient } from "./auth-client";
import { CommandPalette } from "./CommandPalette";
import { HomePage } from "./HomePage";
import { useLocale } from "./i18n";
import { Loading, LoadingBar } from "./Loading";
import { NotificationsDrawer } from "./NotificationsDrawer";
import { PermissionsProvider } from "./permissions";
import { isAnonPublicRoute, navigate, parseRoute, usePathname } from "./router";
import { StatusPage } from "./StatusPage";
import { Sunameri } from "./Sunameri";
import { glassSurface } from "./theme";
import { useRealtime } from "./useRealtime";

// 重い画面はルート単位で遅延読み込みし、初期バンドル (公開トップ) を軽くする。
// 各ページは named export なので default に畳んでから React.lazy に渡す。
// 公開トップの HomePage は初期バンドルに残す。
const DocsPage = lazy(() => import("./DocsPage").then((m) => ({ default: m.DocsPage })));
const GroupView = lazy(() => import("./GroupView").then((m) => ({ default: m.GroupView })));
const HomeHub = lazy(() => import("./HomeHub").then((m) => ({ default: m.HomeHub })));
const LegalPage = lazy(() => import("./LegalPage").then((m) => ({ default: m.LegalPage })));
const LoginPage = lazy(() => import("./LoginPage").then((m) => ({ default: m.LoginPage })));
const SignupPage = lazy(() => import("./SignupPage").then((m) => ({ default: m.SignupPage })));
const PreviewPage = lazy(() => import("./PreviewPage").then((m) => ({ default: m.PreviewPage })));
const PricingPage = lazy(() => import("./PricingPage").then((m) => ({ default: m.PricingPage })));

/**
 * 遅延チャンクの読み込み中は既存の Loading をフォールバックにする。
 * チャンク取得に失敗した場合は render 中に例外が投げられ、Suspense の外にある
 * main.tsx の ErrorBoundary がキャッチして復旧画面を表示する。
 */
function LazyPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<Loading />}>{children}</Suspense>;
}

/** ルートに対応する document.title の i18n キー。 */
const PAGE_TITLE_KEYS: Record<string, MessageKey> = {
  home: "page.title.home",
  login: "page.title.login",
  signup: "page.title.signup",
  docs: "page.title.docs",
  pricing: "page.title.pricing",
  preview: "page.title.preview",
  terms: "page.title.terms",
  privacy: "page.title.privacy",
  licenses: "page.title.licenses",
  groups: "page.title.groups",
  group: "page.title.groups",
  announcements: "page.title.home",
  notfound: "page.title.notFound",
};

type State =
  | { kind: "loading" }
  | { kind: "anon" }
  | { kind: "error" }
  | { kind: "user"; user: SessionUser };

export function App() {
  const pathname = usePathname();
  const route = parseRoute(pathname);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [version, setVersion] = useState(0);
  const [unread, setUnread] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const { locale, setLocale, t } = useLocale();
  // ログイン後の画面は日本語のみ。タイトルとヘッダーも表示言語に揃えて ja にする。
  const shellLocale = appShellLocale(locale, state.kind === "user");
  const shellT = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(shellLocale, key, vars);

  const load = useCallback(async () => {
    try {
      const { user } = await api<{ user: SessionUser }>("/me");
      // 手動選択が保存されていればブラウザ設定より優先する。
      const saved = parseLocale(user.locale);
      if (saved) setLocale(saved);
      setState({ kind: "user", user });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) clearCache();
      setState(error instanceof ApiError && error.status === 401 ? { kind: "anon" } : { kind: "error" });
    }
  }, [setLocale]);

  // 別アカウントの GET レスポンスを新しいセッションへ持ち越さない。
  const onAuthenticated = useCallback(() => {
    clearCache();
    void load();
  }, [load]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshUnread = useCallback(async () => {
    try {
      const data = await api<{ unread: number }>("/notifications");
      setUnread(data.unread);
    } catch {
      setUnread(0);
    }
  }, []);

  const user = state.kind === "user" ? state.user : null;
  const authenticated = !!user && user.emailVerified && user.status === "active" && !user.preview;

  // ルートごとに document.title を設定する (タブ・履歴・ブックマークでページを区別できるように)。
  useEffect(() => {
    const key = PAGE_TITLE_KEYS[route.name] ?? "page.title.home";
    document.title = `${shellT(key)} | ${PRODUCT_NAME}`;
  }, [route.name, shellLocale]);

  useEffect(() => {
    if (authenticated) void refreshUnread();
  }, [authenticated, refreshUnread, version]);

  useRealtime(() => setVersion((value) => value + 1), authenticated);

  // 未ログインは概要とプレビュー以外にアクセスできない。/home などは /login へ。
  // ただし notfound (未知のパス) は 404 画面を見せるため /login へ飛ばさない。
  useEffect(() => {
    if (state.kind === "anon" && !isAnonPublicRoute(route)) {
      navigate("/login");
    }
  }, [state, route.name]);

  // 招待リンク (?invite=) は新規登録画面のグループ招待コード欄で受ける。
  useEffect(() => {
    const invite = new URLSearchParams(window.location.search).get("invite");
    if (state.kind === "anon" && route.name === "home" && invite) {
      navigate(`/signup?invite=${encodeURIComponent(invite)}`);
    }
  }, [state.kind, route.name]);

  // ログイン済みは /home を軸にする (概要・ログイン・グループ一覧・メンバー一覧は /home に集約)。
  useEffect(() => {
    if (
      authenticated &&
      (route.name === "login" ||
        route.name === "signup" ||
        route.name === "home" ||
        route.name === "preview" ||
        route.name === "groups")
    ) {
      navigate("/home");
    }
  }, [authenticated, route.name]);

  async function logout() {
    await authClient.signOut();
    // 別アカウントで前のユーザーのデータが一瞬表示されないようにする。
    clearCache();
    navigate("/");
    await load();
  }

  if (state.kind === "loading") {
    return <Loading />;
  }

  if (state.kind === "error") {
    return (
      <Box sx={{ p: 4 }}>
        <Typography gutterBottom>{t("common.connectionFailed")}</Typography>
        <Button variant="outlined" onClick={() => void load()}>
          {t("common.retry")}
        </Button>
      </Box>
    );
  }

  // 料金ページはログイン状態に関係なく公開する。
  if (route.name === "pricing") {
    return (
      <LazyPage>
        <PricingPage />
      </LazyPage>
    );
  }

  if (state.kind === "anon") {
    if (route.name === "home") return <HomePage authenticated={false} />;
    if (route.name === "docs") {
      return (
        <LazyPage>
          <DocsPage authenticated={false} />
        </LazyPage>
      );
    }
    if (route.name === "preview") {
      return (
        <LazyPage>
          <PreviewPage />
        </LazyPage>
      );
    }
    if (route.name === "terms" || route.name === "privacy" || route.name === "licenses") {
      return (
        <LazyPage>
          <LegalPage doc={route.name} />
        </LazyPage>
      );
    }
    if (route.name === "signup") {
      return (
        <LazyPage>
          <SignupPage onAuthenticated={onAuthenticated} />
        </LazyPage>
      );
    }
    if (route.name === "notfound") return <NotFoundPage />;
    return (
      <LazyPage>
        <LoginPage onAuthenticated={onAuthenticated} />
      </LazyPage>
    );
  }

  const currentUser = state.user;
  // メール未確認・停止中・承認待ち (旧データ) はアプリを使わせず、状態画面に留める。
  if (!currentUser.emailVerified || currentUser.status !== "active") {
    return <StatusPage user={currentUser} onLogout={logout} onRefresh={load} />;
  }

  // 共有プレビュー用アカウントはオンボーディングさせない。
  if (currentUser.preview) {
    return (
      <LazyPage>
        <PreviewPage onLogout={logout} />
      </LazyPage>
    );
  }

  // ログイン状態に関係なく、規約・ポリシー・ライセンスは専用ページで表示する。
  if (route.name === "terms" || route.name === "privacy" || route.name === "licenses") {
    return (
      <LazyPage>
        <LegalPage doc={route.name} />
      </LazyPage>
    );
  }

  return (
    <AppShell
      user={currentUser}
      t={shellT}
      route={route}
      version={version}
      unread={unread}
      notificationsOpen={notificationsOpen}
      onOpenNotifications={() => setNotificationsOpen(true)}
      onCloseNotifications={() => setNotificationsOpen(false)}
      onChanged={() => setVersion((value) => value + 1)}
      onUnreadChange={() => void refreshUnread()}
      onUserChanged={(next) => setState({ kind: "user", user: next })}
      onLogout={logout}
    />
  );
}

/** 未知のパス用の 404 画面。ログイン前後で共通に使う。 */
function NotFoundPage() {
  const { t } = useLocale();
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 3 }}>
      <Box sx={{ textAlign: "center", maxWidth: 400 }}>
        <Typography variant="h4" component="h1" gutterBottom>
          {t("common.notFound")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, lineHeight: 1.7 }}>
          {t("common.notFoundDescription")}
        </Typography>
        <Stack direction="row" spacing={1.5} sx={{ justifyContent: "center" }}>
          <Button variant="contained" onClick={() => navigate("/")}>
            {t("common.backOverview")}
          </Button>
          <Button variant="outlined" onClick={() => navigate("/home")}>
            {t("common.goHome")}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}

function AppShell({
  user,
  t,
  route,
  version,
  unread,
  notificationsOpen,
  onOpenNotifications,
  onCloseNotifications,
  onChanged,
  onUnreadChange,
  onUserChanged,
  onLogout,
}: {
  user: SessionUser;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  route: ReturnType<typeof parseRoute>;
  version: number;
  unread: number;
  notificationsOpen: boolean;
  onOpenNotifications: () => void;
  onCloseNotifications: () => void;
  onChanged: () => void;
  onUnreadChange: () => void;
  onUserChanged: (user: SessionUser) => void;
  onLogout: () => void;
}) {
  const [accountMenu, setAccountMenu] = useState<HTMLElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const { mode, setMode } = useColorScheme();

  // ⌘K / Ctrl+K で横断検索を開く。入力中でも奪わないよう preventDefault する。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const modeKeys = {
    system: "nav.themeSystem",
    light: "nav.themeLight",
    dark: "nav.themeDark",
  } as const;

  let content;
  switch (route.name) {
    case "docs":
      content = <DocsPage authenticated />;
      break;
    case "group":
      content = (
        <GroupView
          key={route.id}
          groupId={route.id}
          role={user.role}
          userId={user.id}
          aiFeaturesEnabled={user.aiFeaturesEnabled ?? false}
          version={version}
          onChanged={onChanged}
        />
      );
      break;
    case "notfound":
      content = (
        <Box sx={{ textAlign: "center", py: 8 }}>
          <Typography variant="h5" component="h1" gutterBottom>
            {t("common.notFound")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {t("common.notFoundDescription")}
          </Typography>
          <Button variant="contained" onClick={() => navigate("/home")}>{t("common.goHome")}</Button>
        </Box>
      );
      break;
    default:
      content = <HomeHub user={user} version={version} onUserChanged={onUserChanged} />;
  }

  return (
    <>
      <Box
        component="header"
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          px: { xs: 1, md: 2 },
          pt: { xs: 1, md: 1.5 },
        }}
      >
        <LoadingBar />
        {/* 浮いているガラスのバー。壁紙を透かして屈折させる。 */}
        <Box
          sx={{
            ...glassSurface,
            borderRadius: "var(--oc-radius-control)",
            bgcolor: "background.paper",
            px: { xs: 1, md: 1.5 },
          }}
        >
          <Stack direction="row" sx={{ height: 56, alignItems: "center", gap: 1 }}>
            <Typography
              component="button"
              type="button"
              onClick={() => navigate("/home")}
              sx={{
                all: "unset",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                minHeight: 44,
                px: 1.5,
                fontSize: 18,
                fontWeight: 600,
                letterSpacing: "-0.04em",
                color: "text.primary",
              }}
            >
              {PRODUCT_NAME}
            </Typography>
            <Box sx={{ display: "flex", alignItems: "center" }}>
              <Sunameri />
            </Box>
            <Box sx={{ flexGrow: 1 }} />
            <Tooltip title={t("nav.search")}>
              <IconButton
                aria-label={t("nav.searchAria")}
                onClick={() => setSearchOpen(true)}
                sx={{ color: "text.secondary" }}
              >
                <SearchIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title={t("nav.docsAria")}>
              <IconButton
                aria-label={t("nav.docsAria")}
                onClick={() => navigate("/docs")}
                sx={{ color: "text.secondary" }}
              >
                <MenuBookOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <IconButton
              aria-label={t("nav.notifications")}
              onClick={onOpenNotifications}
              sx={{
                color: "text.secondary",
                "& .MuiBadge-badge": { top: 4, right: 4 },
              }}
            >
              <Badge badgeContent={unread} color="error" max={99}>
                <NotificationsIcon fontSize="small" />
              </Badge>
            </IconButton>
            <Box
              component="button"
              type="button"
              onClick={(event) => setAccountMenu((open) => (open ? null : event.currentTarget))}
              aria-haspopup="menu"
              aria-expanded={!!accountMenu}
              sx={{
                all: "unset",
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 1.5,
                py: 0.5,
                minHeight: 44,
                cursor: "pointer",
                borderRadius: "var(--oc-radius-control)",
                transition: "background-color 120ms ease",
                "&:hover": { bgcolor: "action.hover" },
                "&:focus-visible": {
                  outline: "2px solid",
                  outlineColor: "primary.main",
                  outlineOffset: 2,
                },
              }}
            >
              <Avatar
                sx={{
                  width: 28,
                  height: 28,
                  fontSize: 12,
                  fontWeight: 700,
                  bgcolor: "action.hover",
                  color: "text.primary",
                }}
              >
                {user.name.slice(0, 1).toUpperCase()}
              </Avatar>
              <Typography variant="body2" color="text.secondary" sx={{ display: { xs: "none", sm: "block" } }}>
                {user.name}
              </Typography>
            </Box>
            <Menu
              anchorEl={accountMenu}
              open={!!accountMenu}
              onClose={() => setAccountMenu(null)}
              anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
              transformOrigin={{ vertical: "top", horizontal: "right" }}
              slotProps={{ paper: { sx: { minWidth: 220 } } }}
            >
              {mode && (["system", "light", "dark"] as const).map((value) => (
                <MenuItem
                  key={value}
                  selected={mode === value}
                  onClick={() => {
                    setMode(value);
                    setAccountMenu(null);
                  }}
                >
                  <ListItemText>{t("nav.displayMode", { mode: t(modeKeys[value]) })}</ListItemText>
                </MenuItem>
              ))}
              <Box sx={{ height: 6 }} />
              <MenuItem
                onClick={() => {
                  setAccountMenu(null);
                  navigate("/docs");
                }}
              >
                <ListItemIcon>
                  <MenuBookOutlinedIcon fontSize="small" />
                </ListItemIcon>
                {t("nav.docs")}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setAccountMenu(null);
                  navigate("/terms");
                }}
              >
                <ListItemIcon>
                  <GavelOutlinedIcon fontSize="small" />
                </ListItemIcon>
                {t("home.footerTerms")}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setAccountMenu(null);
                  navigate("/privacy");
                }}
              >
                <ListItemIcon>
                  <PrivacyTipOutlinedIcon fontSize="small" />
                </ListItemIcon>
                {t("home.footerPrivacy")}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setAccountMenu(null);
                  onLogout();
                }}
              >
                <ListItemIcon>
                  <LogoutOutlinedIcon fontSize="small" />
                </ListItemIcon>
                {t("nav.logout")}
              </MenuItem>
            </Menu>
          </Stack>
        </Box>
      </Box>

      <Container
        maxWidth={false}
        sx={{
          px: { xs: 2, md: 4 },
          py: { xs: 3, sm: 3 },
          animation: "ocFadeUp 260ms cubic-bezier(0.22, 1, 0.36, 1) both",
        }}
        key={route.name === "group" ? `group-${route.id}` : route.name}
      >
        <PermissionsProvider groupId={route.name === "group" ? route.id : null} version={version}>
          <LazyPage>{content}</LazyPage>
        </PermissionsProvider>
      </Container>

      <CommandPalette
        open={searchOpen}
        user={user}
        onClose={() => setSearchOpen(false)}
      />

      <NotificationsDrawer
        open={notificationsOpen}
        onClose={onCloseNotifications}
        onChanged={onUnreadChange}
        version={version}
      />
    </>
  );
}
