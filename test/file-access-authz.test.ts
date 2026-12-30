import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * ファイルのグループ分離の回帰テスト。
 * - 所属していないグループのファイルは詳細・ダウンロードとも 403
 * - 同じグループのメンバーは読める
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

import { fileRoutes } from "../src/worker/routes/files";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('member', 'メンバー', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('peer', '別グループ', 'peer@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('stray', '未所属', 'stray@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g2', '別グループ', 'org-default', 1, 'GROUPCODE2', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'member', 'active'), ('g2', 'peer', 'active');
    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'member', 'edit'), ('g2', 'peer', 'edit');

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id",
       "uploaded_by", "created_at", "updated_at")
    VALUES
      ('f-mine', 'key-mine', 'mine.txt', 'text/plain', 3, 'ready', 0, 'g1', 'org-default', 'member', ${NOW}, ${NOW}),
      ('f-other', 'key-other', 'other.txt', 'text/plain', 3, 'ready', 0, 'g2', 'org-default', 'peer', ${NOW}, ${NOW});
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
  app.route("/files", fileRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
  };
  const call = (path: string, user: string | null, method = "GET") =>
    app.request(
      path,
      {
        method,
        headers: {
          ...(user ? { "x-test-user": user } : {}),
          "content-type": "application/json",
        },
      },
      env,
    );
  return { db, call };
}

describe("ファイルのグループ分離", () => {
  test("所属グループのファイルは詳細を読める", async () => {
    const { call } = setup();
    expect((await call("/files/f-mine", "member")).status).toBe(200);
  });

  test("別グループのファイルは詳細・ダウンロードとも 403", async () => {
    const { call } = setup();
    expect((await call("/files/f-other", "member")).status).toBe(403);
    expect((await call("/files/f-other/download", "member")).status).toBe(403);
  });

  test("未所属ユーザーはどのグループのファイルも 403、未認証は 401", async () => {
    const { call } = setup();
    expect((await call("/files/f-mine", "stray")).status).toBe(403);
    expect((await call("/files/f-mine/download", "stray")).status).toBe(403);
    expect((await call("/files/f-mine", null)).status).toBe(401);
  });
});
