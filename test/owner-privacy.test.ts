import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * オーナー (運営) はサービス提供者で、グループの中身とユーザーの情報は
 * 原則見られないことの回帰テスト (2026-12-08 の設計変更分)。
 * - owner は所属していないグループの一覧・詳細・中身を読めない
 * - owner が参加しても一般メンバーと同じ段階制 (manage になければ管理できない)
 * - 監査ログとロールバックはグループの manage だけ。owner はユーザー管理系のみ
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
  };
});

import { groupRoutes } from "../src/worker/routes/groups";
import { historyRoutes } from "../src/worker/routes/history";
import { permissionRoutes } from "../src/worker/routes/permissions";
import { taskRoutes } from "../src/worker/routes/tasks";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('owner', '運営', 'owner@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('manager', '管理', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('member', '一般', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('manager2', '別グループの管理', 'manager2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('applicant', '承認待ち', 'applicant@example.com', 1, 'guest', 'pending', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g2', '未参加のグループ', 'org-other', 1, 'GROUPCODE2', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'owner', 'active'),
      ('g1', 'manager', 'active'),
      ('g1', 'member', 'active'),
      ('g2', 'manager2', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES
      ('g1', 'owner', 'edit'),
      ('g1', 'manager', 'manage'),
      ('g1', 'member', 'edit'),
      ('g2', 'manager2', 'manage');

    INSERT INTO "tasks" ("id", "group_id", "title", "status", "position", "created_by", "created_at", "updated_at")
    VALUES
      ('t1', 'g1', '自分のグループのタスク', 'todo', 0, 'member', ${NOW}, ${NOW}),
      ('t2', 'g2', '他グループのタスク', 'todo', 0, 'manager2', ${NOW}, ${NOW});

    INSERT INTO "audit_logs" ("id", "actor_id", "action", "entity_type", "entity_id", "before", "after", "created_at")
    VALUES
      ('log-g1', 'member', 'create', 'task', 't1', NULL, '{"id":"t1"}', ${NOW}),
      ('log-g2', 'manager2', 'create', 'task', 't2', NULL, '{"id":"t2"}', ${NOW}),
      ('log-user', 'owner', 'approve', 'user', 'applicant', NULL, '{"status":"active"}', ${NOW});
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
  app.route("/groups", groupRoutes);
  app.route("/history", historyRoutes);
  app.route("/permissions", permissionRoutes);
  app.route("/tasks", taskRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
  };
  const call = (path: string, user: string, body?: unknown, method = "GET") =>
    app.request(
      path,
      {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
  return { db, call };
}

describe("owner はサービス提供者", () => {
  test("一覧には自分の所属だけが出る (owner でも全グループは見えない)", async () => {
    const { call } = setup();
    const owner = (await (await call("/groups", "owner")).json()) as {
      groups: Array<{ id: string }>;
    };
    expect(owner.groups.map((group) => group.id)).toEqual(["g1"]);
  });

  test("未参加グループの詳細・中身は 403", async () => {
    const { call } = setup();
    expect((await call("/groups/g2", "owner")).status).toBe(403);
    expect((await call("/tasks?groupId=g2", "owner")).status).toBe(403);
    const all = (await (await call("/tasks", "owner")).json()) as {
      tasks: Array<{ id: string }>;
    };
    expect(all.tasks.map((task) => task.id)).toEqual(["t1"]);
  });

  test("owner が参加しても段階制のまま (manage でなければ管理できない)", async () => {
    const { call } = setup();
    const owner = (await (await call("/permissions?groupId=g1", "owner")).json()) as {
      permissions: string[];
      canManageGroup: boolean;
      level: string | null;
    };
    expect(owner.level).toBe("edit");
    expect(owner.canManageGroup).toBe(false);
    expect((await call("/groups/g1/invite-code/rotate", "owner", undefined, "POST")).status).toBe(403);
    const history = (await (await call("/history?groupId=g1", "owner")).json()) as {
      logs: unknown[];
    };
    expect(history.logs).toEqual([]);
  });

  test("監査ログはグループの manage だけに見える", async () => {
    const { call } = setup();
    const manager = (await (await call("/history?limit=100", "manager")).json()) as {
      logs: Array<{ id: string; entityId: string }>;
    };
    expect(manager.logs.map((log) => log.id)).toContain("log-g1");
    expect(manager.logs.map((log) => log.id)).not.toContain("log-g2");
    // user 管理系のログは manage メンバーには見えない
    expect(manager.logs.map((log) => log.id)).not.toContain("log-user");

    const owner = (await (await call("/history?limit=100", "owner")).json()) as {
      logs: Array<{ id: string }>;
    };
    // owner は全体操作 (user) のログだけ。グループのログには届かない。
    expect(owner.logs.map((log) => log.id)).toEqual(["log-user"]);

    const member = (await (await call("/history?limit=100", "member")).json()) as {
      logs: Array<{ id: string }>;
    };
    expect(member.logs).toEqual([]);
  });

  test("ロールバックは対象グループの manage だけができる", async () => {
    const { db, call } = setup();
    expect((await call("/history/log-g2/rollback", "owner", undefined, "POST")).status).toBe(403);
    expect((await call("/history/log-g2/rollback", "manager", undefined, "POST")).status).toBe(403);
    expect((await call("/history/log-g2/rollback", "manager2", undefined, "POST")).status).toBe(200);
    const row = db
      .prepare('SELECT "deleted_at" FROM "tasks" WHERE "id" = ?')
      .get("t2") as { deleted_at: number | null };
    expect(row.deleted_at).not.toBeNull();
  });
});
