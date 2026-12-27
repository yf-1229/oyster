import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { FUNNEL_ANON_COOKIE } from "../src/worker/funnel";
import { funnelRoutes } from "../src/worker/routes/funnel";
import { newDatabase, TestD1 } from "./d1";

/**
 * funnel site-visit の結合テスト。トラッキング Cookie (oclabo_anon) は廃止済みで、
 * 新規発行されず、既存があれば失効される。記録は subject_id / referrer を NULL で
 * 行い、レート制限は IP のみで効かせる。
 */
function setup() {
  const raw = newDatabase();
  const app = new Hono();
  app.route("/funnel", funnelRoutes);
  const env = {
    DB: new TestD1(raw) as unknown as D1Database,
    BETTER_AUTH_URL: "http://localhost:5173",
  };
  const visit = (ip: string, anonCookie?: string, referer?: string) => {
    const headers: Record<string, string> = { "cf-connecting-ip": ip };
    if (anonCookie) headers.cookie = `${FUNNEL_ANON_COOKIE}=${anonCookie}`;
    if (referer) headers.referer = referer;
    return app.request("/funnel/site-visit", { method: "POST", headers }, env);
  };
  return { raw, visit };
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

  test("記録行の subject_id / referrer は NULL (リファラーを保存しない)", async () => {
    const { raw, visit } = setup();
    await visit("203.0.113.10", crypto.randomUUID(), "https://example.com/from");
    // 記録は scheduleFunnel 経由 (waitUntil 無しのテスト環境では非同期) なので少し待つ
    await new Promise((resolve) => setTimeout(resolve, 20));
    const row = raw
      .prepare('SELECT "subject_id", "referrer" FROM "funnel_events" WHERE "event_key" = ?')
      .get("site_visit") as { subject_id: unknown; referrer: unknown };
    expect(row.subject_id).toBeNull();
    expect(row.referrer).toBeNull();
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
