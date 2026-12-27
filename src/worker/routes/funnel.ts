import { deleteCookie, getCookie } from "hono/cookie";
import { Hono } from "hono";
import { consumeAuthRateLimit } from "../auth-rate-limit";
import { getDb } from "../db/client";
import { FUNNEL_ANON_COOKIE, recordFunnelEventSafe, scheduleFunnel } from "../funnel";
import type { App } from "../types";

/**
 * 未認証エンドポイントのレート制限。IP を主キーにする。
 * 上限は正規利用 (SPA 初回ロードは 1 ページ 1 回) と同一 NAT 配下の複数ユーザーを
 * 429 にしない水準にする: IP あたり 300 回 / 5 分。
 * (かつては匿名 cookie ごとの制限もあったが、トラッキング Cookie 廃止で匿名 id を
 * 使わなくなったため IP のみ。IP 自体は funnel_events には保存せず、このレート制限
 * テーブルのキーとしてのみ短期に使う)
 */
const SITE_VISIT_WINDOW_SECONDS = 300;
const SITE_VISIT_IP_MAX = 300;

export const funnelRoutes = new Hono<App>();

/**
 * SPA の初回ロード。訪問を 1 段階だけ記録する。
 * トラッキング Cookie は使わないため、識別子 (subject_id) もリファラーも保存せず
 * 件数だけを記録する (重複排除は subject_id の一意制約に依存していたため効かなくなる。
 * 行自体は週次集計に必要なので残す)。既存の oclabo_anon Cookie があれば失効させる。
 */
funnelRoutes.post("/site-visit", async (c) => {
  const existing = getCookie(c, FUNNEL_ANON_COOKIE);
  if (existing !== undefined) {
    // 属性は発行時と揃えて確実に失効させる。
    deleteCookie(c, FUNNEL_ANON_COOKIE, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: c.env.BETTER_AUTH_URL.startsWith("https://"),
    });
  }

  // 未認証・レート制限なしだと funnel_events を水増しできるため、D1 のレート制限を
  // IP にかける。上限なら 429。
  const db = getDb(c.env.DB);
  const ip = c.req.header("cf-connecting-ip")?.trim() || "unknown";
  const limit = await consumeAuthRateLimit(
    db,
    `funnel:site-visit:ip:${ip}`,
    SITE_VISIT_WINDOW_SECONDS,
    SITE_VISIT_IP_MAX,
  );
  if (!limit.allowed) {
    return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
  }

  scheduleFunnel(
    c,
    recordFunnelEventSafe(db, {
      eventKey: "site_visit",
      subjectId: null,
      referrer: null,
    }),
  );
  return c.json({ ok: true });
});
