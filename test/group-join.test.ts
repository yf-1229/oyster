import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * グループ招待コード (参加・承認・却下・脱退・再発行) の結合テスト。
 * セッション解決は `x-test-user` で差し替え、それ以外 (権限・DB) は本物を通す。
 */
vi.mock("../src/worker/middleware", () => {
  type TestUser = { id: string; role: string };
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
      c.set("orgIds", null);
      await next();
    },
    requireUser: async (c: never, next: () => Promise<void>) => {
      const user = resolve(c);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      c.set("user", user);
      c.set("orgIds", null);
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
      ('manager', 'Manager', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('member', 'Member', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('joiner', 'Joiner', 'joiner@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES
      ('g2', '企画', 'org-default', 1, 'GROUPCODE2', ${NOW}, ${NOW}),
      ('g3', '別組織', 'org-other', 0, 'OTHERCODE1', ${NOW}, ${NOW});

    UPDATE "groups" SET "org_id" = 'org-default', "invite_code" = 'GROUPCODE1' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'manager', 'active'), ('g1', 'member', 'active'),
      ('g2', 'manager', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'manager', 'manage'), ('g1', 'member', 'edit'), ('g2', 'manager', 'manage');

    INSERT INTO "tasks" ("id", "group_id", "title", "status", "position", "created_by", "created_at", "updated_at")
    VALUES ('t2', 'g2', 'サンプル', 'todo', 0, 'member', ${NOW}, ${NOW});

    INSERT INTO "task_assignees" ("task_id", "user_id")
    VALUES ('t2', 'joiner');

    INSERT INTO "events"
      ("id", "title", "starts_at", "group_id", "created_by", "created_at", "updated_at")
    VALUES ('e2', '定例会', '2026-01-05T19:00', 'g2', 'manager', ${NOW}, ${NOW});

    INSERT INTO "attendance" ("event_id", "user_id", "status", "updated_at")
    VALUES ('e2', 'joiner', 'yes', ${NOW});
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
  app.route("/groups", groupRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    // 参加要求のレート制限 (本番は GUEST_RATE_LIMIT binding)。テストでは常に通す。
    GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
  };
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

function membership(
  db: ReturnType<typeof newDatabase>,
  groupId: string,
  userId: string,
): { n: number; status: string | null } {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS "n", MAX("status") AS "status" FROM "group_members" WHERE "group_id" = ? AND "user_id" = ?',
    )
    .get(groupId, userId) as { n: number; status: string | null };
  return { n: Number(row.n), status: row.status ?? null };
}

describe("グループ招待コード", () => {
  test("コードで参加すると承認待ちになり、管理可能な人に通知が届く", async () => {
    const { db, call } = setup();
    const joined = await call("POST", "/groups/join", "joiner", { inviteCode: "groupcode2" });
    expect(joined.status).toBe(201);
    expect(((await joined.json()) as { group: { id: string } }).group.id).toBe("g2");
    expect(membership(db, "g2", "joiner")).toEqual({ n: 1, status: "pending" });
    // 監査ログに残る
    const audit = db
      .prepare(`SELECT COUNT(*) AS "n" FROM "audit_logs" WHERE "entity_type" = 'groupMember' AND "action" = 'create'`)
      .get() as { n: number };
    expect(audit.n).toBeGreaterThan(0);
    // g2 の管理者 (manager) にだけ参加リクエストが届く (owner には横断情報が届かない)
    const notified = db
      .prepare(`SELECT "user_id" FROM "notifications" WHERE "type" = 'group_join_request'`)
      .all() as Array<{ user_id: string }>;
    expect(notified.map((row) => row.user_id).sort()).toEqual(["manager"]);
  });

  test("コードは組織の境界を持たない (別 org のコードでも参加できる)", async () => {
    const { db, call } = setup();
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "WRONGCODE" })).status).toBe(404);
    const other = await call("POST", "/groups/join", "joiner", { inviteCode: "OTHERCODE1" });
    expect(other.status).toBe(201);
    expect(membership(db, "g3", "joiner").status).toBe("pending");
  });

  test("参加済み (承認待ちを含む) なら already_member", async () => {
    const { call } = setup();
    const joined = await call("POST", "/groups/join", "member", { inviteCode: "GROUPCODE1" });
    expect(joined.status).toBe(409);
    expect(((await joined.json()) as { error: string }).error).toBe("already_member");
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(201);
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(409);
  });

  test("詳細は管理者にだけコードを返し、所属フラグを全員に返す", async () => {
    const { call } = setup();
    const managed = (await (await call("GET", "/groups/g2", "manager")).json()) as {
      group: { inviteCode: string | null; isMember: boolean };
    };
    expect(managed.group.inviteCode).toBe("GROUPCODE2");
    expect(managed.group.isMember).toBe(true);

    // 未所属の人はグループの中身を開けない (承認待ちでも 403)。
    // owner (運営) も未所属なら例外なく開けない。
    expect((await call("GET", "/groups/g2", "joiner")).status).toBe(403);
    expect((await call("GET", "/groups/g2", "owner")).status).toBe(403);

    // 参加している一般メンバーはコード無し + isMember true。
    const member = (await (await call("GET", "/groups/g1", "member")).json()) as {
      group: { inviteCode: string | null; isMember: boolean };
    };
    expect(member.group.inviteCode).toBeNull();
    expect(member.group.isMember).toBe(true);
  });

  test("承認すると active になり、却下すると行が消える", async () => {
    const { db, call } = setup();
    await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" });
    // 管理できない人は承認できない
    expect((await call("POST", "/groups/g2/members/joiner/approve", "member")).status).toBe(403);

    const approved = await call("POST", "/groups/g2/members/joiner/approve", "manager");
    expect(approved.status).toBe(200);
    expect(membership(db, "g2", "joiner").status).toBe("active");
    // 承認後の参加は 409 (すでにメンバー)
    expect((await call("GET", "/groups/g2", "joiner")).status).toBe(200);
    // 承認済みは再承認できない
    expect((await call("POST", "/groups/g2/members/joiner/approve", "manager")).status).toBe(409);

    await call("POST", "/groups/join", "owner", { inviteCode: "GROUPCODE2" });
    expect((await call("POST", "/groups/g2/members/owner/reject", "manager")).status).toBe(204);
    expect(membership(db, "g2", "owner").n).toBe(0);
  });

  test("自分で抜けると所属・段階・担当・出欠が消える", async () => {
    const { db, call } = setup();
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(201);
    const left = await call("POST", "/groups/g2/leave", "joiner");
    expect(left.status).toBe(204);
    expect(membership(db, "g2", "joiner").n).toBe(0);
    const assignee = db
      .prepare('SELECT COUNT(*) AS "n" FROM "task_assignees" WHERE "task_id" = ? AND "user_id" = ?')
      .get("t2", "joiner") as { n: number };
    expect(assignee.n).toBe(0);
    // 出欠が残っていると ICS フィードが脱退後もイベントを出し続けるため消す。
    const attendance = db
      .prepare('SELECT COUNT(*) AS "n" FROM "attendance" WHERE "event_id" = ? AND "user_id" = ?')
      .get("e2", "joiner") as { n: number };
    expect(attendance.n).toBe(0);
    // 未所属だと 404
    expect((await call("POST", "/groups/g2/leave", "joiner")).status).toBe(404);
  });

  test("グループを管理できる人がコードを再発行すると古いコードは使えなくなる", async () => {
    const { call } = setup();
    const rotated = await call("POST", "/groups/g2/invite-code/rotate", "manager");
    expect(rotated.status).toBe(200);
    const code = ((await rotated.json()) as { inviteCode: string }).inviteCode;
    expect(code).toHaveLength(10);
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: "GROUPCODE2" })).status).toBe(404);
    expect((await call("POST", "/groups/join", "joiner", { inviteCode: code })).status).toBe(201);
  });

  test("コード再発行の監査ログには平文コードが残らずマスクされている", async () => {
    const { db, call } = setup();
    const rotated = await call("POST", "/groups/g2/invite-code/rotate", "manager");
    expect(rotated.status).toBe(200);
    const code = ((await rotated.json()) as { inviteCode: string }).inviteCode;
    expect(code).toHaveLength(10);

    const logs = db
      .prepare(
        `SELECT "before", "after" FROM "audit_logs" WHERE "entity_type" = 'group' AND "action" = 'update'`,
      )
      .all() as Array<{ before: string | null; after: string | null }>;
    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) {
      for (const column of [log.before, log.after]) {
        if (!column) continue;
        expect(column).not.toContain(code);
        const parsed = JSON.parse(column) as { inviteCode?: string | null };
        if (parsed.inviteCode != null) {
          // 先頭 2 文字 + マスク (10 桁コードなら "AB********")
          expect(parsed.inviteCode).toBe(`${code.slice(0, 2)}${"*".repeat(code.length - 2)}`);
        }
      }
    }
  });

  test("一般メンバーはコードを再発行できない", async () => {
    const { call } = setup();
    expect((await call("POST", "/groups/g2/invite-code/rotate", "member")).status).toBe(403);
    expect((await call("POST", "/groups/g2/invite-code/rotate", "joiner")).status).toBe(403);
  });

  test("登録済みなら誰でもグループを作れて、作成者は管理できる", async () => {
    const { call } = setup();
    const created = await call("POST", "/groups", "joiner", { name: "新しいグループ" });
    expect(created.status).toBe(201);
    const group = ((await created.json()) as { group: { id: string } }).group;
    const detail = (await (await call("GET", `/groups/${group.id}`, "joiner")).json()) as {
      group: { inviteCode: string | null };
    };
    expect(detail.group.inviteCode).toHaveLength(10);
    expect((await call("POST", `/groups/${group.id}/invite-code/rotate`, "joiner")).status).toBe(200);
  });

  test("is_public は廃止され、未所属は一覧にも出ない", async () => {
    const { call } = setup();
    const list = (await (await call("GET", "/groups", "joiner")).json()) as {
      groups: Array<{ id: string }>;
    };
    expect(list.groups.map((group) => group.id)).toEqual([]);
  });
});
