import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * 運営専用の管理 API の認可回帰テスト。
 * - 未認証は 401、認証済みでも運営ロール以外 (グループの管理権限があっても) は 403
 * - 運営ロールだけが読み書きできる
 */
vi.mock("../src/worker/middleware", () => {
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

import { adminRoutes } from "../src/worker/routes/admin";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('owner', '運営', 'owner@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('manager', '管理者', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('pending-user', '承認待ち', 'pending@example.com', 1, 'guest', 'pending', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'manager', 'active');
    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'manager', 'manage');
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
  app.route("/admin", adminRoutes);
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

describe("管理 API の認可", () => {
  test("未認証では一覧・操作とも 401", async () => {
    const { call } = setup();
    expect((await call("/admin/users", null)).status).toBe(401);
    expect((await call("/admin/funnel", null)).status).toBe(401);
    expect((await call("/admin/users/pending-user/approve", null, {}, "POST")).status).toBe(401);
  });

  test("運営以外は 403 (グループの管理権限があっても不可)", async () => {
    const { call } = setup();
    expect((await call("/admin/users", "manager")).status).toBe(403);
    expect((await call("/admin/funnel", "manager")).status).toBe(403);
    expect((await call("/admin/users/pending-user/approve", "manager", {}, "POST")).status).toBe(403);
    expect((await call("/admin/users/pending-user/suspend", "manager", {}, "POST")).status).toBe(403);
  });

  test("運営は一覧を読め、承認待ちユーザーだけが対象になる", async () => {
    const { call } = setup();
    const res = await call("/admin/users", "owner");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: Array<{ id: string; status: string }> };
    expect(body.users.map((row) => row.id)).toEqual(["pending-user"]);
    expect(body.users.every((row) => row.status !== "active")).toBe(true);
  });
});
