import { useEffect, useState } from "react";

/** Minimal history-based router; the Worker serves index.html for every path. */
export function usePathname() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return pathname;
}

export function navigate(to: string) {
  // クエリだけが違う移動 (検索結果のディープリンクなど) も反映する。
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === to) return;
  window.history.pushState(null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export type Route =
  | { name: "home" }
  | { name: "login" }
  | { name: "signup" }
  | { name: "announcements" }
  | { name: "groups" }
  | { name: "group"; id: string }
  | { name: "preview" }
  | { name: "docs" }
  | { name: "pricing" }
  | { name: "terms" }
  | { name: "privacy" }
  | { name: "licenses" }
  | { name: "notfound" };

export function parseRoute(pathname: string): Route {
  if (pathname === "/" || pathname === "") return { name: "home" };
  if (pathname === "/login") return { name: "login" };
  if (pathname === "/signup") return { name: "signup" };
  // 旧タブ / 旧管理画面の URL はホーム扱いにする。
  if (pathname === "/home" || pathname === "/members" || pathname === "/admin") {
    return { name: "announcements" };
  }
  if (pathname === "/preview") return { name: "preview" };
  if (pathname === "/docs") return { name: "docs" };
  if (pathname === "/pricing" || pathname === "/pricing/") return { name: "pricing" };
  if (pathname === "/terms") return { name: "terms" };
  if (pathname === "/privacy") return { name: "privacy" };
  if (pathname === "/licenses") return { name: "licenses" };
  if (pathname === "/groups") return { name: "groups" };
  const match = pathname.match(/^\/groups\/([^/]+)\/?$/);
  if (match?.[1]) return { name: "group", id: decodeURIComponent(match[1]) };
  return { name: "notfound" };
}

/**
 * 未ログインでも /login へリダイレクトせずそのまま見せるルート。
 * notfound (未知のパス) を含めるのがポイントで、404 画面を見せるために飛ばさない。
 */
const ANON_PUBLIC_ROUTES: ReadonlySet<Route["name"]> = new Set([
  "home",
  "preview",
  "pricing",
  "terms",
  "privacy",
  "licenses",
  "login",
  "signup",
  "docs",
  "notfound",
]);

export function isAnonPublicRoute(route: Route): boolean {
  return ANON_PUBLIC_ROUTES.has(route.name);
}
