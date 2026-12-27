import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { dailySiteVisitSubjectId, FUNNEL_ANON_COOKIE } from "../src/worker/funnel";
import { funnelRoutes } from "../src/worker/routes/funnel";
import { newDatabase, TestD1 } from "./d1";

const TEST_SECRET = "test-better-auth-secret";

/**
 * funnel site-visit の結合テスト。トラッキング Cookie (oclabo_anon) は廃止済みで、
 * 新規発行されず、既存があれば失効される。重複排除は CF-Connecting-IP を日次 HMAC 化した
 * subject_id と (event_key, subject_id) 一意制約で行い、レート制限も IP のみで効かせる。
 */
function setup() {
  const raw = newDatabase();
  const app = new Hono();
  app.route("/funnel", funnelRoutes);
  const env = {
    DB: new TestD1(raw) as unknown as D1Database,
    BETTER_AUTH_URL: "http://localhost:5173",
    BETTER_AUTH_SECRET: TEST_SECRET,
  };
  const visit = (ip?: string, anonCookie?: string, referer?: string) => {
    const headers: Record<string, string> = {};
    if (ip) headers["cf-connecting-ip"] = ip;
    if (anonCookie) headers.cookie = `${FUNNEL_ANON_COOKIE}=${anonCookie}`;
    if (referer) headers.referer = referer;
    return app.request("/funnel/site-visit", { method: "POST", headers }, env);
  };
  const visitCount = () =>
    (raw.prepare('SELECT COUNT(*) AS "n" FROM "funnel_events" WHERE "event_key" = ?').get("site_visit") as { n: number }).n;
  const visitRows = () =>
    raw.prepare('SELECT "subject_id", "referrer" FROM "funnel_events" WHERE "event_key" = ?').all("site_visit") as {
      subject_id: string | null;
      referrer: string | null;
    }[];
  // 記録は scheduleFunnel 経由 (waitUntil 無しのテスト環境では非同期) なので少し待つ
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return { raw, visit, visitCount, visitRows, settle };
}

describe("funnel site-visit (トラッキング Cookie 廃止後)", () => {
  test("初回ロードは 200 で新規 anon cookie は発行されない", async () => {
    const { visit } = setup();
    const res = await visit("203.0.113.10");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).not.toMatch(new RegExp(`${FUNNEL_ANON_COOKIE}=[^;\\s]`));
  });

  test("既存の anon cookie は Max-Age=0 で失効され、属性は発行時と揃う", async () => {
    const { visit } = setup();
    const res = await visit("203.0.113.10", crypto.randomUUID());
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${FUNNEL_ANON_COOKIE}=;`);
    expect(setCookie).toMatch(/max-age=0/i);
    expect(setCookie).toMatch(/httponly/i);
    expect(setCookie).toMatch(/samesite=lax/i);
    expect(setCookie).toMatch(/path=\//i);
  });

  test("記録行は subject_id に日次ハッシュ、referrer は NULL (生 IP・リファラーを保存しない)", async () => {
    const { visit, visitRows, settle } = setup();
    await visit("203.0.113.10", crypto.randomUUID(), "https://example.com/from");
    await settle();
    const rows = visitRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].subject_id).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].subject_id).not.toContain("203.0.113.10");
    expect(rows[0].referrer).toBeNull();
  });

  test("同一 IP からの同一日の連続訪問は 1 回だけ数える (水増し防止)", async () => {
    const { visit, visitCount, settle } = setup();
    for (let i = 0; i < 5; i += 1) {
      expect((await visit("203.0.113.10")).status).toBe(200);
    }
    await settle();
    expect(visitCount()).toBe(1);
  });

  test("別 IP からの訪問は別々に数える", async () => {
    const { visit, visitCount, settle } = setup();
    await visit("203.0.113.10");
    await visit("198.51.100.8");
    await settle();
    expect(visitCount()).toBe(2);
  });

  test("CF-Connecting-IP が無いリクエストは記録しない (識別できないため水増し防止を優先)", async () => {
    const { visit, visitCount, settle } = setup();
    const res = await visit(undefined);
    expect(res.status).toBe(200);
    await settle();
    expect(visitCount()).toBe(0);
  });

  test("日次ハッシュは日付が変わると別の値になる (日をまたげば改めて数えられる)", async () => {
    const day1 = new Date("2026-01-15T03:00:00Z");
    const day2 = new Date("2026-01-16T03:00:00Z");
    const a1 = await dailySiteVisitSubjectId(TEST_SECRET, "203.0.113.10", day1);
    const a1again = await dailySiteVisitSubjectId(TEST_SECRET, "203.0.113.10", day1);
    const a2 = await dailySiteVisitSubjectId(TEST_SECRET, "203.0.113.10", day2);
    const b1 = await dailySiteVisitSubjectId(TEST_SECRET, "198.51.100.8", day1);
    expect(a1).toBe(a1again);
    expect(a1).not.toBe(a2);
    expect(a1).not.toBe(b1);
    expect(a1).toMatch(/^[0-9a-f]{64}$/);
  });

  test("同一 IP からの連続訪問は IP 制限 (300/5分) で 429 になる", async () => {
    const { visit } = setup();
    for (let i = 0; i < 300; i += 1) {
      expect((await visit("203.0.113.20", crypto.randomUUID())).status).toBe(200);
    }
    const limited = await visit("203.0.113.20", crypto.randomUUID());
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error: string }).error).toBe("rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  test("IP ごとにカウントは独立し、別 IP は 429 の影響を受けない", async () => {
    const { visit } = setup();
    for (let i = 0; i < 300; i += 1) {
      await visit("203.0.113.40", crypto.randomUUID());
    }
    expect((await visit("203.0.113.40", crypto.randomUUID())).status).toBe(429);
    expect((await visit("198.51.100.8", crypto.randomUUID())).status).toBe(200);
  });
});
