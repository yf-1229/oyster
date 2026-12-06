import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * 承認待ち (pending) の所属が、グループの中身の読み取りに使われないことの回帰テスト。
 * 一覧の絞り込みは承認済み (active) の所属だけを見る必要がある
 * (pending を含めると、同じ内部組織の兄弟グループの中身が読めてしまう)。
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
    // 実装 (memberOrgIds) と同じく、承認済みの所属グループの組織だけを見る。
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

import { taskRoutes } from "../src/worker/routes/tasks";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('peer', 'Peer', 'peer@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('stray', 'Stray', 'stray@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES
      ('g2', '兄弟グループ', 'org-default', 1, 'GROUPCODE2', ${NOW}, ${NOW}),
      ('g3', '別組織', 'org-other', 2, 'OTHERCODE1', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    -- peer は g1 に承認済み、同じ組織の g2 は承認待ち。stray は g3 (別組織) だけ承認待ち。
    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'peer', 'active'), ('g2', 'peer', 'pending'), ('g3', 'stray', 'pending');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'peer', 'edit'), ('g3', 'stray', 'edit');

    INSERT INTO "tasks" ("id", "group_id", "title", "status", "position", "created_by", "created_at", "updated_at")
    VALUES
      ('t1', 'g1', '自分のグループ', 'todo', 0, 'peer', ${NOW}, ${NOW}),
      ('t2', 'g2', '兄弟グループ', 'todo', 0, 'peer', ${NOW}, ${NOW}),
      ('t3', 'g3', '別組織', 'todo', 0, 'peer', ${NOW}, ${NOW});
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
  app.route("/tasks", taskRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
  };
  const call = (path: string, user: string) =>
    app.request(path, { headers: { "x-test-user": user } }, env);
  return { db, call };
}

async function titles(response: Response) {
  const body = (await response.json()) as { tasks: Array<{ title: string }> };
  return body.tasks.map((task) => task.title).sort();
}

describe("承認待ちの所属のスコープ", () => {
  test("承認済みグループの一覧に、同じ組織の承認待ちグループは混ざらない", async () => {
    const { call } = setup();
    const response = await call("/tasks", "peer");
    expect(response.status).toBe(200);
    expect(await titles(response)).toEqual(["自分のグループ"]);
  });

  test("承認待ちだけのグループは一覧の対象にならず、明示指定も 403", async () => {
    const { call } = setup();
    const list = await call("/tasks", "stray");
    expect(list.status).toBe(200);
    expect(await titles(list)).toEqual([]);
    expect((await call("/tasks?groupId=g3", "stray")).status).toBe(403);
  });

  test("承認済みなら同じ組織のグループも読める", async () => {
    const { db, call } = setup();
    db.exec(`UPDATE "group_members" SET "status" = 'active' WHERE "user_id" = 'peer' AND "group_id" = 'g2'`);
    const response = await call("/tasks", "peer");
    expect(await titles(response)).toEqual(["兄弟グループ", "自分のグループ"]);
  });
});
