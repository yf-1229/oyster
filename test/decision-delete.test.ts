import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * 決定事項削除 (DELETE /api/decisions/:id) の結合テスト。#69。
 * セッション解決は `x-test-user` で差し替え、それ以外 (権限・DB・監査ログ) は本物を通す。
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

import { decisionRoutes } from "../src/worker/routes/decisions";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('manager', 'Manager', 'manager@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('editor', 'Editor', 'editor@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('viewer', 'Viewer', 'viewer@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('outsider', 'Outsider', 'outsider@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES
      ('g9', '開発', 'org-default', 0, 'CODE1', ${NOW}, ${NOW}),
      ('g10', '企画', 'org-default', 1, 'CODE2', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g9', 'manager', 'active'), ('g9', 'editor', 'active'), ('g9', 'viewer', 'active'),
      ('g10', 'outsider', 'active');

    INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
    VALUES
      ('g9', 'manager', 'manage'), ('g9', 'editor', 'edit'), ('g9', 'viewer', 'view'),
      ('g10', 'outsider', 'edit');

    INSERT INTO "decisions"
      ("id", "title", "body", "decided_at", "pinned", "labels", "group_id", "org_id", "created_by", "created_at", "updated_at")
    VALUES
      ('d1', '値上げする', '', '2026-12-20', 0, '[]', 'g9', 'org-default', 'manager', ${NOW}, ${NOW}),
      ('d2', '据え置く', '', '2026-12-21', 0, '[]', 'g9', 'org-default', 'editor', ${NOW}, ${NOW});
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
  const app = new Hono();
  app.route("/decisions", decisionRoutes);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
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

function deletedAt(db: ReturnType<typeof newDatabase>, id: string): unknown {
  const row = db
    .prepare(`SELECT "deleted_at" FROM "decisions" WHERE "id" = ?`)
    .get(id) as { deleted_at: unknown };
  return row.deleted_at;
}

function deleteAuditCount(db: ReturnType<typeof newDatabase>, id: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS "n" FROM "audit_logs" WHERE "entity_type" = 'decision' AND "entity_id" = ? AND "action" = 'delete'`,
    )
    .get(id) as { n: number };
  return Number(row.n);
}

describe("決定事項の削除 (#69)", () => {
  test("グループを管理できるメンバーは削除でき、監査ログに delete/decision が残る", async () => {
    const { db, call } = setup();
    const res = await call("DELETE", "/decisions/d1", "manager");
    expect(res.status).toBe(204);
    expect(deletedAt(db, "d1")).not.toBeNull();
    expect(deleteAuditCount(db, "d1")).toBe(1);
    const audit = db
      .prepare(
        `SELECT "actor_id" FROM "audit_logs" WHERE "entity_type" = 'decision' AND "entity_id" = 'd1' AND "action" = 'delete'`,
      )
      .get() as { actor_id: string };
    expect(audit.actor_id).toBe("manager");
    // 他の決定事項は無傷
    expect(deletedAt(db, "d2")).toBeNull();
  });

  test("編集可・閲覧のみのメンバーは削除できない (403)", async () => {
    const { db, call } = setup();
    expect((await call("DELETE", "/decisions/d1", "editor")).status).toBe(403);
    expect((await call("DELETE", "/decisions/d1", "viewer")).status).toBe(403);
    expect(deletedAt(db, "d1")).toBeNull();
    expect(deleteAuditCount(db, "d1")).toBe(0);
  });

  test("そのグループに所属しないメンバーは削除できない (403)", async () => {
    const { db, call } = setup();
    // g2 のメンバー (edit) だが g1 には未所属
    expect((await call("DELETE", "/decisions/d1", "outsider")).status).toBe(403);
    expect(deletedAt(db, "d1")).toBeNull();
    expect(deleteAuditCount(db, "d1")).toBe(0);
  });

  test("削除後は一覧と単体の変更から見えない", async () => {
    const { call } = setup();
    expect((await call("DELETE", "/decisions/d1", "manager")).status).toBe(204);

    const list = (await (await call("GET", "/decisions?groupId=g9", "manager")).json()) as {
      decisions: Array<{ id: string }>;
    };
    expect(list.decisions.map((d) => d.id)).toEqual(["d2"]);

    // 単体取得に相当する変更ルートも 404 になる (論理削除は currentRow から除外される)
    expect((await call("PATCH", "/decisions/d1", "manager", { title: "x" })).status).toBe(404);
  });
});
