import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * データ分離の回帰テスト (2026-12-06 の一般公開前レビューの修正分)。
 * - 自動化の assign_user は作成時・適用時とも承認済みメンバーに限定する
 * - API トークンの削除は所有者の行だけ
 * - コメント通知の宛先は今も承認済みで参加している人だけ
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

import { applyTaskAutomations } from "../src/worker/automation";
import { filterActiveWatchers } from "../src/worker/comments";
import { apiTokenRoutes } from "../src/worker/routes/api-tokens";
import { automationRoutes } from "../src/worker/routes/automations";
import { getDb } from "../src/worker/db/client";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('manager', '管理', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('member', '現役', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('pend', '承認待ち', 'pend@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('gone', '脱退済み', 'gone@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('ops', '運営', 'ops@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('suspended', '停止中', 's@example.com', 1, 'guest', 'suspended', ${NOW}, ${NOW});

    -- migrations が作る既定グループ g1 をこのテスト用に整える (INSERT だと UNIQUE 制約)。
    UPDATE "groups" SET "name" = 'グループ', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'manager', 'active'),
      ('g1', 'member', 'active'),
      ('g1', 'pend', 'pending'),
      ('g1', 'suspended', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'manager', 'manage'), ('g1', 'member', 'edit'), ('g1', 'suspended', 'edit');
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
  const app = new Hono();
  app.route("/automations", automationRoutes);
  app.route("/tokens", apiTokenRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    LLM_EXT_ENABLED: "true",
    TEST_USER: userFor,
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
  return { db, call, env };
}

const ruleBody = (assigneeId: string) => ({
  groupId: "g1",
  name: "担当を足す",
  enabled: true,
  trigger: { type: "task.created" },
  actions: [{ type: "assign_user", userId: assigneeId }],
});

describe("自動化の assign_user のスコープ", () => {
  test("承認待ちのメンバーはルールに登録できない", async () => {
    const { call } = setup();
    const response = await call("/automations", "manager", ruleBody("pend"), "POST");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_assignee" });
  });

  test("未所属 (脱退済み) のユーザーも登録できない", async () => {
    const { call } = setup();
    const response = await call("/automations", "manager", ruleBody("gone"), "POST");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_assignee" });
  });

  test("承認済みメンバーは登録できる", async () => {
    const { call } = setup();
    const response = await call("/automations", "manager", ruleBody("member"), "POST");
    expect(response.status).toBe(201);
  });

  test("適用時に、ルールに残っている非メンバーを担当に復活させない", async () => {
    const { db, env } = setup();
    db.exec(`
      INSERT INTO "automation_rules"
        ("id", "group_id", "name", "enabled", "trigger_type", "trigger_config", "actions",
         "position", "created_by", "created_at", "updated_at")
      VALUES
        ('rule-gone', 'g1', '脱退済みを担当に', 1, 'task.created', '{}',
         '[{"type":"assign_user","userId":"gone"}]', 0, 'manager', ${NOW}, ${NOW}),
        ('rule-pend', 'g1', '承認待ちを担当に', 1, 'task.created', '{}',
         '[{"type":"assign_user","userId":"pend"}]', 1, 'manager', ${NOW}, ${NOW}),
        ('rule-member', 'g1', '現役を担当に', 1, 'task.created', '{}',
         '[{"type":"assign_user","userId":"member"}]', 2, 'manager', ${NOW}, ${NOW});

      INSERT INTO "tasks"
        ("id", "title", "status", "priority", "position", "group_id", "created_by", "created_at", "updated_at")
      VALUES ('t1', '資料をまとめる', 'todo', 'medium', 0, 'g1', 'manager', ${NOW}, ${NOW});
    `);
    const result = await applyTaskAutomations(
      getDb(env.DB as unknown as D1Database),
      { BETTER_AUTH_URL: "https://oclabo.test" } as never,
      "manager",
      "t1",
      { type: "task.created" },
    );
    expect(result?.changed).toBe(true);
    // 現役メンバーだけが担当になる。
    expect(result?.assigneeIds).toEqual(["member"]);
    const rows = db
      .prepare(`SELECT "user_id" FROM "task_assignees" WHERE "task_id" = 't1' ORDER BY "user_id"`)
      .all() as Array<{ user_id: string }>;
    expect(rows.map((row) => row.user_id)).toEqual(["member"]);
    // 非メンバーには task_assigned 通知が届かない。
    const notified = db
      .prepare(`SELECT "user_id", "type" FROM "notifications"`)
      .all() as Array<{ user_id: string; type: string }>;
    expect(notified).toEqual([{ user_id: "member", type: "task_assigned" }]);
  });
});

describe("API トークン削除の所有権", () => {
  test("他人のトークンは削除できず、行も残る", async () => {
    const { db, call } = setup();
    const mine = (await (await call("/tokens", "member", { name: "my token" }, "POST")).json()) as {
      token: { id: string };
    };
    const theirs = (await (await call("/tokens", "manager", { name: "their token" }, "POST"))
      .json()) as { token: { id: string } };

    const response = await call(`/tokens/${theirs.token.id}`, "member", undefined, "DELETE");
    expect(response.status).toBe(404);
    // manager のトークン行は失効していない。
    expect(
      db.prepare(`SELECT "user_id" FROM "user_api_tokens" WHERE "id" = ?`).get(theirs.token.id),
    ).toEqual({ user_id: "manager" });

    const own = await call(`/tokens/${mine.token.id}`, "member", undefined, "DELETE");
    expect(own.status).toBe(204);
    expect(
      db.prepare(`SELECT "user_id" FROM "user_api_tokens" WHERE "id" = ?`).get(mine.token.id),
    ).toBeUndefined();
  });
});

describe("コメント通知の宛先フィルタ", () => {
  test("承認済みメンバーだけが残り、未所属の owner・脱退済み・承認待ち・停止中は除外される", async () => {
    const { env } = setup();
    const db = getDb(env.DB as unknown as D1Database);
    const eligible = await filterActiveWatchers(db, "g1", [
      "member", // active メンバー → 残る
      "gone", // 未所属 → 消える
      "pend", // 承認待ち → 消える
      "ops", // owner でも未所属 → 消える
      "suspended", // 停止中 → 消える
      "unknown-id", // 存在しない → 消える
    ]);
    expect(eligible.sort()).toEqual(["member"]);
  });
});
