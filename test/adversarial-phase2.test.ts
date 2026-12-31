import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * フェーズ2 敵対的テスト (観点2: 入力検証・XSS・SQLi、観点5: 境界・不正入力・fail-closed)。
 * - 危険スキーム URL / 保存型 XSS っぽい本文の描画側エスケープ不変条件
 * - 検索・フィルタ・件数パラメータへの注入文字列
 * - 型混同・巨大入力・prototype pollution 系キー・不正 JSON・数値境界
 * - fail-closed (未認証 401、不正入力 400) とエラー応答への内部情報混入なし
 *
 * NOTE: テスト名・コメントには脆弱性の詳細・再現手順・生値を書かない。
 *ペイロードはすべて無害なマーカー文字列とする。
 */
// requireSession は実ワーカーの onError 検証で実物を使うため、
// requireAccount / requireUser だけをテストユーザー注入に差し替える。
vi.mock("../src/worker/middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/worker/middleware")>();
  type TestUser = { id: string; role: string };
  const resolve = (c: {
    req: { header: (name: string) => string | undefined };
    env: { TEST_USER?: (id: string) => TestUser | null };
    set: (key: string, value: unknown) => void;
  }) => c.env.TEST_USER?.(c.req.header("x-test-user") ?? "") ?? null;

  const attach = (c: never) => {
    const user = resolve(c);
    if (!user) return false;
    c.set("user", user);
    c.set("orgIds", c.env.TEST_ORG_IDS?.(user.id) ?? null);
    return true;
  };

  return {
    ...actual,
    requireAccount: async (c: never, next: () => Promise<void>) => {
      if (!attach(c)) return Response.json({ error: "unauthorized" }, { status: 401 });
      await next();
    },
    requireUser: async (c: never, next: () => Promise<void>) => {
      if (!attach(c)) return Response.json({ error: "unauthorized" }, { status: 401 });
      await next();
    },
  };
});

import worker from "../src/worker/index";
import { logRoutes } from "../src/worker/routes/logs";
import { taskRoutes } from "../src/worker/routes/tasks";
import { searchRoutes } from "../src/worker/routes/search";
import { historyRoutes } from "../src/worker/routes/history";
import { fileRoutes } from "../src/worker/routes/files";
import { goWithMeRoutes } from "../src/worker/routes/go-with-me";
import { tokenizeInline } from "../src/shared/inlinemarkdown";
import { meSettingsInput } from "../src/worker/validation";
import type { SessionUser } from "../src/shared/tasks";
import type { Bindings } from "../src/worker/types";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('mgr1', '管理者1', 'mgr1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('edt1', '編集者1', 'edt1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('edt2', '別グループ編集者', 'edt2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "name" = 'グループ1', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';
    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g2', 'グループ2', 'org-2', 1, 'CODE0000BB', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'mgr1', 'active'), ('g1', 'edt1', 'active'), ('g2', 'edt2', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'mgr1', 'manage'), ('g1', 'edt1', 'edit'), ('g2', 'edt2', 'edit');

    INSERT INTO "tasks"
      ("id", "title", "status", "priority", "position", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES
      ('t1', 'test-打ち合わせg1', 'todo', 'medium', 0, 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW}),
      ('t2', 'test-機密g2', 'todo', 'medium', 0, 'g2', 'org-2', 'edt2', ${NOW}, ${NOW});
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
  function orgIdsFor(userId: string): string[] {
    const rows = db
      .prepare(
        `SELECT DISTINCT g."org_id" AS "orgId" FROM "group_members" gm
         JOIN "groups" g ON g."id" = gm."group_id"
         WHERE gm."user_id" = ? AND gm."status" = 'active'`,
      )
      .all(userId) as Array<{ orgId: string }>;
    return rows.map((row) => row.orgId);
  }

  const filesStore = new Map<string, Uint8Array>();
  const FILES = {
    put: vi.fn(async (key: string, value: unknown) => {
      const bytes =
        value instanceof ReadableStream
          ? new Uint8Array(await new Response(value).arrayBuffer())
          : (value as Uint8Array);
      filesStore.set(key, bytes);
    }),
    get: vi.fn(async (key: string) => {
      const bytes = filesStore.get(key);
      if (!bytes) return null;
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    }),
  };

  const app = new Hono();
  app.route("/logs", logRoutes);
  app.route("/tasks", taskRoutes);
  app.route("/search", searchRoutes);
  app.route("/history", historyRoutes);
  app.route("/files", fileRoutes);
  app.route("/go-with-me", goWithMeRoutes);

  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    BETTER_AUTH_URL: "https://oclabo.test",
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
    FILES,
    UPLOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
  } as unknown as Bindings;

  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void Promise.resolve(promise).catch(() => undefined);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;

  const call = (path: string, user: string | null, body?: unknown, method = "GET") =>
    app.request(
      path,
      {
        method,
        headers: {
          ...(user ? { "x-test-user": user } : {}),
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
      executionCtx,
    );

  /** 不正 JSON をそのまま送るための生ボディ版。 */
  const rawCall = (path: string, user: string | null, raw: string, method = "POST") =>
    app.request(
      path,
      {
        method,
        headers: {
          ...(user ? { "x-test-user": user } : {}),
          "content-type": "application/json",
        },
        body: raw,
      },
      env,
      executionCtx,
    );

  return { db, call, rawCall, env };
}

/** エラー応答に内部情報 (スタック・SQL・ファイルパス) が混入していないか。echo は応答に反映される入力値 (除去してから検査)。 */
function expectNoInternalLeak(bodyText: string, echo?: string) {
  const text = echo === undefined ? bodyText : bodyText.split(echo).join("");
  expect(text).not.toMatch(/stack/i);
  expect(text).not.toMatch(/src\/worker/);
  // SQL キーワードは「次の語がある」SQL 文の形のみ検出する (整形メッセージの英単語と区別)。
  expect(text).not.toMatch(/\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\s+\S/i);
  expect(text).not.toMatch(/at\s+[A-Za-z_$][\w$]*\s*\(/);
}

// ---------------------------------------------------------------------------
// 観点2: XSS・危険スキーム・描画エスケープ
// ---------------------------------------------------------------------------

describe("観点2: インライン記法の危険スキームリンクはリンク化されない", () => {
  test("危険スキーム・大文字小文字混在・制御文字入りは link トークンにならない", () => {
    const payloads = [
      "[test-link](javascript:void 0)",
      "[test-link](JaVaScRiPt:void 0)",
      "[test-link](data:text/plain,test)",
      "[test-link](vbscript:test)",
      "[test-link](file:///etc/hosts)",
      "[test-link](java\tscript:test)",
    ];
    for (const payload of payloads) {
      const tokens = tokenizeInline(payload);
      expect(tokens.some((token) => token.type === "link"), payload).toBe(false);
      expect(tokens.map((token) => token.text).join("")).toBe(payload);
    }
  });

  test("http/https のリンクだけが link トークンになる", () => {
    const tokens = tokenizeInline("[test-link](https://example.com/a?b=1)");
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ type: "link", url: "https://example.com/a?b=1" });
  });
});

describe("観点2: 保存時の危険スキーム URL 拒否 (API)", () => {
  test("議事録の外部リンクに危険スキーム・私設ホストは保存できない", async () => {
    const { call } = setup();
    const base = { title: "test-議事録", heldAt: "2026-12-30", groupId: "g1" };
    for (const url of [
      "javascript:void 0",
      "data:text/html,test",
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data",
      "http://localhost:8080/",
      "https://user:pass@example.com/",
    ]) {
      const res = await call("/logs/minutes", "edt1", { ...base, url }, "POST");
      expect(res.status, url).toBe(400);
      expectNoInternalLeak(await res.text());
    }
    const ok = await call("/logs/minutes", "edt1", { ...base, url: "https://example.com/doc" }, "POST");
    expect(ok.status).toBeLessThan(300);
  });

  test("共有リンク (ファイル) に危険スキームは保存できない", async () => {
    const { call } = setup();
    const base = { title: "test-リンク", groupId: "g1" };
    for (const url of ["javascript:void 0", "data:text/html,test", "http://192.168.0.10/"]) {
      const res = await call("/files/link", "edt1", { ...base, url }, "POST");
      expect(res.status, url).toBe(400);
      expectNoInternalLeak(await res.text());
    }
    const ok = await call("/files/link", "edt1", { ...base, url: "https://example.com/" }, "POST");
    expect(ok.status).toBeLessThan(300);
  });

  test("HTML/スクリプト記法を含む本文は保存できるが描画側ではリンク・HTML にならない", async () => {
    const { call } = setup();
    const body = '# test-見出し\n<script>void 0</script>\n[test-xss](javascript:void 0)\nhttps://example.com/plain';
    const created = await call(
      "/logs/minutes",
      "edt1",
      { title: "test-本文XSS耐性", heldAt: "2026-12-30", bodyMarkdown: body, groupId: "g1" },
      "POST",
    );
    expect(created.status).toBeLessThan(300);

    const list = await call("/logs/minutes?groupId=g1", "edt1");
    const minutes = (await list.json()) as { minutes: Array<{ bodyMarkdown: string }> };
    const stored = minutes.minutes.find((minute) => minute.bodyMarkdown === body);
    expect(stored).toBeDefined();

    // 描画に使う純粋関数では、危険スキームのリンクのみ link にならず text のまま。
    const lines = body.split("\n");
    for (const line of lines) {
      for (const token of tokenizeInline(line)) {
        if (token.type === "link") expect(token.url).toMatch(/^https?:\/\//);
      }
    }
  });
});

describe("観点2: 検索・フィルタ引数への注入文字列", () => {
  test("検索 q の注入文字列で他グループのデータは漏れず、エラーも出ない", async () => {
    const { call } = setup();
    const payloads = [
      "%' OR 1=1 --",
      "' OR '1'='1",
      "'; DROP TABLE tasks;--",
      "%",
      "_",
      "機密%' OR '1'='1",
      "\\",
      "test-機密g2",
    ];
    for (const q of payloads) {
      const res = await call(`/search?q=${encodeURIComponent(q)}`, "edt1");
      expect(res.status, q).toBe(200);
      const body = (await res.json()) as { results: Array<{ title: string; groupId: string | null }> };
      for (const result of body.results) {
        expect(result.groupId).toBe("g1");
        expect(result.title).not.toContain("g2");
      }
      // query フィールドに入力がエコーされるため、それを除いてから内部情報混入を検査する。
      expectNoInternalLeak(JSON.stringify(body), q);
    }
  });

  test("検索 q は 100 文字まで。101 文字は 400", async () => {
    const { call } = setup();
    expect((await call(`/search?q=${"a".repeat(100)}`, "edt1")).status).toBe(200);
    const res = await call(`/search?q=${"a".repeat(101)}`, "edt1");
    expect(res.status).toBe(400);
    expectNoInternalLeak(await res.text());
  });

  test("議事録一覧の q / from / to / eventId への注入文字列はスコープ内でのみ評価される", async () => {
    const { call } = setup();
    for (const q of ["%' OR 1=1 --", "%", "' OR title LIKE '%"]) {
      const res = await call(`/logs/minutes?groupId=g1&q=${encodeURIComponent(q)}`, "edt1");
      expect(res.status, q).toBe(200);
      const body = (await res.json()) as { minutes: Array<{ groupId: string }> };
      for (const minute of body.minutes) expect(minute.groupId).toBe("g1");
    }
    const res = await call(
      `/logs/minutes?groupId=g1&from=${encodeURIComponent("2026-01-01' OR 1=1 --")}&to=${encodeURIComponent("2099-12-31\"; DROP TABLE minutes;--")}&eventId=${encodeURIComponent("x' OR 1=1 --")}`,
      "edt1",
    );
    expect(res.status).toBe(200);
    expectNoInternalLeak(await res.text());
  });

  test("履歴の件数パラメータへの注入・負数・0・巨大値・小数はクランプされる", async () => {
    const { call } = setup();
    for (const limit of ["1 OR 1=1", "-5", "0", "1e9", "3.9", "abc", "", "99999999999999999999999"]) {
      const res = await call(`/history?groupId=g1&limit=${encodeURIComponent(limit)}`, "mgr1");
      expect(res.status, limit).toBe(200);
      const body = (await res.json()) as { logs?: unknown[] };
      expect(Array.isArray(body.logs)).toBe(true);
      expect(body.logs!.length).toBeLessThanOrEqual(200);
      expectNoInternalLeak(JSON.stringify(body));
    }
  });
});

// ---------------------------------------------------------------------------
// 観点5: 型混同・不正 JSON・prototype pollution・巨大入力・fail-closed
// ---------------------------------------------------------------------------

describe("観点5: 不正 JSON・型混同は 400 (fail-closed) であり内部情報を返さない", () => {
  test("壊れた JSON・配列・文字列・null のボディは 400", async () => {
    const { rawCall } = setup();
    for (const raw of ["{not json", "[1,2,3]", '"just a string"', "null", ""]) {
      const res = await rawCall("/tasks", "edt1", raw);
      expect(res.status, raw).toBe(400);
      expectNoInternalLeak(await res.text());
    }
  });

  test("フィールドの型混同 (数値・配列・オブジェクト・不正な日付・不正な enum) は 400", async () => {
    const { call } = setup();
    const badBodies: unknown[] = [
      { title: 123, groupId: "g1" },
      { title: ["a"], groupId: "g1" },
      { title: "t", groupId: { nested: true } },
      { title: "t", groupId: "g1", labels: "not-array" },
      { title: "t", groupId: "g1", priority: "super-urgent" },
      { title: "t", groupId: "g1", dueDate: "2026-13-45T99:99" },
      { title: "t", groupId: "g1", dueDate: "not-a-date" },
      { title: "t", groupId: "g1", pinned: "yes" },
      { title: "t", groupId: "g1", assigneeIds: "mgr1" },
      { title: null, groupId: "g1" },
    ];
    for (const body of badBodies) {
      const res = await call("/tasks", "edt1", body, "POST");
      expect(res.status, JSON.stringify(body)).toBe(400);
      expectNoInternalLeak(await res.text());
    }
    // 行が増えていないこと (意図しない成功でないこと)
    const list = await call("/tasks?groupId=g1", "edt1");
    const tasks = (await list.json()) as { tasks: unknown[] };
    expect(tasks.tasks).toHaveLength(1);
  });

  test("prototype pollution 系キーを含むボディは拒否され、プロトタイプも汚染されない", async () => {
    const { call } = setup();
    const res = await call(
      "/tasks",
      "edt1",
      {
        title: "test-汚染耐性",
        groupId: "g1",
        __proto__: { polluted: true },
        constructor: { prototype: { polluted: true } },
      },
      "POST",
    );
    expect(res.status).toBe(400);
    expectNoInternalLeak(await res.text());
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("空の PATCH は 400 (no fields to update)", async () => {
    const { call } = setup();
    const res = await call("/tasks/t1", "edt1", {}, "PATCH");
    expect(res.status).toBe(400);
    expectNoInternalLeak(await res.text());
  });
});

describe("観点5: 巨大入力・文字数境界", () => {
  test("タイトルは 200 文字まで、201 文字は 400", async () => {
    const { call } = setup();
    const ok = await call("/tasks", "edt1", { title: "t".repeat(200), groupId: "g1" }, "POST");
    expect(ok.status).toBeLessThan(300);
    const ng = await call("/tasks", "edt1", { title: "t".repeat(201), groupId: "g1" }, "POST");
    expect(ng.status).toBe(400);
    expectNoInternalLeak(await ng.text());
  });

  test("議事録本文は上限超過で 400、上限ちょうとは保存できる", async () => {
    const { call } = setup();
    const maxBody = "あ".repeat(200_000);
    const ok = await call(
      "/logs/minutes",
      "edt1",
      { title: "test-上限ちょうど", heldAt: "2026-12-30", bodyMarkdown: maxBody, groupId: "g1" },
      "POST",
    );
    expect(ok.status).toBeLessThan(300);
    const ng = await call(
      "/logs/minutes",
      "edt1",
      { title: "test-上限超過", heldAt: "2026-12-30", bodyMarkdown: `${maxBody}あ`, groupId: "g1" },
      "POST",
    );
    expect(ng.status).toBe(400);
    expectNoInternalLeak(await ng.text());
  });
});

describe("観点5: 数値境界 (負数・0・巨大値・小数・文字列数値)", () => {
  test("go-with-me 検索の limit は整数 1..50 のみ受け付ける", async () => {
    const { call } = setup();
    const base = { query: "test", groupId: "g1" };
    for (const limit of [0, -1, 51, 1.5, "20", Number.MAX_SAFE_INTEGER + 1]) {
      const res = await call("/go-with-me/search", "edt1", { ...base, limit }, "POST");
      expect(res.status, String(limit)).toBe(400);
      expectNoInternalLeak(await res.text());
    }
    for (const limit of [1, 50]) {
      const res = await call("/go-with-me/search", "edt1", { ...base, limit }, "POST");
      expect(res.status, String(limit)).toBeLessThan(300);
    }
  });

  test("マイ設定の digestHour / digestWeekday は範囲外を拒否する", () => {
    for (const hour of [-1, 24, 2.5, "12"]) {
      expect(meSettingsInput.safeParse({ digestHour: hour }).success, String(hour)).toBe(false);
    }
    expect(meSettingsInput.safeParse({ digestHour: 0 }).success).toBe(true);
    expect(meSettingsInput.safeParse({ digestHour: 23 }).success).toBe(true);
    expect(meSettingsInput.safeParse({ digestWeekday: 7 }).success).toBe(false);
    expect(meSettingsInput.safeParse({ digestWeekday: 6 }).success).toBe(true);
    expect(meSettingsInput.safeParse({ locale: "fr" }).success).toBe(false);
    expect(meSettingsInput.safeParse({}).success).toBe(false);
  });
});

describe("観点5: fail-closed (未認証は全ルート 401)", () => {
  test("x-test-user なしのリクエストは読み書きとも 401", async () => {
    const { call } = setup();
    expect((await call("/tasks?groupId=g1", null)).status).toBe(401);
    expect((await call("/search?q=test", null)).status).toBe(401);
    expect((await call("/logs/minutes?groupId=g1", null)).status).toBe(401);
    expect((await call("/history?groupId=g1", null)).status).toBe(401);
    expect((await call("/files?groupId=g1", null)).status).toBe(401);
    expect((await call("/tasks", null, { title: "t", groupId: "g1" }, "POST")).status).toBe(401);
    expect((await call("/logs/minutes", null, { title: "t", heldAt: "2026-12-30", groupId: "g1" }, "POST")).status).toBe(
      401,
    );
  });
});

describe("観点5: パス風・注入風の ID パラメータは fail-closed で内部情報を返さない", () => {
  test("ファイル詳細・ダウンロードの id に細工した文字列を入れても 404", async () => {
    const { call } = setup();
    for (const rawId of ["../../etc", "a'b OR 1=1 --", "..\\..\\secret", "id' UNION SELECT 1 --"]) {
      const id = encodeURIComponent(rawId);
      const detail = await call(`/files/${id}`, "edt1");
      expect(detail.status, rawId).toBe(404);
      expectNoInternalLeak(await detail.text());
      const download = await call(`/files/${id}/download`, "edt1");
      expect(download.status, rawId).toBe(404);
      expectNoInternalLeak(await download.text());
    }
  });
});

describe("観点5: 500 エラー応答に内部情報 (スタック・例外メッセージ) が混入しない", () => {
  test("実ワーカーの onError は汎用エラーのみ返す", async () => {
    const sensitive = "test-sensitive-internal-detail-marker";
    const throwingDb = {
      prepare: () => {
        throw new Error(sensitive);
      },
    };
    const env = {
      DB: throwingDb as unknown as D1Database,
      BETTER_AUTH_URL: "https://oclabo.test",
      BETTER_AUTH_SECRET: "x".repeat(32),
      GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
      UPLOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    } as unknown as Bindings;
    const ctx = {
      waitUntil: (promise: Promise<unknown>) => {
        void Promise.resolve(promise).catch(() => undefined);
      },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    // 認証より先に DB を触る公開ルートで例外を起こし、onError の応答だけを観測する。
    const res = await worker.fetch(
      new Request("https://oclabo.test/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "sign-in", email: "test@example.com" }),
      }),
      env,
      ctx,
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toContain(sensitive);
    expectNoInternalLeak(text);
  });
});
