import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import {
  COST_LIMIT_CLAMP_MAX,
  COST_LIMIT_DEFAULTS,
  DAY_SECONDS,
  consumeAiRequest,
  consumeWeightedRateLimit,
  parseCostLimit,
  resolveCostLimits,
} from "../src/worker/cost-limits";
import { getDb } from "../src/worker/db/client";
import { newDatabase, TestD1 } from "./d1";

/**
 * コスト上限 (src/worker/cost-limits.ts) の単体テストと、
 * グループ作成上限・アップロード容量上限の結合テスト。
 * セッション解決は `x-test-user` で差し替え、それ以外 (権限・DB) は本物を通す。
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string };
  const resolve = (c: {
    req: { header: (name: string) => string | undefined };
    env: { TEST_USER?: (id: string) => TestUser | null };
    set: (key: string, value: unknown) => void;
  }) => c.env.TEST_USER?.(c.req.header("x-test-user") ?? "") ?? null;

  return {
    requireAccount: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      c.set("user", user);
      c.set("orgIds", null);
      await next();
    },
    requireUser: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      c.set("user", user);
      c.set("orgIds", null);
      await next();
    },
  };
});

import { fileRoutes } from "../src/worker/routes/files";
import { groupRoutes } from "../src/worker/routes/groups";
import type { SessionUser } from "../src/shared/tasks";

function database() {
  return getDb(new TestD1(newDatabase()) as unknown as D1Database);
}

describe("設定パース", () => {
  test("未設定・空・非数値・負数・小数は既定値に落ちる (fail-closed)", () => {
    expect(parseCostLimit(undefined, 100)).toBe(100);
    expect(parseCostLimit("", 100)).toBe(100);
    expect(parseCostLimit("  ", 100)).toBe(100);
    expect(parseCostLimit("abc", 100)).toBe(100);
    expect(parseCostLimit("-1", 100)).toBe(100);
    expect(parseCostLimit("1.5", 100)).toBe(100);
    expect(parseCostLimit("10", 100)).toBe(10);
  });

  test("0 はキルスイッチとして有効、巨大値はクランプする", () => {
    expect(parseCostLimit("0", 100)).toBe(0);
    expect(parseCostLimit("1000000000000", 100)).toBe(COST_LIMIT_CLAMP_MAX);
    expect(COST_LIMIT_CLAMP_MAX).toBe(1_000_000_000);
  });

  test("未設定の env は 6 設定とも既定値", () => {
    expect(resolveCostLimits({})).toEqual({ ...COST_LIMIT_DEFAULTS });
  });

  test("不正値だけ既定値に落ち、有効な値はそのまま使う", () => {
    const limits = resolveCostLimits({
      COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY: "abc",
      COST_LIMIT_GROUPS_PER_USER: "0",
      COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY: "1024",
    });
    expect(limits.aiRequestsPerUserPerDay).toBe(COST_LIMIT_DEFAULTS.aiRequestsPerUserPerDay);
    expect(limits.groupsPerUser).toBe(0);
    expect(limits.uploadBytesPerUserPerDay).toBe(1024);
    expect(limits.otpEmailsGlobalPerDay).toBe(COST_LIMIT_DEFAULTS.otpEmailsGlobalPerDay);
  });
});

describe("重み付き固定窓の消費", () => {
  test("上限ちょうとは許可、超過は拒否され窓の経過で回復する", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    expect((await consumeWeightedRateLimit(db, "k", DAY_SECONDS, 4, 2, now)).allowed).toBe(true);
    expect((await consumeWeightedRateLimit(db, "k", DAY_SECONDS, 4, 2, now + 1)).allowed).toBe(true);
    const over = await consumeWeightedRateLimit(db, "k", DAY_SECONDS, 4, 2, now + 2);
    expect(over.allowed).toBe(false);
    expect(over.count).toBe(6);
    expect(over.retryAfter).toBeGreaterThan(0);
    // 2 回目の許可で lastRequest が now+1 に伸びているので、窓が切れるのはそこから 24 時間後
    const reset = await consumeWeightedRateLimit(
      db,
      "k",
      DAY_SECONDS,
      4,
      2,
      now + DAY_SECONDS * 1000 + 2,
    );
    expect(reset).toMatchObject({ allowed: true, count: 2 });
  });

  test("超過後は窓が延びない (拒否が続いても lastRequest は変わらない)", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    await consumeWeightedRateLimit(db, "k", 300, 1, 1, now);
    const denied1 = await consumeWeightedRateLimit(db, "k", 300, 1, 1, now + 1000);
    const denied2 = await consumeWeightedRateLimit(db, "k", 300, 1, 1, now + 2000);
    expect(denied1.allowed).toBe(false);
    expect(denied2.allowed).toBe(false);
    expect(denied2.retryAfter).toBeLessThan(denied1.retryAfter);
    // 最初のリクエストから 300 秒経てば回復する (拒否で窓が延びていない)
    const recovered = await consumeWeightedRateLimit(db, "k", 300, 1, 1, now + 300_000);
    expect(recovered.allowed).toBe(true);
  });

  test("max=0 は常に拒否", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    const result = await consumeWeightedRateLimit(db, "k", DAY_SECONDS, 0, 1, now);
    expect(result.allowed).toBe(false);
    // 拒否時は lastRequest を伸ばさないため、後続を妨げない
    const again = await consumeWeightedRateLimit(db, "k", DAY_SECONDS, 5, 1, now);
    expect(again.allowed).toBe(true);
  });

  test("別キーは独立する", async () => {
    const db = database();
    const now = 1_700_000_000_000;
    await consumeWeightedRateLimit(db, "a", DAY_SECONDS, 1, 1, now);
    expect((await consumeWeightedRateLimit(db, "a", DAY_SECONDS, 1, 1, now)).allowed).toBe(false);
    expect((await consumeWeightedRateLimit(db, "b", DAY_SECONDS, 1, 1, now)).allowed).toBe(true);
  });
});

describe("AI リクエストのヘルパー", () => {
  test("ユーザー単位の超過で拒否される", async () => {
    const env = {
      DB: new TestD1(newDatabase()) as unknown as D1Database,
      COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY: "2",
      COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY: "100",
    };
    const now = 1_700_000_000_000;
    expect((await consumeAiRequest(env, "u1", 1, now)).allowed).toBe(true);
    expect((await consumeAiRequest(env, "u1", 1, now + 1)).allowed).toBe(true);
    const over = await consumeAiRequest(env, "u1", 1, now + 2);
    expect(over.allowed).toBe(false);
    // 別ユーザーは別カウンタなので通る
    expect((await consumeAiRequest(env, "u2", 1, now + 3)).allowed).toBe(true);
  });

  test("全体の超過で拒否される", async () => {
    const env = {
      DB: new TestD1(newDatabase()) as unknown as D1Database,
      COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY: "100",
      COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY: "2",
    };
    const now = 1_700_000_000_000;
    expect((await consumeAiRequest(env, "u1", 1, now)).allowed).toBe(true);
    expect((await consumeAiRequest(env, "u2", 1, now + 1)).allowed).toBe(true);
    const over = await consumeAiRequest(env, "u3", 1, now + 2);
    expect(over.allowed).toBe(false);
  });
});

const NOW = 1_700_000_000;

function setup(envExtra: Record<string, string> = {}) {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('manager', 'Manager', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('member', 'Member', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g10', '既存グループ', 'org-default', 1, 'GROUPCODE1', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g10', 'manager', 'active'), ('g10', 'member', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g10', 'manager', 'manage'), ('g10', 'member', 'edit');
  `);
  function userFor(id: string): SessionUser | null {
    const row = db
      .prepare(
        `SELECT "id", "name", "email", "role", "status", "email_verified" FROM "user" WHERE "id" = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      role: row.role === "owner" ? "owner" : "guest",
      status: row.status as SessionUser["status"],
      emailVerified: !!row.email_verified,
      aiEnabled: true,
      aiFeaturesEnabled: false,
      preview: false,
    };
  }
  const r2Puts: string[] = [];
  const app = new Hono();
  app.route("/groups", groupRoutes);
  app.route("/files", fileRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    // 本番はレート制限 binding。テストでは常に通す。
    GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
    UPLOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    FILES: {
      put: async (key: string) => {
        r2Puts.push(key);
      },
      get: async () => null,
    },
    ...envExtra,
  };
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void promise;
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const call = (method: string, path: string, user: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
      executionCtx,
    );
  const upload = (user: string, filename: string, text: string, contentType: string) => {
    const form = new FormData();
    form.set("file", new File([text], filename, { type: contentType }));
    form.set("groupId", "g10");
    return app.request(
      "/files",
      { method: "POST", headers: { "x-test-user": user }, body: form },
      env,
      executionCtx,
    );
  };
  return { db, call, upload, r2Puts };
}

describe("結合: グループ作成上限", () => {
  test("manage 所属が上限に達すると 429 group_limit_reached で作成できない", async () => {
    const { db, call } = setup({ COST_LIMIT_GROUPS_PER_USER: "1" });
    // manager は g10 で manage なので上限到達
    const res = await call("POST", "/groups", "manager", { name: "新しいグループ" });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("group_limit_reached");
    const groups = db.prepare(`SELECT COUNT(*) AS "n" FROM "groups"`).get() as { n: number };
    // マイグレーションが既定グループ g1 を seed 済みなので g10 と合わせて 2 件
    expect(Number(groups.n)).toBe(2);
    // 既存グループの利用 (一覧取得) は影響を受けない
    expect((await call("GET", "/groups", "manager")).status).toBe(200);
  });

  test("manage でなければ上限の対象外で作成できる", async () => {
    const { call } = setup({ COST_LIMIT_GROUPS_PER_USER: "1" });
    // member は g10 で edit なので manage 数 0、作成できる
    const res = await call("POST", "/groups", "member", { name: "メンバーのグループ" });
    expect(res.status).toBe(201);
  });

  test("上限 0 は全ての作成を止める", async () => {
    const { call } = setup({ COST_LIMIT_GROUPS_PER_USER: "0" });
    expect((await call("POST", "/groups", "member", { name: "x" })).status).toBe(429);
  });
});

describe("結合: アップロード容量上限", () => {
  test("超過すると 429 upload_quota_exceeded (Retry-After 付き) で R2 にも DB にも書かれない", async () => {
    const { db, upload, r2Puts } = setup({ COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY: "10" });
    const res = await upload("member", "memo.txt", "12345678901234567890", "text/plain");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("upload_quota_exceeded");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(r2Puts).toEqual([]);
    const rows = db.prepare(`SELECT COUNT(*) AS "n" FROM "attachments"`).get() as { n: number };
    expect(Number(rows.n)).toBe(0);
  });

  test("上限以内ならアップロードできる", async () => {
    const { upload, r2Puts } = setup({ COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY: "100" });
    const res = await upload("member", "memo.txt", "hello", "text/plain");
    expect(res.status).toBe(201);
    expect(r2Puts).toHaveLength(1);
  });

  test("文書 (POST /document) も本文バイト数で同じ上限を食う", async () => {
    const { call, r2Puts } = setup({ COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY: "5" });
    const res = await call("POST", "/files/document", "member", {
      groupId: "g10",
      filename: "doc",
      bodyMarkdown: "12345678",
    });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("upload_quota_exceeded");
    expect(r2Puts).toEqual([]);
  });

  test("空文書 (bodyMarkdown 省略=既定値で空文字列) でも 1 バイト消費で 201 になる", async () => {
    const { db, call, r2Puts } = setup({ COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY: "1" });
    const res = await call("POST", "/files/document", "member", {
      groupId: "g10",
      filename: "empty-doc",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { attachment: { id: string; size: number } };
    expect(body.attachment.size).toBe(0);
    expect(r2Puts).toHaveLength(1);
    // 1 バイト消費したので、上限 1 では次の文書は 429
    const over = await call("POST", "/files/document", "member", {
      groupId: "g10",
      filename: "doc2",
      bodyMarkdown: "x",
    });
    expect(over.status).toBe(429);
    const rows = db.prepare(`SELECT COUNT(*) AS "n" FROM "attachments"`).get() as { n: number };
    expect(Number(rows.n)).toBe(1);
  });
});
