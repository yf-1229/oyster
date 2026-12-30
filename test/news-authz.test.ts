import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * 運営専用の全体配信 (news) の認可と監査記録の回帰テスト。
 * - 投稿・更新・削除は運営ロールだけが実行できる
 * - 未認証は 401、権限なしは 403 で拒否される
 * - 各 mutation は監査ログに記録され、全体操作のログは運営ロールにだけ見える
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string };
  const resolve = (c: {
    req: { header: (name: string) => string | undefined };
    env: { TEST_USER?: (id: string) => TestUser | null };
    set: (key: string, value: unknown) => void;
    get: (key: string) => unknown;
  }) => c.env.TEST_USER?.(c.req.header("x-test-user") ?? "") ?? null;

  const attach = (c: never) => {
    const user = resolve(c);
    if (!user) return false;
    c.set("user", user);
    c.set("orgIds", c.env.TEST_ORG_IDS?.(user.id) ?? null);
    return true;
  };

  return {
    requireUser: async (c: never, next: () => Promise<void>) => {
      if (!attach(c)) return Response.json({ error: "unauthorized" }, { status: 401 });
      await next();
    },
    requireOwner: async (c: never, next: () => Promise<void>) => {
      const user = c.get("user") as TestUser | undefined;
      if (!user || user.role !== "owner") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      await next();
    },
  };
});

import { historyRoutes } from "../src/worker/routes/history";
import { newsRoutes } from "../src/worker/routes/news";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('owner', '運営', 'owner@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('guest', '一般', 'guest@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "name" = 'グループ1', "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'guest', 'active');
    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'guest', 'manage');

    INSERT INTO "news" ("id", "title", "body", "org_id", "created_by", "created_at", "updated_at")
    VALUES ('n1', '既存のお知らせ', '本文', 'org-default', 'owner', ${NOW}, ${NOW});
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
  const app = new Hono();
  app.route("/news", newsRoutes);
  app.route("/history", historyRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
  };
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
    );
  return { db, call };
}

function auditRows(db: ReturnType<typeof newDatabase>, entityType: string) {
  return db
    .prepare(
      `SELECT "action", "entity_type", "entity_id" FROM "audit_logs" WHERE "entity_type" = ? ORDER BY "rowid"`,
    )
    .all(entityType) as Array<{ action: string; entity_type: string; entity_id: string }>;
}

describe("全体配信の認可", () => {
  test("未認証では投稿・更新・削除・一覧すべて 401", async () => {
    const { call } = setup();
    expect((await call("/news", null)).status).toBe(401);
    expect((await call("/news", null, { title: "t" }, "POST")).status).toBe(401);
    expect((await call("/news/n1", null, { title: "t" }, "PATCH")).status).toBe(401);
    expect((await call("/news/n1", null, undefined, "DELETE")).status).toBe(401);
  });

  test("運営以外は投稿・更新・削除できず、一覧だけ読める", async () => {
    const { call } = setup();
    expect((await call("/news", "guest", { title: "投稿", body: "b" }, "POST")).status).toBe(403);
    expect((await call("/news/n1", "guest", { title: "改変" }, "PATCH")).status).toBe(403);
    expect((await call("/news/n1", "guest", undefined, "DELETE")).status).toBe(403);
    const list = await call("/news", "guest");
    expect(list.status).toBe(200);
    const body = (await list.json()) as { news: Array<{ id: string }> };
    expect(body.news.map((row) => row.id)).toContain("n1");
  });

  test("運営の投稿・更新・削除は監査ログに記録される", async () => {
    const { db, call } = setup();
    const created = await call("/news", "owner", { title: "新規", body: "本文" }, "POST");
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { news: { id: string } };
    const id = createdBody.news.id;

    expect((await call(`/news/${id}`, "owner", { title: "更新後" }, "PATCH")).status).toBe(200);
    expect((await call(`/news/${id}`, "owner", undefined, "DELETE")).status).toBe(204);

    const rows = auditRows(db, "news");
    expect(rows.map((row) => row.action)).toEqual(["create", "update", "delete"]);
    expect(rows.every((row) => row.entity_id === id)).toBe(true);
  });

  test("削除済みの対象は更新・削除とも 404", async () => {
    const { call } = setup();
    expect((await call("/news/n1", "owner", undefined, "DELETE")).status).toBe(204);
    expect((await call("/news/n1", "owner", { title: "x" }, "PATCH")).status).toBe(404);
    expect((await call("/news/n1", "owner", undefined, "DELETE")).status).toBe(404);
  });
});

describe("全体配信の監査ログの可視性", () => {
  test("運営は見られ、一般ユーザーには見えない", async () => {
    const { call } = setup();
    await call("/news", "owner", { title: "監査対象", body: "b" }, "POST");

    const ownerView = await call("/history", "owner");
    expect(ownerView.status).toBe(200);
    const ownerLogs = ((await ownerView.json()) as { logs: Array<{ entityType: string }> }).logs;
    expect(ownerLogs.some((log) => log.entityType === "news")).toBe(true);

    const guestView = await call("/history", "guest");
    expect(guestView.status).toBe(200);
    const guestLogs = ((await guestView.json()) as { logs: Array<{ entityType: string }> }).logs;
    expect(guestLogs.some((log) => log.entityType === "news")).toBe(false);
  });
});
