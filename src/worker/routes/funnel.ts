import { deleteCookie, getCookie } from "hono/cookie";
import { Hono } from "hono";
import { consumeAuthRateLimit } from "../auth-rate-limit";
import { getDb } from "../db/client";
import {
  dailySiteVisitSubjectId,
  FUNNEL_ANON_COOKIE,
  recordFunnelEventSafe,
  scheduleFunnel,
} from "../funnel";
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
 * トラッキング Cookie は使わない。重複排除 (水増し防止) のため、CF-Connecting-IP を
 * BETTER_AUTH_SECRET と JST 日付で HMAC 化した日次識別子を subject_id に入れ、
 * (event_key, subject_id) の一意制約で同一 IP・同一日は 1 回だけ数える。
 * 日が変わればハッシュも変わるため改めて数え、生 IP は保存しない。
 * IP が取れない場合 (CF 経由でない等) は識別できないため記録しない。
 * 既存の oclabo_anon Cookie があれば失効させる。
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
  // IP は Cloudflare が付ける CF-Connecting-IP のみを使う。X-Forwarded-For 等は
  // クライアントが偽装できるため信用しない。
  const db = getDb(c.env.DB);
  const ip = c.req.header("cf-connecting-ip")?.trim();
  const limit = await consumeAuthRateLimit(
    db,
    `funnel:site-visit:ip:${ip || "unknown"}`,
    SITE_VISIT_WINDOW_SECONDS,
    SITE_VISIT_IP_MAX,
  );
  if (!limit.allowed) {
    return c.json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
  }

  // IP が取れない場合は識別子を作れないため訪問を記録しない (水増し防止を優先)。
  if (ip) {
    scheduleFunnel(
      c,
      dailySiteVisitSubjectId(c.env.BETTER_AUTH_SECRET, ip).then((subjectId) =>
        recordFunnelEventSafe(db, {
          eventKey: "site_visit",
          subjectId,
          referrer: null,
        }),
      ),
    );
  }
  return c.json({ ok: true });
});
