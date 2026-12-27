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

import { fileRoutes } from "../src/worker/routes/files";
import { surveyRoutes } from "../src/worker/routes/surveys";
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
      ('g3', '別組織', 'org-other', 2, 'OTHERCODE1', ${NOW}, ${NOW}),
      -- 旧データの「1 組織に複数グループ」。同じ組織の別グループは見えてはいけない。
      ('g4', '同じ組織の別グループ', 'org-default', 3, 'GROUPCODE4', ${NOW}, ${NOW});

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

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id",
       "uploaded_by", "created_at", "updated_at")
    VALUES
      ('file-mine', 'k1', 'mine.pdf', 'application/pdf', 1, 'todo', 0, 'g1', 'org-default', 'peer', ${NOW}, ${NOW}),
      ('file-other', 'k2', 'other.pdf', 'application/pdf', 1, 'todo', 0, 'g3', 'org-other', 'stray', ${NOW}, ${NOW});

    INSERT INTO "surveys"
      ("id", "title", "file_name", "row_count", "columns", "r2_key", "group_id", "org_id", "created_by", "created_at")
    VALUES
      ('s-mine', '自分のアンケート', 'a.csv', 1, '[]', 'sk1', 'g1', 'org-default', 'peer', ${NOW}),
      ('s-other', '他組織のアンケート', 'b.csv', 1, '[]', 'sk2', 'g3', 'org-other', 'stray', ${NOW}),
      ('s-legacy', '同じ組織の別グループのアンケート', 'c.csv', 1, '[]', 'sk3', 'g4', 'org-default', 'stray', ${NOW});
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
  app.route("/tasks", taskRoutes);
  app.route("/files", fileRoutes);
  app.route("/surveys", surveyRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
  };
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void promise;
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const call = (path: string, user: string, body?: unknown, method = "GET") =>
    app.request(
      path,
      {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
      executionCtx,
    );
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

describe("書き込み先のスコープ", () => {
  test("並べ替えは、見えない組織の id を混ぜても相手の行を動かさない", async () => {
    const { db, call } = setup();
    const response = await call(
      "/files/order",
      "peer",
      { status: "done", ids: ["file-other"] },
      "PATCH",
    );
    expect(response.status).toBe(204);
    expect(
      db
        .prepare('SELECT "status", "position" FROM "attachments" WHERE "id" = ?')
        .get("file-other"),
    ).toEqual({ status: "todo", position: 0 });
    // 自分のファイルはこれまで通り動く
    expect(
      (
        await call("/files/order", "peer", { status: "done", ids: ["file-mine"] }, "PATCH")
      ).status,
    ).toBe(204);
    expect(
      db.prepare('SELECT "status" FROM "attachments" WHERE "id" = ?').get("file-mine"),
    ).toEqual({ status: "done" });
  });

  test("アンケート一覧は承認済みの所属グループだけを返す", async () => {
    const { call } = setup();
    const response = await call("/surveys", "peer");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { surveys: Array<{ title: string }> };
    expect(body.surveys.map((survey) => survey.title)).toEqual(["自分のアンケート"]);
  });

  test("管理権限で共有と停止ができ、旧オリジンでも重複せず別グループを巻き込まない", async () => {
    const { db, call } = setup();
    db.exec(`
      UPDATE "group_member_levels" SET "level" = 'manage' WHERE "group_id" = 'g1' AND "user_id" = 'peer';
      UPDATE "attachments" SET "position" = 99 WHERE "id" = 'file-other';
      UPDATE "attachments" SET "url" = 'https://old.example.com/groups/g2?survey=s-mine' WHERE "id" = 'file-mine';
      INSERT INTO "attachments"
        ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id",
         "uploaded_by", "created_at", "updated_at", "url")
      VALUES
        ('manual-lookalike', '', '手動リンク', 'text/uri-list', 0, 'todo', -5, 'g1', 'org-default',
         'peer', ${NOW}, ${NOW}, 'https://outside.example.com/groups/g1?survey=s-mine');
    `);
    const shared = await call("/surveys/s-mine/share", "peer", { groupId: "g1" }, "POST");
    expect(shared.status).toBe(201);
    const body = (await shared.json()) as { attachmentId: string; url: string; position?: number };
    expect(body.url).toBe("/groups/g1?survey=s-mine");
    expect(
      db.prepare('SELECT "position" FROM "attachments" WHERE "id" = ?').get(body.attachmentId),
    ).toEqual({ position: 1 });

    db.prepare('UPDATE "attachments" SET "url" = ? WHERE "id" = ?').run(
      "https://old.example.com/groups/g1?survey=s-mine&download=1",
      body.attachmentId,
    );
    const again = await call("/surveys/s-mine/share", "peer", { groupId: "g1" }, "POST");
    expect(again.status).toBe(200);
    expect(((await again.json()) as { attachmentId: string }).attachmentId).toBe(body.attachmentId);

    const stopped = await call("/surveys/s-mine/share?groupId=g1", "peer", undefined, "DELETE");
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toMatchObject({ shared: false, removed: 1 });
    expect(
      db.prepare('SELECT "deleted_at" FROM "attachments" WHERE "id" = ?').get(body.attachmentId),
    ).toEqual({ deleted_at: expect.any(Number) });
    // 別グループや外部オリジンの似た手動リンクは、共有カードとみなして削除しない。
    expect(
      db.prepare('SELECT "deleted_at" FROM "attachments" WHERE "id" = \'file-mine\'').get(),
    ).toEqual({ deleted_at: null });
    expect(
      db.prepare('SELECT "deleted_at" FROM "attachments" WHERE "id" = \'manual-lookalike\'').get(),
    ).toEqual({ deleted_at: null });

    const reshared = await call("/surveys/s-mine/share", "peer", { groupId: "g1" }, "POST");
    expect(reshared.status).toBe(201);
    expect(((await reshared.json()) as { attachmentId: string }).attachmentId).toBe(body.attachmentId);
    expect(
      db.prepare('SELECT "deleted_at" FROM "attachments" WHERE "id" = ?').get(body.attachmentId),
    ).toEqual({ deleted_at: null });
  });

  test("編集・閲覧権限ではアンケートの共有も停止もできない", async () => {
    const { db, call } = setup();
    db.exec('UPDATE "group_member_levels" SET "level" = \'manage\' WHERE "group_id" = \'g1\' AND "user_id" = \'peer\'');
    const shared = await call("/surveys/s-mine/share", "peer", { groupId: "g1" }, "POST");
    expect(shared.status).toBe(201);

    for (const level of ["edit", "view"]) {
      db.exec(`UPDATE "group_member_levels" SET "level" = '${level}' WHERE "group_id" = 'g1' AND "user_id" = 'peer'`);
      expect(
        (await call("/surveys/s-mine/share", "peer", { groupId: "g1" }, "POST")).status,
      ).toBe(403);
      expect(
        (await call("/surveys/s-mine/share?groupId=g1", "peer", undefined, "DELETE")).status,
      ).toBe(403);
    }
  });

  test("別グループと body の groupId 不一致は共有も停止も拒否する", async () => {
    const { call } = setup();
    expect((await call("/surveys/s-other/share", "peer", { groupId: "g3" }, "POST")).status).toBe(403);
    expect((await call("/surveys/s-legacy/share", "peer", { groupId: "g4" }, "POST")).status).toBe(403);
    expect((await call("/surveys/s-mine/share", "peer", { groupId: "g2" }, "POST")).status).toBe(403);
    expect((await call("/surveys/s-mine/share?groupId=g2", "peer", undefined, "DELETE")).status).toBe(403);
  });

  test("タスク一覧は明示的な担当とワイルドカード展開を分けて返す", async () => {
    const { db, call } = setup();
    db.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES ('mate', 'Mate', 'mate@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});
      INSERT INTO "group_members" ("group_id", "user_id", "status") VALUES ('g1', 'mate', 'active');
      INSERT INTO "task_assignees" ("task_id", "user_id") VALUES ('t1', 'peer');
      UPDATE "tasks" SET "assignee_selectors" = '[\"all\"]' WHERE "id" = 't1';
    `);
    const response = await call("/tasks?groupId=g1", "peer");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      tasks: Array<{ id: string; assigneeIds: string[]; directAssigneeIds: string[] }>;
    };
    const task = body.tasks.find((item) => item.id === "t1");
    expect(task?.directAssigneeIds).toEqual(["peer"]);
    expect(new Set(task?.assigneeIds)).toEqual(new Set(["peer", "mate"]));

    const patched = await call("/tasks/t1", "peer", { status: "doing" }, "PATCH");
    expect(patched.status).toBe(200);
    const updated = (await patched.json()) as {
      task: { assigneeIds: string[]; directAssigneeIds: string[] };
    };
    expect(updated.task.directAssigneeIds).toEqual(["peer"]);
    expect(new Set(updated.task.assigneeIds)).toEqual(new Set(["peer", "mate"]));
  });
});
