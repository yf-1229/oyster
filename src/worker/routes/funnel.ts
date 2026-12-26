import { getCookie, setCookie } from "hono/cookie";
import { Hono } from "hono";
import { consumeAuthRateLimit } from "../auth-rate-limit";
import { getDb } from "../db/client";
import {
  FUNNEL_ANON_COOKIE,
  funnelSubjectFromCookie,
  recordFunnelEventSafe,
  scheduleFunnel,
} from "../funnel";
import type { App } from "../types";

/**
 * 未認証エンドポイントのレート制限。IP を主キーにしつつ匿名 id にも同じ窓で制限をかける。
 * 有効な匿名 cookie を毎回回転させても IP 側の制限に引っかかるため回避できない。
 * 上限は正規利用 (SPA 初回ロードは 1 ページ 1 回) と同一 NAT 配下の複数ユーザーを
 * 429 にしない水準にする: 匿名 id あたり 30 回 / 5 分、IP あたり 300 回 / 5 分。
 */
const SITE_VISIT_WINDOW_SECONDS = 300;
const SITE_VISIT_MAX = 30;
const SITE_VISIT_IP_MAX = 300;

export const funnelRoutes = new Hono<App>();

/**
 * SPA の初回ロード。短命の匿名 id だけを cookie に持ち、訪問を 1 段階だけ記録する。
 * ページビューの詳細や外部送信はしない。
 */
funnelRoutes.post("/site-visit", async (c) => {
  const existing = getCookie(c, FUNNEL_ANON_COOKIE);
  const subject = funnelSubjectFromCookie(existing) ?? crypto.randomUUID();
  if (subject !== existing) {
    setCookie(c, FUNNEL_ANON_COOKIE, subject, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 24,
      secure: c.env.BETTER_AUTH_URL.startsWith("https://"),
    });
  }

  // 未認証・レート制限なしだと cookie を回転させて funnel_events を水増しできるため、
  // D1 のレート制限を IP と匿名 id の両方にかける。どちらかが上限なら 429。
  // 同一訪問者の重複記録防止 (event_key, subject_id の一意制約) 自体は従来どおり機能する。
  const db = getDb(c.env.DB);
  const ip = c.req.header("cf-connecting-ip")?.trim() || "unknown";
  const limits = await Promise.all([
    consumeAuthRateLimit(
      db,
      `funnel:site-visit:ip:${ip}`,
      SITE_VISIT_WINDOW_SECONDS,
      SITE_VISIT_IP_MAX,
    ),
    consumeAuthRateLimit(db, `funnel:site-visit:anon:${subject}`, SITE_VISIT_WINDOW_SECONDS, SITE_VISIT_MAX),
  ]);
  const blocked = limits.find((limit) => !limit.allowed);
  if (blocked) {
    return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(blocked.retryAfter) });
  }

  scheduleFunnel(
    c,
    recordFunnelEventSafe(db, {
      eventKey: "site_visit",
      subjectId: subject,
      referrer: c.req.header("referer") ?? null,
    }),
  );
  return c.json({ ok: true });
});
