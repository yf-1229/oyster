import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { FUNNEL_ANON_COOKIE } from "../src/worker/funnel";
import { funnelRoutes } from "../src/worker/routes/funnel";
import { newDatabase, TestD1 } from "./d1";

/**
 * funnel site-visit のレート制限の結合テスト。
 * IP (cf-connecting-ip) と匿名 id の両方に制限がかかり、
 * 有効な匿名 cookie を回転させても IP 側で 429 になることを確認する。
 */
function setup() {
  const raw = newDatabase();
  const app = new Hono();
  app.route("/funnel", funnelRoutes);
  const env = {
    DB: new TestD1(raw) as unknown as D1Database,
    BETTER_AUTH_URL: "http://localhost:5173",
  };
  const visit = (ip: string, anonCookie?: string) => {
    const headers: Record<string, string> = { "cf-connecting-ip": ip };
    if (anonCookie) headers.cookie = `${FUNNEL_ANON_COOKIE}=${anonCookie}`;
    return app.request("/funnel/site-visit", { method: "POST", headers }, env);
  };
  return { raw, visit };
}

describe("funnel site-visit レート制限", () => {
  test("通常の初回ロードは 200 で匿名 cookie が発行される", async () => {
    const { visit } = setup();
    const res = await visit("203.0.113.10");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
    expect(res.headers.get("set-cookie")).toContain(`${FUNNEL_ANON_COOKIE}=`);
  });

  test("同じ匿名 id では上限 (30/5分) 超過で 429 になる", async () => {
    const { visit } = setup();
    const anon = crypto.randomUUID();
    for (let i = 0; i < 30; i += 1) {
      expect((await visit("203.0.113.10", anon)).status).toBe(200);
    }
    const limited = await visit("203.0.113.10", anon);
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error: string }).error).toBe("rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  test("匿名 cookie を毎回回転させても同一 IP なら 429 になる (IP 主キー)", async () => {
    const { visit } = setup();
    // 有効な形式の匿名 id を毎回作り直す (従来の回避策)。匿名 id ごとの制限は素通りする。
    for (let i = 0; i < 300; i += 1) {
      expect((await visit("203.0.113.20", crypto.randomUUID())).status).toBe(200);
    }
    const limited = await visit("203.0.113.20", crypto.randomUUID());
    expect(limited.status).toBe(429);
  });

  test("IP ごとにカウントは独立し、別 IP は 429 の影響を受けない", async () => {
    const { visit } = setup();
    for (let i = 0; i < 300; i += 1) {
      await visit("203.0.113.40", crypto.randomUUID());
    }
    expect((await visit("203.0.113.40", crypto.randomUUID())).status).toBe(429);
    // 別 IP からは同じ匿名 id を回転させなくても 1 回目なので通る
    expect((await visit("198.51.100.8", crypto.randomUUID())).status).toBe(200);
  });
});
