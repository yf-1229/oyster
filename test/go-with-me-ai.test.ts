import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * POST /api/go-with-me/search の AI ゲートテスト。
 * aiFeaturesEnabled=false (既定) のユーザーが API を直接叩いても clef (env.AI.run) は
 * 呼ばれずキーワード検索になる。オプトインしたユーザーだけ clef が走る。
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
    c.set("orgIds", null);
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

import { goWithMeRoutes } from "../src/worker/routes/go-with-me";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

type ClefRequestBody = {
  state?: { query?: string; chunks?: Array<{ id: string; text: string }> };
};

/** clef のスコアリングを模倣するモック。全チャンクを関連あり (0.9) と返す。 */
function aiMock(calls: { count: number; lastBody?: ClefRequestBody }) {
  return {
    run: async (_model: string, request: ClefRequestBody) => {
      calls.count += 1;
      calls.lastBody = request;
      const answers: Record<string, { noul: number }> = {};
      for (const chunk of request.state?.chunks ?? []) {
        answers[chunk.id] = { noul: 0.9 };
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
      ('optin', 'Optin', 'optin@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('default', 'Default', 'default@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'optin', 'active'), ('g1', 'default', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'optin', 'edit'), ('g1', 'default', 'edit');

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "labels", "group_id", "org_id", "uploaded_by", "created_at", "updated_at", "indexed_at")
    VALUES
      ('f1', 'k1', '予算資料.md', 'text/markdown', 100, '[]', 'g1', 'org-default', 'optin', ${NOW}, ${NOW}, ${NOW});

    INSERT INTO "file_chunks"
      ("id", "file_id", "group_id", "org_id", "chunk_index", "text", "char_count", "kind", "created_at")
    VALUES
      ('c1', 'f1', 'g1', 'org-default', 0, '次期プランの予算案をまとめた', 13, 'body', ${NOW});
  `);

  function userFor(id: string): SessionUser | null {
    if (id !== "optin" && id !== "default") return null;
    return {
      id,
      name: id,
      email: `${id}@example.com`,
      role: "guest",
      status: "active",
      emailVerified: true,
      aiEnabled: true,
      aiFeaturesEnabled: id === "optin",
      preview: false,
    };
  }

  const calls = { count: 0, lastBody: undefined as ClefRequestBody | undefined };
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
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
  app.route("/api/go-with-me", goWithMeRoutes);
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void promise;
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const search = (user: string) =>
    app.request(
      "/api/go-with-me/search",
      {
        method: "POST",
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: JSON.stringify({ query: "予算", groupId: "g1" }),
      },
      env,
      executionCtx,
    );
  return { search, calls };
}

type SearchBody = {
  files: Array<{ id: string; source: string; score: number }>;
  indexStatus: { indexed: number; pending: number };
  cached: boolean;
};

describe("POST /api/go-with-me/search の AI ゲート", () => {
  test("aiFeaturesEnabled=false (既定オフ) は API を直接叩いても clef を呼ばずキーワード検索になる", async () => {
    const { search, calls } = setup();
    const response = await search("default");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(0);
    const body = (await response.json()) as SearchBody;
    expect(body.files.map((file) => file.id)).toContain("f1");
    expect(body.files.find((file) => file.id === "f1")?.source).toBe("keyword");
  });

  test("オプトイン (aiFeaturesEnabled=true) したユーザーは clef スコアリングで source=ai になる", async () => {
    const { search, calls } = setup();
    const response = await search("optin");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(1);
    const body = (await response.json()) as SearchBody;
    const file = body.files.find((entry) => entry.id === "f1");
    expect(file?.source).toBe("ai");
    expect(file?.score).toBe(0.9);
    // クエリ文字列が clef に渡されていること
    expect(calls.lastBody?.state?.query).toBe("予算");
  });

  test("オプトインでも LLM が失敗すればキーワード検索にフォールバックする", async () => {
    const { search, calls } = setup({ ai: "fail" });
    const response = await search("optin");
    expect(response.status).toBe(200);
    expect(calls.count).toBe(1);
    const body = (await response.json()) as SearchBody;
    expect(body.files.find((file) => file.id === "f1")?.source).toBe("keyword");
  });

  test("未所属ユーザーは 401", async () => {
    const { search, calls } = setup();
    const response = await search("nobody");
    expect(response.status).toBe(401);
    expect(calls.count).toBe(0);
  });
});
