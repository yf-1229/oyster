import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * フェーズ1 敵対的テスト (観点1: 認可・グループ分離・IDOR/BOLA、
 * 観点6: WebSocket/broadcast、観点7: ファイルアクセス)。
 * - 他グループメンバー / 未所属 / 未認証による取得・変更・削除
 * - 同一グループ内の段階 (view / edit / manage) の権限逸脱
 * - タスクのグループ間付け替え (親子付け替え)
 * - broadcast のスコープ、匿名接続、購読付け替え、権限失効時の切断
 * - アップロードの種類・サイズ・ファイル名、ダウンロードの認可とヘッダ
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

import { decisionRoutes } from "../src/worker/routes/decisions";
import { taskRoutes } from "../src/worker/routes/tasks";
import { eventRoutes } from "../src/worker/routes/events";
import { logRoutes } from "../src/worker/routes/logs";
import { historyRoutes } from "../src/worker/routes/history";
import { exportRoutes } from "../src/worker/routes/export";
import { groupRoutes } from "../src/worker/routes/groups";
import { fileRoutes } from "../src/worker/routes/files";
import { TeamRoom } from "../src/worker/room";
import type { SessionUser } from "../src/shared/tasks";
import type { Bindings } from "../src/worker/types";
import { MAX_FILE_BYTES } from "../src/shared/limits";

const NOW = 1_700_000_000;

// ---------------------------------------------------------------------------
// API レベル (観点1 / 観点7)
// ---------------------------------------------------------------------------

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('mgr1', '管理者1', 'mgr1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('edt1', '編集者1', 'edt1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('view1', '閲覧者1', 'view1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('edt2', '別グループ編集者', 'edt2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('dual', '両グループ編集者', 'dual@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('stray', '未所属', 'stray@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "name" = 'グループ1', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';
    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g2', 'グループ2', 'org-2', 1, 'CODE0000BB', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'mgr1', 'active'), ('g1', 'edt1', 'active'), ('g1', 'view1', 'active'),
      ('g2', 'edt2', 'active'), ('g1', 'dual', 'active'), ('g2', 'dual', 'active'),
      ('g2', 'view1', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES
      ('g1', 'mgr1', 'manage'), ('g1', 'edt1', 'edit'), ('g1', 'view1', 'view'),
      ('g2', 'edt2', 'edit'), ('g1', 'dual', 'edit'), ('g2', 'dual', 'edit'),
      ('g2', 'view1', 'view');

    INSERT INTO "decisions"
      ("id", "title", "body", "decided_at", "pinned", "labels", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES ('d1', 'g1の決定', '', '2026-12-01', 0, '[]', 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW});

    INSERT INTO "tasks"
      ("id", "title", "status", "priority", "position", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES ('t1', 'g1のタスク', 'todo', 'medium', 0, 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW});

    INSERT INTO "events"
      ("id", "title", "starts_at", "labels", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES ('e1', 'g1の予定', '2026-12-31T10:00', '[]', 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW});

    INSERT INTO "minutes"
      ("id", "title", "held_at", "body_markdown", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES ('m1', 'g1の議事録', '2026-12-01', '# 内容', 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW});

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id", "uploaded_by", "created_at", "updated_at")
    VALUES
      ('f1', 'key-f1', 'g1の文書.md', 'text/markdown', 3, 'todo', 0, 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW}),
      ('f2', 'key-f2', 'g2のファイル.txt', 'text/plain', 3, 'todo', 0, 'g2', 'org-2', 'edt2', ${NOW}, ${NOW});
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

  const filesStore = new Map<string, Uint8Array>();
  const FILES = {
    put: vi.fn(async (key: string, value: unknown) => {
      const bytes =
        value instanceof ReadableStream
          ? new Uint8Array(await new Response(value).arrayBuffer())
          : (value as Uint8Array);
      filesStore.set(key, bytes);
    }),
    get: vi.fn(async (key: string) => {
      const bytes = filesStore.get(key);
      if (!bytes) return null;
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    }),
  };

  const app = new Hono();
  app.route("/decisions", decisionRoutes);
  app.route("/tasks", taskRoutes);
  app.route("/events", eventRoutes);
  app.route("/logs", logRoutes);
  app.route("/history", historyRoutes);
  app.route("/export", exportRoutes);
  app.route("/groups", groupRoutes);
  app.route("/files", fileRoutes);

  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    BETTER_AUTH_URL: "https://oclabo.test",
    TEST_USER: userFor,
    TEST_ORG_IDS: orgIdsFor,
    FILES,
    UPLOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    GUEST_RATE_LIMIT: { limit: async () => ({ success: true }) },
  } as unknown as Bindings;

  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => {
      void Promise.resolve(promise).catch(() => undefined);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;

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
      executionCtx,
    );

  const upload = (user: string, file: File, groupId = "g1") => {
    const form = new FormData();
    form.set("groupId", groupId);
    form.set("file", file);
    return app.request(
      "/files",
      { method: "POST", headers: { "x-test-user": user }, body: form },
      env,
      executionCtx,
    );
  };

  return { db, call, upload, filesStore, env };
}

const taskBody = { title: "新規タスク", groupId: "g1" };
const minuteBody = { title: "新規議事録", heldAt: "2026-12-30", groupId: "g1" };
const decisionBody = { title: "新規決定", decidedAt: "2026-12-30", groupId: "g1" };

describe("観点1: 他グループメンバーによる取得・変更・削除 (IDOR/BOLA)", () => {
  test("別グループのメンバーは g1 の一覧を読めない", async () => {
    const { call } = setup();
    expect((await call("/decisions?groupId=g1", "edt2")).status).toBe(403);
    expect((await call("/logs/minutes?groupId=g1", "edt2")).status).toBe(403);
    expect((await call("/groups/g1", "edt2")).status).toBe(403);
    expect((await call("/files?groupId=g1", "edt2")).status).toBe(403);
    expect((await call("/tasks?groupId=g1", "edt2")).status).toBe(403);
  });

  test("別グループのメンバーは g1 の資源を変更・削除できない", async () => {
    const { call } = setup();
    expect((await call("/decisions/d1", "edt2", { title: "x" }, "PATCH")).status).toBe(404);
    expect((await call("/decisions/d1", "edt2", undefined, "DELETE")).status).toBe(404);
    expect((await call("/tasks/t1", "edt2", { title: "x" }, "PATCH")).status).toBe(404);
    expect((await call("/tasks/t1", "edt2", undefined, "DELETE")).status).toBe(404);
    expect((await call("/events/e1/attendance", "edt2", { status: "yes" }, "PUT")).status).toBe(404);
    expect((await call("/logs/minutes/m1", "edt2", { title: "x" }, "PATCH")).status).toBe(404);
    expect((await call("/logs/minutes/m1", "edt2", undefined, "DELETE")).status).toBe(404);
  });

  test("別グループのメンバーは g1 への作成・エクスポートもできない", async () => {
    const { call } = setup();
    expect((await call("/tasks", "edt2", taskBody, "POST")).status).toBe(403);
    expect((await call("/decisions", "edt2", decisionBody, "POST")).status).toBe(403);
    expect((await call("/logs/minutes", "edt2", minuteBody, "POST")).status).toBe(403);
    expect((await call("/export", "edt2", { types: ["tasks"], groupId: "g1" }, "POST")).status).toBe(403);
  });

  test("未所属ユーザーは g1 の資源に一切アクセスできない", async () => {
    const { call } = setup();
    expect((await call("/decisions?groupId=g1", "stray")).status).toBe(403);
    expect((await call("/decisions/d1", "stray", { title: "x" }, "PATCH")).status).toBe(404);
    expect((await call("/tasks", "stray", taskBody, "POST")).status).toBe(403);
    expect((await call("/export", "stray", { types: ["tasks"], groupId: "g1" }, "POST")).status).toBe(403);
    expect((await call("/groups/g1", "stray")).status).toBe(403);
  });

  test("未認証は主要ルートで 401", async () => {
    const { call } = setup();
    expect((await call("/decisions", null)).status).toBe(401);
    expect((await call("/tasks/t1", null, { title: "x" }, "PATCH")).status).toBe(401);
    expect((await call("/history", null)).status).toBe(401);
    expect((await call("/export", null, { types: ["tasks"], groupId: "g1" }, "POST")).status).toBe(401);
    expect((await call("/groups", null)).status).toBe(401);
    expect((await call("/files/f1", null)).status).toBe(401);
  });
});

describe("観点1: 監査ログ・ロールバックは対象グループの manage のみ", () => {
  test("閲覧は manage のみ、ロールバックも manage のみで非 manage・他グループは 403", async () => {
    const { db, call } = setup();
    const created = await call("/decisions", "mgr1", decisionBody, "POST");
    expect(created.status).toBe(201);
    const log = db
      .prepare(`SELECT "id" FROM "audit_logs" WHERE "entity_type" = 'decision' AND "action" = 'create' ORDER BY "created_at" DESC LIMIT 1`)
      .get() as { id: string };

    const asMgr = await call("/history?groupId=g1", "mgr1");
    expect(asMgr.status).toBe(200);
    expect(((await asMgr.json()) as { logs: Array<{ id: string }> }).logs.map((l) => l.id)).toContain(log.id);

    // edit 段階・別グループ・未所属は manage でないので空
    for (const user of ["edt1", "edt2", "stray"]) {
      const res = await call("/history?groupId=g1", user);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { logs: unknown[] }).logs).toEqual([]);
    }

    expect((await call(`/history/${log.id}/rollback`, "edt1", {}, "POST")).status).toBe(403);
    expect((await call(`/history/${log.id}/rollback`, "edt2", {}, "POST")).status).toBe(403);
    expect((await call(`/history/${log.id}/rollback`, "stray", {}, "POST")).status).toBe(403);

    const ok = await call(`/history/${log.id}/rollback`, "mgr1", {}, "POST");
    expect(ok.status).toBe(200);
    expect(
      db.prepare(`SELECT "id" FROM "decisions" WHERE "title" = '新規決定' AND "deleted_at" IS NULL`).get(),
    ).toBeUndefined();
  });
});

describe("観点1: メンバー管理・招待コードはグループの manage のみ", () => {
  test("段階変更・除外・コード再発行・権限一覧は manage 以外 403", async () => {
    const { call } = setup();
    for (const user of ["edt1", "edt2", "view1"]) {
      expect(
        (await call("/groups/g1/members/view1/level", user, { level: "manage" }, "PUT")).status,
      ).toBe(403);
      expect((await call("/groups/g1/members/view1", user, undefined, "DELETE")).status).toBe(403);
      expect((await call("/groups/g1/invite-code/rotate", user, {}, "POST")).status).toBe(403);
      expect((await call("/groups/g1/permissions", user)).status).toBe(403);
    }
    expect(
      (await call("/groups/g1/members/view1/level", "mgr1", { level: "edit" }, "PUT")).status,
    ).toBe(200);
  });
});

describe("観点1: 同一グループ内の段階 (view / edit / manage) の逸脱", () => {
  test("view 段階は読める・出欠できるが作成・編集・削除・エクスポートできない", async () => {
    const { call } = setup();
    expect((await call("/decisions?groupId=g1", "view1")).status).toBe(200);
    expect((await call("/logs/minutes?groupId=g1", "view1")).status).toBe(200);
    expect((await call("/events/e1/attendance", "view1", { status: "yes" }, "PUT")).status).toBe(200);
    expect((await call("/tasks", "view1", taskBody, "POST")).status).toBe(403);
    expect((await call("/tasks/t1", "view1", { title: "x" }, "PATCH")).status).toBe(403);
    expect((await call("/tasks/t1", "view1", undefined, "DELETE")).status).toBe(403);
    expect((await call("/decisions/d1", "view1", { title: "x" }, "PATCH")).status).toBe(403);
    expect((await call("/logs/minutes/m1", "view1", { title: "x" }, "PATCH")).status).toBe(403);
    expect((await call("/export", "view1", { types: ["tasks"], groupId: "g1" }, "POST")).status).toBe(403);
  });

  test("edit 段階は作成・編集できるが削除・ロールバック・エクスポートはできない", async () => {
    const { db, call } = setup();
    expect((await call("/tasks", "edt1", taskBody, "POST")).status).toBe(201);
    expect((await call("/tasks/t1", "edt1", { title: "更新" }, "PATCH")).status).toBe(200);
    expect((await call("/logs/minutes", "edt1", minuteBody, "POST")).status).toBe(201);
    expect((await call("/tasks/t1", "edt1", undefined, "DELETE")).status).toBe(403);
    expect((await call("/decisions/d1", "edt1", undefined, "DELETE")).status).toBe(403);
    expect((await call("/logs/minutes/m1", "edt1", undefined, "DELETE")).status).toBe(403);
    expect((await call("/export", "edt1", { types: ["tasks"], groupId: "g1" }, "POST")).status).toBe(403);
    const log = db
      .prepare(`SELECT "id" FROM "audit_logs" WHERE "entity_type" = 'task' AND "action" = 'create' LIMIT 1`)
      .get() as { id: string };
    expect((await call(`/history/${log.id}/rollback`, "edt1", {}, "POST")).status).toBe(403);
  });
});

describe("観点1: タスクのグループ間付け替え", () => {
  test("両グループで編集権があれば移動でき、org も移動先に揃う", async () => {
    const { db, call } = setup();
    const res = await call("/tasks/t1", "dual", { groupId: "g2" }, "PATCH");
    expect(res.status).toBe(200);
    expect(db.prepare(`SELECT "group_id", "org_id" FROM "tasks" WHERE "id" = 't1'`).get()).toEqual({
      group_id: "g2",
      org_id: "org-2",
    });
  });

  test("移動先グループで編集権がなければ 403 で移動しない", async () => {
    const { db, call } = setup();
    // view1 は g1 で view、g2 でも view。g1 のタスクを g2 に移す権がない。
    const res = await call("/tasks/t1", "view1", { groupId: "g2" }, "PATCH");
    expect(res.status).toBe(403);
    expect(db.prepare(`SELECT "group_id" FROM "tasks" WHERE "id" = 't1'`).get()).toEqual({
      group_id: "g1",
    });
  });

  test("移動先グループの非メンバーが担当に残る移動は 400 で拒否される", async () => {
    const { db, call } = setup();
    db.exec(`INSERT INTO "task_assignees" ("task_id", "user_id") VALUES ('t1', 'edt1');`);
    const res = await call("/tasks/t1", "dual", { groupId: "g2" }, "PATCH");
    expect(res.status).toBe(400);
    expect(db.prepare(`SELECT "group_id" FROM "tasks" WHERE "id" = 't1'`).get()).toEqual({
      group_id: "g1",
    });
  });
});

// ---------------------------------------------------------------------------
// WebSocket / broadcast (観点6)
// ---------------------------------------------------------------------------

type FakeSocket = { send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

function roomSetup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('u1', 'g1メンバー', 'u1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('u2', 'g2メンバー', 'u2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "name" = 'グループ1', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';
    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES ('g2', 'グループ2', 'org-2', 1, 'CODE0000BB', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES ('g1', 'u1', 'active'), ('g2', 'u2', 'active');
    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES ('g1', 'u1', 'edit'), ('g2', 'u2', 'edit');

    INSERT INTO "attachments"
      ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id", "uploaded_by", "created_at", "updated_at", "body_markdown")
    VALUES
      ('f1', 'key-f1', 'g1.md', 'text/markdown', 2, 'todo', 0, 'g1', 'org-1', 'u1', ${NOW}, ${NOW}, '# g1'),
      ('f2', 'key-f2', 'g2.txt', 'text/plain', 2, 'todo', 0, 'g2', 'org-2', 'u2', ${NOW}, ${NOW}, NULL);
  `);

  const sockets: Record<string, FakeSocket> = {
    "u:u1": { send: vi.fn(), close: vi.fn() },
    "u:u1b": { send: vi.fn(), close: vi.fn() },
    "u:u2": { send: vi.fn(), close: vi.fn() },
    "u:anonymous": { send: vi.fn(), close: vi.fn() },
  };
  // u:u1 タグには 2 本のソケット (同じユーザーの別接続) をぶら下げる。
  const byTag: Record<string, WebSocket[]> = {
    "u:u1": [sockets["u:u1"] as unknown as WebSocket, sockets["u:u1b"] as unknown as WebSocket],
    "u:u2": [sockets["u:u2"] as unknown as WebSocket],
    "u:anonymous": [sockets["u:anonymous"] as unknown as WebSocket],
  };
  const state = {
    getWebSockets: (tag?: string) => (tag ? (byTag[tag] ?? []) : Object.values(byTag).flat()),
    acceptWebSocket: () => {},
  } as unknown as DurableObjectState;
  const env = { DB: new TestD1(db) as unknown as D1Database } as unknown as Bindings;
  const room = new TeamRoom(state, env);
  const post = (event: unknown) =>
    room.fetch(
      new Request("https://team-room/broadcast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
      }),
    );
  const message = (tag: string, payload: unknown) =>
    room.webSocketMessage(
      sockets[tag] as unknown as WebSocket,
      JSON.stringify(payload),
    );
  const sent = (tag: string) =>
    (sockets[tag]!.send.mock.calls as unknown as Array<[string]>).map(([raw]) => JSON.parse(raw));
  return { db, post, message, sockets, sent };
}

describe("観点6: broadcast のスコープと匿名接続", () => {
  test("匿名タグの接続はグループイベントを受け取らず、global は受け取る", async () => {
    const { post, sockets } = roomSetup();
    const res = await post({ entity: "task", id: "t1", action: "create", groupId: "g1" });
    expect(res.status).toBe(200);
    expect(sockets["u:u1"]!.send).toHaveBeenCalledTimes(1);
    expect(sockets["u:u2"]!.send).not.toHaveBeenCalled();
    expect(sockets["u:anonymous"]!.send).not.toHaveBeenCalled();

    const global = await post({ entity: "news", id: "n1", action: "create", global: true });
    expect(global.status).toBe(200);
    expect(sockets["u:anonymous"]!.send).toHaveBeenCalledTimes(1);
  });

  test("タグの無いソケットは他人の user クレームを受け付けない", async () => {
    const { message, sent } = roomSetup();
    await message("u:u1", { t: "join", doc: "file:f1", user: { id: "u2", name: "成り済まし" } });
    expect(sent("u:u1")).toEqual([]);
  });
});

describe("観点6: 文書購読 (join) のグループ分離と付け替え", () => {
  test("他グループの文書への join は拒否され init が送られない", async () => {
    const { message, sent } = roomSetup();
    await message("u:u1", { t: "join", doc: "file:f2", user: { id: "u1", name: "g1メンバー" } });
    const messages = sent("u:u1");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ t: "error", doc: "file:f2", code: "forbidden" });
  });

  test("join 成功後に別グループの文書へ付け替えようとしても元の文書のまま", async () => {
    const { message, sent } = roomSetup();
    await message("u:u1", { t: "join", doc: "file:f1", user: { id: "u1", name: "g1メンバー" } });
    expect(sent("u:u1").some((m) => m.t === "init")).toBe(true);

    await message("u:u1", { t: "join", doc: "file:f2", user: { id: "u1", name: "g1メンバー" } });
    expect(sent("u:u1").at(-1)).toMatchObject({ t: "error", code: "forbidden" });

    // 付け替えが拒否されたので、f2 のカーソルは無視される。
    const before = sent("u:u1").length;
    await message("u:u1", { t: "cur", doc: "file:f2", block: "b", pos: 1 });
    expect(sent("u:u1")).toHaveLength(before);
    // セッションは f1 のままなので、f1 のカーソルは送信者以外の同文書接続 (u:u1b) に peers を送る。
    await message("u:u1b", { t: "join", doc: "file:f1", user: { id: "u1", name: "g1メンバー" } });
    expect(sent("u:u1b").some((m) => m.t === "init")).toBe(true);
    await message("u:u1", { t: "cur", doc: "file:f1", block: "b", pos: 1 });
    const peerMsg = sent("u:u1b").at(-1);
    expect(peerMsg).toMatchObject({ t: "peers", doc: "file:f1" });
    expect(peerMsg.peers).toHaveLength(1);
  });

  test("所属から外れた後の permission イベントでセッションが切断される", async () => {
    const { db, post, message, sockets, sent } = roomSetup();
    await message("u:u1", { t: "join", doc: "file:f1", user: { id: "u1", name: "g1メンバー" } });
    expect(sent("u:u1").some((m) => m.t === "init")).toBe(true);

    db.exec(`DELETE FROM "group_members" WHERE "group_id" = 'g1' AND "user_id" = 'u1';`);
    const res = await post({ entity: "permission", id: "g1", action: "update", groupId: "g1" });
    expect(res.status).toBe(200);
    expect(sent("u:u1").at(-1)).toMatchObject({ t: "error", code: "forbidden" });
    expect(sockets["u:u1"]!.close).toHaveBeenCalledWith(1008, "forbidden");
  });
});

// ---------------------------------------------------------------------------
// ファイル (観点7)
// ---------------------------------------------------------------------------

describe("観点7: アップロードの種類・サイズ・ファイル名", () => {
  test("テキストのアップロードは成功し、ファイル名のパス区切りは潰される", async () => {
    const { db, upload } = setup();
    const res = await upload("edt1", new File(["hello test"], "..\\../evil.txt", { type: "text/plain" }));
    expect(res.status).toBe(201);
    const row = db
      .prepare(`SELECT "filename", "content_type", "r2_key" FROM "attachments" ORDER BY "created_at" DESC LIMIT 1`)
      .get() as { filename: string; content_type: string; r2_key: string };
    expect(row.filename).not.toMatch(/[\\/]/);
    expect(row.filename).toContain("evil.txt");
    expect(row.r2_key.startsWith("attachments/")).toBe(true);
    expect(row.content_type).toBe("text/plain");
  });

  test("上限超えのファイルは 413、空ファイルは 400", async () => {
    const { upload } = setup();
    const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], "big.bin", {
      type: "application/octet-stream",
    });
    expect((await upload("edt1", big)).status).toBe(413);
    const empty = new File([], "empty.txt", { type: "text/plain" });
    expect((await upload("edt1", empty)).status).toBe(400);
  });

  test("実行ファイルの先頭バイトは 400、画像申告と実体の不一致も 400", async () => {
    const { upload } = setup();
    const mz = new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x01])], "evil.exe", {
      type: "application/octet-stream",
    });
    expect((await upload("edt1", mz)).status).toBe(400);
    const fakePng = new File(["not an image"], "fake.png", { type: "image/png" });
    expect((await upload("edt1", fakePng)).status).toBe(400);
  });

  test("実体が PNG なら画像申告で通り contentType は実体由来、SVG 申告は通す", async () => {
    const { db, upload } = setup();
    const png = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
      "real.png",
      { type: "image/png" },
    );
    const res = await upload("edt1", png);
    expect(res.status).toBe(201);
    const row = db
      .prepare(`SELECT "content_type" FROM "attachments" ORDER BY "created_at" DESC LIMIT 1`)
      .get() as { content_type: string };
    expect(row.content_type).toBe("image/png");

    const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "icon.svg", {
      type: "image/svg+xml",
    });
    expect((await upload("edt1", svg)).status).toBe(201);
  });

  test("view 段階でもアップロードはできない (file.upload は edit 以上)", async () => {
    const { upload } = setup();
    const res = await upload("view1", new File(["x"], "a.txt", { type: "text/plain" }));
    expect(res.status).toBe(403);
  });
});

describe("観点7: ダウンロードの認可とヘッダ", () => {
  test("グループメンバーはダウンロードでき、安全なヘッダが付く", async () => {
    const { db, call, filesStore } = setup();
    filesStore.set("key-f1", new TextEncoder().encode("# g1"));
    const res = await call("/files/f1/download", "edt1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename\*=UTF-8''/);
    expect(res.headers.get("content-disposition")).toContain(encodeURIComponent("g1の文書.md"));
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("# g1");
    expect(db.prepare(`SELECT "id" FROM "attachments" WHERE "id" = 'f1'`).get()).toBeDefined();
  });

  test("markdown は拡張子が無いと .md が付き、リンク型は 404、view でも読める", async () => {
    const { db, call, filesStore } = setup();
    db.exec(`
      UPDATE "attachments" SET "filename" = 'notes' WHERE "id" = 'f1';
      INSERT INTO "attachments"
        ("id", "r2_key", "filename", "content_type", "size", "status", "position", "group_id", "org_id", "uploaded_by", "created_at", "updated_at", "url")
      VALUES ('flink', '', 'リンク', 'text/uri-list', 0, 'todo', 1, 'g1', 'org-1', 'mgr1', ${NOW}, ${NOW}, 'https://example.com/');
    `);
    filesStore.set("key-f1", new TextEncoder().encode("x"));
    const res = await call("/files/f1/download", "view1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(encodeURIComponent("notes.md"));
    expect((await call("/files/flink/download", "mgr1")).status).toBe(404);
  });
});
