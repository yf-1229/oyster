import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * POST /api/logs/minutes/:id/extract (Issue #56) の権限テスト。
 * LLM (Workers AI) は env.AI.run のモックで差し替え、実 LLM は呼ばない。
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string; aiFeaturesEnabled: boolean };
  const resolve = (c: {
    req: { header: (name: string) => string | undefined };
    env: { TEST_USER?: (id: string) => TestUser | null };
    set: (key: string, value: unknown) => void;
  }) => c.env.TEST_USER?.(c.req.header("x-test-user") ?? "") ?? null;

  const attach = (c: never) => {
    const user = resolve(c);
    if (!user) return false;
    c.set("user", user);
    const orgIds = c.env.TEST_ORG_IDS?.(user.id) ?? null;
    c.set("orgIds", orgIds);
    return true;
  };

  return {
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

import { logRoutes } from "../src/worker/routes/logs";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

const MINUTE_BODY = [
  "次期プランを決定した",
  "山田さんが資料を準備する (3月5日までに)",
].join("\n");

type ClefRequestBody = {
  state?: { lines?: Array<{ id: string; text: string }> };
};

/** clef の分類を模倣するモック。行の文字列から決定/タスクのスコアを返す。 */
function aiMock(calls: { count: number; lastBody?: ClefRequestBody }) {
  return {
    run: async (_model: string, request: ClefRequestBody) => {
      calls.count += 1;
      calls.lastBody = request;
      const answers: Record<string, { noul: number }> = {};
      for (const line of request.state?.lines ?? []) {
        answers[`${line.id}_d`] = { noul: line.text.includes("決定") ? 0.95 : 0.05 };
        answers[`${line.id}_t`] = { noul: line.text.includes("準備") ? 0.9 : 0.05 };
      }
      return { answers };
    },
  };
}

function setup(options: { ai?: "ok" | "fail" } = {}) {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('editor', 'Editor', 'editor@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('viewer', 'Viewer', 'viewer@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('noai', 'NoAi', 'noai@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('yamada', '山田', 'yamada@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('sibling', 'Sibling', 'sibling@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('outsider', 'Outsider', 'outsider@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES
      ('g2', '同じ組織の別グループ', 'org-default', 1, 'GROUPCODE2', ${NOW}, ${NOW}),
      ('g3', '別組織のグループ', 'org-other', 2, 'OTHERCODE1', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'editor', 'active'), ('g1', 'viewer', 'active'), ('g1', 'noai', 'active'),
      ('g1', 'yamada', 'active'),
      ('g2', 'sibling', 'active'),
      ('g3', 'outsider', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES
      ('g1', 'editor', 'edit'), ('g1', 'viewer', 'view'), ('g1', 'noai', 'edit'),
      ('g2', 'sibling', 'edit'),
      ('g3', 'outsider', 'edit');

    INSERT INTO "minutes"
      ("id", "title", "held_at", "body_markdown", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES
      ('m1', '定例ミーティング', '2026-12-26', '${MINUTE_BODY.replace(/'/g, "''")}', 'g1', 'org-default', 'editor', ${NOW}, ${NOW}),
      ('m2', '別組織の議事録', '2026-12-26', '決定した', 'g3', 'org-other', 'outsider', ${NOW}, ${NOW});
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
      aiFeaturesEnabled: id !== "noai",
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

  const calls = { count: 0, lastBody: undefined as ClefRequestBody | undefined };
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
    AI:
      options.ai === "fail"
        ? {
            run: async () => {
              calls.count += 1;
              throw new Error("clef_unavailable");
            },
          }
        : aiMock(calls),
  };
  const app = new Hono();
  app.route("/api/logs", logRoutes);
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void promise;
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const call = (path: string, user: string, method = "POST") =>
    app.request(
      path,
      { method, headers: { "x-test-user": user, "content-type": "application/json" } },
      env,
      executionCtx,
    );
  return { db, call, calls };
}

describe("POST /api/logs/minutes/:id/extract の権限", () => {
  test("閲覧のみ (view) のメンバーは 403", async () => {
    const { call, calls } = setup();
    const response = await call("/api/logs/minutes/m1/extract", "viewer");
    expect(response.status).toBe(403);
    expect(calls.count).toBe(0);
  });

  test("他グループ (同じ組織) のメンバーは 403", async () => {
    const { call, calls } = setup();
    const response = await call("/api/logs/minutes/m1/extract", "sibling");
    expect(response.status).toBe(403);
    expect(calls.count).toBe(0);
  });

  test("別組織の議事録は 404 (存在自体を漏らさない)", async () => {
    const { call, calls } = setup();
    const response = await call("/api/logs/minutes/m2/extract", "editor");
    expect(response.status).toBe(404);
    expect(calls.count).toBe(0);
  });

  test("未所属ユーザーは 401", async () => {
    const { call } = setup();
    const response = await call("/api/logs/minutes/m1/extract", "nobody");
    expect(response.status).toBe(401);
  });
});

describe("POST /api/logs/minutes/:id/extract の抽出動作 (LLM モック)", () => {
  test("edit メンバーはモックした clef の分類から候補を受け取る", async () => {
    const { call, calls } = setup();
    const response = await call("/api/logs/minutes/m1/extract", "editor");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(1);

    const body = (await response.json()) as {
      minuteId: string;
      groupId: string;
      source: string;
      decisions: Array<{ title: string }>;
      tasks: Array<{ title: string; assigneeIds: string[]; dueDate: string | null }>;
    };
    expect(body.minuteId).toBe("m1");
    expect(body.groupId).toBe("g1");
    expect(body.source).toBe("ai");
    expect(body.decisions.map((d) => d.title)).toEqual(["次期プランを決定した"]);
    expect(body.tasks).toEqual([
      {
        title: "山田さんが資料を準備する (3月5日までに)",
        description: "山田さんが資料を準備する (3月5日までに)",
        assigneeIds: ["yamada"],
        dueDate: "2027-03-05",
      },
    ]);

    // 実 LLM ではなくモックへのリクエストだったこと (行ごとの質問キー) を確認
    const lineIds = (calls.lastBody?.state?.lines ?? []).map((line) => line.id);
    expect(lineIds.length).toBeGreaterThan(0);
    expect(calls.lastBody).toBeTruthy();
  });

  test("aiFeaturesEnabled=false のユーザーは本文を外部に送らずキーワード候補を返す (ラベリングの aiEnabled=true は維持)", async () => {
    const { call, calls } = setup();
    const response = await call("/api/logs/minutes/m1/extract", "noai");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(0);
    const body = (await response.json()) as { source: string; decisions: unknown[]; tasks: unknown[] };
    expect(body.source).toBe("keyword");
    expect(body.decisions).toHaveLength(1);
    expect(body.tasks).toHaveLength(1);
  });

  test("LLM が失敗してもキーワード候補にフォールバックする", async () => {
    const { call, calls } = setup({ ai: "fail" });
    const response = await call("/api/logs/minutes/m1/extract", "editor");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(1);
    const body = (await response.json()) as { source: string; decisions: unknown[]; tasks: unknown[] };
    expect(body.source).toBe("keyword");
    expect(body.decisions).toHaveLength(1);
    expect(body.tasks).toHaveLength(1);
  });
});
