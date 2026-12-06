import { describe, expect, test } from "vitest";
import { getDb } from "../src/worker/db/client";
import { initialUserFields, joinInvitedGroup } from "../src/worker/registration";
import { newDatabase, TestD1 } from "./d1";

const owner = "owner@example.com";
const NOW = 1_700_000_000;

/** グループ g1 だけを持つ DB。招待コードは GROUPCODE1。 */
function setup() {
  const raw = newDatabase();
  raw.exec(`
    INSERT INTO "user" ("id", "name", "email", "role", "status", "created_at", "updated_at")
    VALUES
      ('owner', 'Owner', 'owner@example.com', 'owner', 'active', ${NOW}, ${NOW}),
      ('joiner', 'Joiner', 'joiner@example.com', 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "invite_code", "created_at", "updated_at")
    VALUES ('gx', 'Team', 'GROUPCODE1', ${NOW}, ${NOW});
  `);
  return { raw, db: getDb(new TestD1(raw) as unknown as D1Database) };
}

describe("invite-code signup", () => {
  test("有効なコードは承認待ちのグループ参加を作る", async () => {
    const { raw, db } = setup();
    const joined = await joinInvitedGroup(db, "joiner", " groupcode1 ");
    expect(joined?.group.id).toBe("gx");
    expect(
      raw.prepare('SELECT "group_id", "status" FROM "group_members" WHERE "user_id" = ?').get("joiner"),
    ).toEqual({ group_id: "gx", status: "pending" });
    // アカウント自体は登録直後から使える (承認待ちなのはグループ参加だけ)。
    expect(raw.prepare('SELECT "status" FROM "user" WHERE "id" = ?').get("joiner")).toEqual({
      status: "active",
    });
  });

  test("無効なコードでは参加も状態変更もしない", async () => {
    const { raw, db } = setup();
    await expect(joinInvitedGroup(db, "joiner", "BADCODE")).resolves.toBeNull();
    expect(raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get("joiner")).toEqual({
      n: 0,
    });
  });

  test("既に参加していれば二重に作らない", async () => {
    const { raw, db } = setup();
    await joinInvitedGroup(db, "joiner", "GROUPCODE1");
    await joinInvitedGroup(db, "joiner", "GROUPCODE1");
    expect(raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get("joiner")).toEqual({
      n: 1,
    });
  });
});

describe("initialUserFields", () => {
  test("登録した人は誰でもただの 1 ユーザーとして使える", () => {
    expect(initialUserFields("new@example.com", owner)).toEqual({ role: "guest", status: "active" });
  });

  test("オーナーは owner/active", () => {
    expect(initialUserFields("OWNER@example.com", owner)).toEqual({ role: "owner", status: "active" });
  });

  test("OWNER_EMAIL が無ければ誰も owner にならない", () => {
    expect(initialUserFields("owner@example.com", undefined)).toEqual({
      role: "guest",
      status: "active",
    });
  });
});
