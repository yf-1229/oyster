import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * グループ招待コード (参加・脱退・再発行) の結合テスト。
 * セッション解決は `x-test-user` で差し替え、それ以外 (権限・DB) は本物を通す。
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string; isAdmin?: boolean; membershipStatus?: string | null };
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
      await next();
    },
    requireUser: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      if (user.role !== "owner" && user.membershipStatus !== "active") {
        return Response.json({ error: "pending" }, { status: 403 });
      }
      c.set("user", user);
      await next();
    },
    requireOrgAdmin: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user || (user.role !== "owner" && !user.isAdmin)) {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      c.set("user", user);
      await next();
    },
  };
});

import { groupRoutes } from "../src/worker/routes/groups";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('owner', 'Owner', 'owner@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('admin', 'Admin', 'admin@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('member', 'Member', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('joiner', 'Joiner', 'joiner@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "organizations" ("id", "name", "invite_code", "created_by", "created_at", "updated_at")
    VALUES
      ('org1', 'Org One', 'INVITE0001', 'owner', ${NOW}, ${NOW}),
      ('org2', 'Org Two', 'INVITE0002', 'owner', ${NOW}, ${NOW});

    INSERT INTO "organization_roles" ("id", "org_id", "name", "permissions", "position", "is_admin", "created_at", "updated_at")
    VALUES
      ('admin1', 'org1', 'Admin', '[]', 0, 1, ${NOW}, ${NOW}),
      ('general1', 'org1', '一般', '[]', 1, 0, ${NOW}, ${NOW});

    INSERT INTO "organization_members" ("org_id", "user_id", "role_id", "status", "created_at", "updated_at")
    VALUES
      ('org1', 'owner', NULL, 'active', ${NOW}, ${NOW}),
      ('org1', 'admin', 'admin1', 'active', ${NOW}, ${NOW}),
      ('org1', 'member', 'general1', 'active', ${NOW}, ${NOW}),
      ('org1', 'joiner', 'general1', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org1', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "groups" ("id", "name", "org_id", "position", "is_public", "invite_code", "created_at", "updated_at")
    VALUES
      ('g2', '企画', 'org1', 1, 0, 'GROUPCODE2', ${NOW}, ${NOW}),
      ('g3', '別組織', 'org2', 0, 0, 'OTHERCODE1', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id")
    VALUES ('g1', 'admin'), ('g1', 'member');

    INSERT INTO "tasks" ("id", "group_id", "title", "status", "position", "created_by", "created_at", "updated_at")
    VALUES ('t2', 'g2', 'サンプル', 'todo', 0, 'member', ${NOW}, ${NOW});

    INSERT INTO "task_assignees" ("task_id", "user_id")
    VALUES ('t2', 'joiner');
  `);
  function userFor(id: string): SessionUser | null {
    const row = db
      .prepare(
        `SELECT u."id", u."name", u."email", u."role", u."status", u."email_verified",
                m."org_id", m."role_id", m."status" AS "membership_status",
                r."name" AS "role_name", r."is_admin", r."permissions"
         FROM "user" u
         LEFT JOIN "organization_members" m ON m."user_id" = u."id" AND m."org_id" = 'org1'
         LEFT JOIN "organization_roles" r ON r."id" = m."role_id"
         WHERE u."id" = ?`,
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
      orgId: (row.org_id as string | null) ?? null,
      roleId: (row.role_id as string | null) ?? null,
      roleName: (row.role_name as string | null) ?? null,
      isAdmin: !!row.is_admin,
      membershipStatus: (row.membership_status as SessionUser["membershipStatus"]) ?? null,
      rolePermissions: [],
      preview: false,
    };
  }
  const app = new Hono();
  app.route("/groups", groupRoutes);
  const env = { DB: new TestD1(db) as unknown as D1Database, TEST_USER: userFor };
  const call = (method: string, path: string, user: string, body?: unknown) =>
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

function memberCount(db: ReturnType<typeof newDatabase>, groupId: string, userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "group_id" = ? AND "user_id" = ?')
    .get(groupId, userId) as { n: number };
  return Number(row.n);
}

describe("グループ招待コード", () => {
  test("コードで自分で参加できる (小文字入力も正規化される)", async () => {
    const { db, call } = setup();
    const joined = await call("POST", "/groups/join", "joiner", { inviteCode: "groupcode2" });
    expect(joined.status).toBe(201);
    expect((await joined.json()).group.id).toBe("g2");
    expect(memberCount(db, "g2", "joiner")).toBe(1);
    // 監査ログに残る
    const audit = db
      .prepare(`SELECT COUNT(*) AS "n" FROM "audit_logs" WHERE "entity_type" = 'groupMember' AND "action" = 'create'`)
      .get() as { n: number };
    expect(audit.n).toBeGreaterThan(0);
  });

  test("存在しないコード・別組織のコードは invalid_code", async () => {
    const { call } = setup();
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "WRONGCODE" })).status).toBe(404);
    const other = await call("POST", "/groups/join", "joiner", { inviteCode: "OTHERCODE1" });
    expect(other.status).toBe(404);
    expect((await other.json()).error).toBe("invalid_code");
  });

  test("参加済みなら already_member", async () => {
    const { call } = setup();
    const joined = await call("POST", "/groups/join", "member", { inviteCode: "GROUPCODE1" });
    expect(joined.status).toBe(409);
    expect((await joined.json()).error).toBe("already_member");
  });

  test("詳細は管理者にだけコードを返し、所属フラグを全員に返す", async () => {
    const { call } = setup();
    const admin = (await (await call("GET", "/groups/g2", "admin")).json()) as {
      group: { inviteCode: string | null; isMember: boolean };
    };
    expect(admin.group.inviteCode).toBe("GROUPCODE2");
    expect(admin.group.isMember).toBe(false);

    // 非公開グループは未所属の一般メンバーがそもそも開けない (403)。
    expect((await call("GET", "/groups/g2", "joiner")).status).toBe(403);

    // 所属している一般メンバーはコード無し + isMember true。
    const member = (await (await call("GET", "/groups/g1", "member")).json()) as {
      group: { inviteCode: string | null; isMember: boolean };
    };
    expect(member.group.inviteCode).toBeNull();
    expect(member.group.isMember).toBe(true);

    // 参加後は自分のグループ詳細に isMember が立つ。
    const joined = await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" });
    expect(joined.status).toBe(201);
    const after = (await (await call("GET", "/groups/g2", "joiner")).json()) as {
      group: { inviteCode: string | null; isMember: boolean };
    };
    expect(after.group.isMember).toBe(true);
    expect(after.group.inviteCode).toBeNull();
  });

  test("自分で抜けると所属・段階・担当が消える", async () => {
    const { db, call } = setup();
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(201);
    const left = await call("POST", "/groups/g2/leave", "joiner");
    expect(left.status).toBe(204);
    expect(memberCount(db, "g2", "joiner")).toBe(0);
    const assignee = db
      .prepare('SELECT COUNT(*) AS "n" FROM "task_assignees" WHERE "task_id" = ? AND "user_id" = ?')
      .get("t2", "joiner") as { n: number };
    expect(assignee.n).toBe(0);
    // 未所属だと 404
    expect((await call("POST", "/groups/g2/leave", "joiner")).status).toBe(404);
  });

  test("Admin がコードを再発行すると古いコードは使えなくなる", async () => {
    const { call } = setup();
    const rotated = await call("POST", "/groups/g2/invite-code/rotate", "admin");
    expect(rotated.status).toBe(200);
    const code = ((await rotated.json()) as { inviteCode: string }).inviteCode;
    expect(code).toHaveLength(10);
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(404);
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: code })).status).toBe(201);
  });

  test("一般メンバーはコードを再発行できない", async () => {
    const { call } = setup();
    expect((await call("POST", "/groups/g2/invite-code/rotate", "member")).status).toBe(403);
  });

  test("グループ作成時にコードが割り当てられる", async () => {
    const { call } = setup();
    const created = await call("POST", "/groups", "admin", { name: "新しいグループ" });
    expect(created.status).toBe(201);
    const group = ((await created.json()) as { group: { id: string } }).group;
    const detail = (await (await call("GET", `/groups/${group.id}`, "admin")).json()) as {
      group: { inviteCode: string | null };
    };
    expect(detail.group.inviteCode).toHaveLength(10);
  });
});
