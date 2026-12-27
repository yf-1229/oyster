import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * 退会 (DELETE /api/me) のデータ削除モードの結合テスト。
 * - keep (email のみ) は従来通りメタ情報の匿名化だけ
 * - delete_own は自分の作成物 (コメント・自分のリアクション含む) のみ削除し、他人の作成物は残す
 * - 唯一メンバーのグループはグループ自体を削除するが、共有グループは残る
 * - delete_groups モードは検証で拒否され、何も消えない
 * - メール不一致では何も消えない
 * - 監査ログは退会後も削除されずに残る
 */
vi.mock("../src/worker/middleware", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/worker/middleware")>();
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
    c.set("orgIds", null);
    return true;
  };
  const guard = async (c: never, next: () => Promise<void>) => {
    if (!attach(c)) return Response.json({ error: "unauthorized" }, { status: 401 });
    await next();
  };
  return {
    ...original,
    requireSession: guard,
    requireUser: guard,
  };
});

import worker from "../src/worker/index";
import type { Bindings } from "../src/worker/types";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('alice', 'Alice', 'alice@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('bob', 'Bob', 'bob@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('carol', 'Carol', 'carol@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('ops', '運営', 'ops@example.com', 1, 'owner', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "invite_code", "position", "created_at", "updated_at")
    VALUES
      ('g-sole', '一人だけ', 'org-sole', 'SOLE00001', 0, ${NOW}, ${NOW}),
      ('g-shared', '共有グループ', 'org-shared', 'SHARED001', 1, ${NOW}, ${NOW}),
      ('g-comanage', '共同管理', 'org-comanage', 'COMANAGE1', 2, ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status") VALUES
      ('g-sole', 'alice', 'active'),
      ('g-shared', 'alice', 'active'),
      ('g-shared', 'bob', 'active'),
      ('g-comanage', 'alice', 'active'),
      ('g-comanage', 'carol', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level") VALUES
      ('g-sole', 'alice', 'manage'),
      ('g-shared', 'alice', 'manage'),
      ('g-shared', 'bob', 'edit'),
      ('g-comanage', 'alice', 'manage'),
      ('g-comanage', 'carol', 'manage');

    INSERT INTO "tasks"
      ("id", "title", "status", "priority", "position", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES
      ('t-mine', '自分のタスク', 'todo', 'medium', 0, 'g-shared', 'org-shared', 'alice', ${NOW}, ${NOW}),
      ('t-theirs', '他人のタスク', 'todo', 'medium', 1, 'g-shared', 'org-shared', 'bob', ${NOW}, ${NOW}),
      ('t-mine-comanage', '共同管理の自分のタスク', 'todo', 'medium', 0, 'g-comanage', 'org-comanage', 'alice', ${NOW}, ${NOW});

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "group_id", "org_id", "uploaded_by", "created_at")
    VALUES
      ('att-mine', 'r2/mine.txt', 'mine.txt', 'text/plain', 3, 'g-shared', 'org-shared', 'alice', ${NOW}),
      ('att-theirs', 'r2/theirs.txt', 'theirs.txt', 'text/plain', 5, 'g-shared', 'org-shared', 'bob', ${NOW});

    INSERT INTO "file_chunks"
      ("id", "file_id", "group_id", "org_id", "chunk_index", "text", "char_count", "created_at")
    VALUES
      ('chunk-mine', 'att-mine', 'g-shared', 'org-shared', 0, 'abc', 3, ${NOW}),
      ('chunk-theirs', 'att-theirs', 'g-shared', 'org-shared', 0, 'hello', 5, ${NOW});

    INSERT INTO "comments"
      ("id", "target_type", "target_id", "group_id", "org_id", "body", "created_by", "created_at", "updated_at")
    VALUES
      ('c-mine', 'task', 't-mine', 'g-shared', 'org-shared', '自分のコメント', 'alice', ${NOW}, ${NOW}),
      ('c-theirs', 'task', 't-theirs', 'g-shared', 'org-shared', '他人のコメント', 'bob', ${NOW}, ${NOW});

    INSERT INTO "comment_reactions" ("comment_id", "user_id", "emoji") VALUES
      ('c-mine', 'bob', '+1'),
      ('c-theirs', 'alice', '+1'),
      ('c-theirs', 'bob', 'heart');

    -- migrations が既定グループ g1 を seed するため除く。
    DELETE FROM "groups" WHERE "id" = 'g1';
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

  const r2Deleted: string[] = [];
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    BETTER_AUTH_URL: "https://oyster.example.com",
    BETTER_AUTH_SECRET: "x".repeat(32),
    TEST_USER: userFor,
    FILES: {
      delete: async (key: string) => {
        r2Deleted.push(key);
      },
    },
  } as unknown as Bindings;

  const call = (user: string, body: unknown) =>
    worker.fetch(
      new Request("https://oyster.example.com/api/me", {
        method: "DELETE",
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
      { waitUntil: (p: Promise<unknown>) => void p.catch(() => {}), passThroughOnException() {} } as unknown as ExecutionContext,
    );

  const one = (sql: string, ...params: unknown[]) =>
    db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
  const all = (sql: string, ...params: unknown[]) =>
    db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

  return { db, env, call, r2Deleted, one, all };
}

describe("DELETE /api/me", () => {
  test("owner は退会できない", async () => {
    const { call, one } = setup();
    const response = await call("ops", { email: "ops@example.com" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "cannot_delete_owner" });
    expect(one(`SELECT "status" FROM "user" WHERE "id" = 'ops'`)?.status).toBe("active");
  });

  test("メール不一致では何も消えない", async () => {
    const { call, one, all } = setup();
    const response = await call("alice", { email: "not-alice@example.com", dataDeletion: "delete_own" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "email_mismatch" });
    expect(one(`SELECT "status" FROM "user" WHERE "id" = 'alice'`)?.status).toBe("active");
    expect(all(`SELECT "id" FROM "tasks"`).map((r) => r.id).sort()).toEqual([
      "t-mine",
      "t-mine-comanage",
      "t-theirs",
    ]);
    expect(all(`SELECT "id" FROM "groups"`).length).toBe(3);
  });

  test("keep (email のみ) は従来通りメタ情報の匿名化だけでコンテンツは残る", async () => {
    const { call, one, all, r2Deleted } = setup();
    const response = await call("alice", { email: "alice@example.com" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; withdrawal: { mode: string } };
    expect(body.ok).toBe(true);
    expect(body.withdrawal.mode).toBe("keep");
    // ユーザーは匿名化され、所属は消えるがコンテンツは残る。
    expect(one(`SELECT "status" FROM "user" WHERE "id" = 'alice'`)?.status).toBe("suspended");
    expect(all(`SELECT "group_id" FROM "group_members" WHERE "user_id" = 'alice'`)).toEqual([]);
    expect(all(`SELECT "id" FROM "tasks"`).length).toBe(3);
    expect(all(`SELECT "id" FROM "attachments"`).length).toBe(2);
    expect(all(`SELECT "id" FROM "groups"`).length).toBe(3);
    expect(r2Deleted).toEqual([]);
  });

  test("delete_own は自分の作成物のみ消し、唯一メンバーのグループを削除する", async () => {
    const { call, all, r2Deleted } = setup();
    const response = await call("alice", { email: "alice@example.com", dataDeletion: "delete_own" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      withdrawal: { groups: { groupId: string; deletedGroup: boolean }[] };
    };
    expect(body.withdrawal.groups).toContainEqual({ groupId: "g-sole", deletedGroup: true });
    expect(body.withdrawal.groups).toContainEqual({ groupId: "g-shared", deletedGroup: false });

    // 自分のタスク・添付ファイル (+file_chunks) は消え、他人のものは残る。
    expect(all(`SELECT "id" FROM "tasks"`).map((r) => r.id)).toEqual(["t-theirs"]);
    expect(all(`SELECT "id" FROM "attachments"`).map((r) => r.id)).toEqual(["att-theirs"]);
    expect(all(`SELECT "id" FROM "file_chunks"`).map((r) => r.id)).toEqual(["chunk-theirs"]);
    // 自分のコメントは消え、他人のコメントは残る。
    expect(all(`SELECT "id" FROM "comments"`).map((r) => r.id)).toEqual(["c-theirs"]);
    // 自分のリアクション (他人のコメントへのもの含む) と自分のコメントへの他人のリアクションは消え、
    // 他人のリアクションは残る。
    expect(
      all(`SELECT "comment_id", "user_id", "emoji" FROM "comment_reactions"`).map(
        (r) => `${r.comment_id}:${r.user_id}:${r.emoji}`,
      ),
    ).toEqual(["c-theirs:bob:heart"]);
    // R2 は自分のファイルのキーだけ削除される。
    expect(r2Deleted).toEqual(["r2/mine.txt"]);
    // 唯一メンバーだったグループはグループ自体が消え、共有グループは残る。
    expect(all(`SELECT "id" FROM "groups"`).map((r) => r.id).sort()).toEqual([
      "g-comanage",
      "g-shared",
    ]);
    // 監査ログは削除されずに残る。
    expect(all(`SELECT "entity_id" FROM "audit_logs" WHERE "entity_type" = 'group'`).length).toBeGreaterThan(0);
  });

  test("delete_groups モードは検証で拒否され何も消えない", async () => {
    const { call, one, all } = setup();
    // 旧仕様の confirmGroups を付けても拒否される。
    const response = await call("alice", {
      email: "alice@example.com",
      dataDeletion: "delete_groups",
      confirmGroups: true,
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("invalid_body");
    expect(one(`SELECT "status" FROM "user" WHERE "id" = 'alice'`)?.status).toBe("active");
    expect(all(`SELECT "id" FROM "tasks"`).length).toBe(3);
    expect(all(`SELECT "id" FROM "comments"`).length).toBe(2);
    expect(all(`SELECT "id" FROM "groups"`).length).toBe(3);
    expect(all(`SELECT "group_id" FROM "group_members" WHERE "user_id" = 'alice'`).length).toBe(3);
  });
});
