import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * /api/members のスコープ回帰テスト。グループ中心への再編で route が消えたまま
 * クライアントが呼び続け、404 → ボードが「タスクを取得できませんでした」に
 * なっていた。承認済みのメンバーだけを、指定グループまたは参加中グループの
 * 和集合で返すことを固定する。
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

import { memberRoutes } from "../src/worker/routes/members";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('peer', 'Peer', 'peer@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('mate', 'Mate', 'mate@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('pend', '承認待ち', 'pend@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('gone', '停止中', 'gone@example.com', 1, 'guest', 'suspended', ${NOW}, ${NOW}),
      ('ops', '運営', 'ops@example.com', 1, 'owner', 'active', ${NOW}, ${NOW}),
      ('stray', '未参加', 'stray@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    -- migrations が作る既定グループ g1 を使う。
    UPDATE "groups" SET "name" = 'グループ', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'peer', 'active'),
      ('g1', 'mate', 'active'),
      ('g1', 'pend', 'pending'),
      ('g1', 'gone', 'active'),
      ('g1', 'ops', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'mate', 'manage'), ('g1', 'pend', 'edit');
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
  app.route("/members", memberRoutes);
  const env = { DB: new TestD1(db) as unknown as D1Database, TEST_USER: userFor };
  const call = (path: string, user: string) =>
    app.request(path, { headers: { "x-test-user": user } }, env);
  return { db, call };
}

async function names(response: Response) {
  const body = (await response.json()) as { members: Array<{ name: string }> };
  return body.members.map((member) => member.name).sort();
}

describe("/api/members", () => {
  test("グループ指定は承認済みメンバーだけを返す", async () => {
    const { call } = setup();
    const response = await call("/members?groupId=g1", "peer");
    expect(response.status).toBe(200);
    // 承認待ち (pend) と停止中 (gone) は候補に出さない。
    expect(await names(response)).toEqual(["Mate", "Peer"]);
  });

  test("立場は owner / manage=admin / それ以外=member で返す", async () => {
    const { call } = setup();
    const body = (await (await call("/members?groupId=g1", "ops")).json()) as {
      members: Array<{ name: string; role: string }>;
    };
    const roles = Object.fromEntries(body.members.map((member) => [member.name, member.role]));
    expect(roles).toEqual({ 運営: "owner", Mate: "admin", Peer: "member" });
  });

  test("運営 (owner) は本人以外の一覧に出さない", async () => {
    const { call } = setup();
    expect(await names(await call("/members?groupId=g1", "peer"))).toEqual(["Mate", "Peer"]);
    expect(await names(await call("/members?groupId=g1", "ops"))).toContain("運営");
  });

  test("承認待ちだけのグループを指定すると 403", async () => {
    const { call } = setup();
    const response = await call("/members?groupId=g1", "stray");
    expect(response.status).toBe(403);
  });

  test("グループ指定なしは参加中グループの和集合を重複なく返す", async () => {
    const { db, call } = setup();
    db.exec(`
      INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
      VALUES ('g2', '二つ目', 'org-1', 1, 'CODE0000BB', ${NOW}, ${NOW});
      INSERT INTO "group_members" ("group_id", "user_id", "status")
      VALUES ('g2', 'peer', 'active'), ('g2', 'pend', 'active');
    `);
    // pend は g1 では承認待ちでも、g2 で承認済みなら候補に出る。
    expect(await names(await call("/members", "peer"))).toEqual(["Mate", "Peer", "承認待ち"]);
  });

  test("どのグループにも参加していなければ空", async () => {
    const { call } = setup();
    expect(await names(await call("/members", "stray"))).toEqual([]);
  });
});
