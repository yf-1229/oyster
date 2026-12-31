import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";
import { TeamRoom } from "../src/worker/room";
import type { Bindings } from "../src/worker/types";

/**
 * リアルタイム broadcast のスコープ回帰テスト。
 * - groupId 指定はそのグループの active メンバーの接続だけに届く
 *   (非所属者・承認待ちメンバーには届かない)
 * - userId 指定はそのユーザーの接続だけ、global は全接続に届く
 * - スコープの無いイベントは 400 で誰にも届かない (fail-safe)
 */
const NOW = 1_700_000_000;

type FakeSocket = { send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

function setup() {
  const db = newDatabase();
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('u1', '所属者', 'u1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('u2', '別グループ', 'u2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('u3', '承認待ち', 'u3@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

    UPDATE "groups" SET "name" = 'グループ1', "org_id" = 'org-1', "invite_code" = 'CODE0000AA' WHERE "id" = 'g1';
    INSERT INTO "groups" ("id", "name", "org_id", "invite_code", "position", "created_at", "updated_at")
    VALUES ('g2', 'グループ2', 'org-2', 'CODE0000BB', 1, ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('g1', 'u1', 'active'),
      ('g2', 'u2', 'active'),
      ('g1', 'u3', 'pending');
  `);

  const sockets: Record<string, FakeSocket> = {
    "u:u1": { send: vi.fn(), close: vi.fn() },
    "u:u2": { send: vi.fn(), close: vi.fn() },
    "u:u3": { send: vi.fn(), close: vi.fn() },
  };
  const byTag = Object.fromEntries(
    Object.entries(sockets).map(([tag, socket]) => [tag, [socket as unknown as WebSocket]]),
  );
  const state = {
    getWebSockets: (tag?: string) =>
      tag ? (byTag[tag] ?? []) : Object.values(byTag).flat(),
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
  return { post, sockets };
}

describe("broadcast のグループスコープ", () => {
  test("所属する active メンバーの接続だけに届き、非所属・承認待ちは受け取らない", async () => {
    const { post, sockets } = setup();
    const response = await post({ entity: "task", id: "t1", action: "create", groupId: "g1" });
    expect(response.status).toBe(200);
    expect((await response.json()) as { clients: number }).toMatchObject({ clients: 1 });

    expect(sockets["u:u1"]!.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sockets["u:u1"]!.send.mock.calls[0]![0] as string)).toEqual({
      t: "mutation",
      entity: "task",
      id: "t1",
      action: "create",
    });
    expect(sockets["u:u2"]!.send).not.toHaveBeenCalled();
    expect(sockets["u:u3"]!.send).not.toHaveBeenCalled();
  });

  test("別グループ (g2) のイベントは g2 メンバーにだけ届く", async () => {
    const { post, sockets } = setup();
    const response = await post({ entity: "task", id: "t2", action: "update", groupId: "g2" });
    expect(response.status).toBe(200);
    expect(sockets["u:u2"]!.send).toHaveBeenCalledTimes(1);
    expect(sockets["u:u1"]!.send).not.toHaveBeenCalled();
    expect(sockets["u:u3"]!.send).not.toHaveBeenCalled();
  });
});

describe("broadcast のスコープ検証", () => {
  test("スコープの無いイベントは 400 で誰にも届かない", async () => {
    const { post, sockets } = setup();
    const response = await post({ entity: "task", id: "t3", action: "create" });
    expect(response.status).toBe(400);
    for (const socket of Object.values(sockets)) {
      expect(socket.send).not.toHaveBeenCalled();
    }
  });

  test("userId スコープはそのユーザーの接続だけに届く", async () => {
    const { post, sockets } = setup();
    const response = await post({ entity: "user", id: "u2", action: "update", userId: "u2" });
    expect(response.status).toBe(200);
    expect(sockets["u:u2"]!.send).toHaveBeenCalledTimes(1);
    expect(sockets["u:u1"]!.send).not.toHaveBeenCalled();
    expect(sockets["u:u3"]!.send).not.toHaveBeenCalled();
  });

  test("global スコープは全接続に届く (全体配信のお知らせ)", async () => {
    const { post, sockets } = setup();
    const response = await post({ entity: "news", id: "n1", action: "create", global: true });
    expect(response.status).toBe(200);
    expect((await response.json()) as { clients: number }).toMatchObject({ clients: 3 });
    for (const socket of Object.values(sockets)) {
      expect(socket.send).toHaveBeenCalledTimes(1);
    }
  });
});
