import { describe, expect, test, vi } from "vitest";
import { getAuth } from "../src/worker/auth";
import type { Bindings } from "../src/worker/types";
import { newDatabase, TestD1 } from "./d1";

const NOW = 1_700_000_000;
const OWNER = "owner@example.com";

/**
 * 本物の better-auth の create hook を通して、招待コード付きサインアップを再現する。
 * 本番 (https) は `__Host-` 接頭辞の cookie だけを見る。
 */
async function signUp({
  code,
  cookieName = "oclabo_group_invite",
  baseUrl = "http://localhost:5173",
}: { code?: string; cookieName?: string; baseUrl?: string } = {}) {
  const raw = newDatabase();
  raw.exec(`
    INSERT INTO "user" ("id", "name", "email", "role", "status", "created_at", "updated_at")
    VALUES ('owner', 'Owner', '${OWNER}', 'owner', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "invite_code", "created_at", "updated_at")
    VALUES ('gx', 'Team', 'GROUPCODE1', ${NOW}, ${NOW});
  `);
  const env = {
    DB: new TestD1(raw),
    BETTER_AUTH_URL: baseUrl,
    BETTER_AUTH_SECRET: "x".repeat(32),
    OWNER_EMAIL: OWNER,
  } as unknown as Bindings;
  const auth = getAuth(env);

  const logs: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((value) => {
    logs.push(String(value));
  });
  await auth.api.sendVerificationOTP({ body: { email: "new@example.com", type: "sign-in" } });
  log.mockRestore();
  const otp = JSON.parse(logs.find((line) => line.includes("verification_otp_dev"))!).code as string;

  const headers = new Headers();
  if (code) headers.set("cookie", `${cookieName}=${code}`);
  await auth.api.signInEmailOTP({
    body: { email: "new@example.com", otp },
    headers,
  });
  return raw;
}

function newUser(raw: ReturnType<typeof newDatabase>) {
  return raw
    .prepare('SELECT "id", "role", "status" FROM "user" WHERE "email" = ?')
    .get("new@example.com") as { id: string; role: string; status: string };
}

describe("signup with a group invite code", () => {
  test("コードが無ければグループ未所属のまま、すぐ使える", async () => {
    const raw = await signUp();
    const user = newUser(raw);
    expect(user.role).toBe("guest");
    expect(user.status).toBe("active");
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get(user.id),
    ).toEqual({ n: 0 });
  });

  test("有効なコードは承認待ちのグループ参加を作る", async () => {
    const raw = await signUp({ code: "GROUPCODE1" });
    const user = newUser(raw);
    expect(user.role).toBe("guest");
    expect(user.status).toBe("active");
    expect(
      raw
        .prepare('SELECT "group_id", "status" FROM "group_members" WHERE "user_id" = ?')
        .get(user.id),
    ).toEqual({ group_id: "gx", status: "pending" });
    // 監査ログにも残る
    expect(
      raw
        .prepare(
          `SELECT COUNT(*) AS "n" FROM "audit_logs" WHERE "entity_type" = 'groupMember' AND "action" = 'create'`,
        )
        .get(),
    ).toEqual({ n: 1 });
  });

  test("無効なコードは参加を作らず、アカウントは使える", async () => {
    const raw = await signUp({ code: "BADCODE" });
    const user = newUser(raw);
    expect(user.status).toBe("active");
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get(user.id),
    ).toEqual({ n: 0 });
  });

  test("本番 (https) は __Host- 接頭辞の cookie を読む", async () => {
    const raw = await signUp({
      code: "GROUPCODE1",
      cookieName: "__Host-oclabo_group_invite",
      baseUrl: "https://oyster.example.com",
    });
    const user = newUser(raw);
    expect(
      raw
        .prepare('SELECT "group_id", "status" FROM "group_members" WHERE "user_id" = ?')
        .get(user.id),
    ).toEqual({ group_id: "gx", status: "pending" });
  });

  test("本番 (https) は接頭辞なしの cookie を無視する (Domain で仕込まれた値)", async () => {
    const raw = await signUp({ code: "GROUPCODE1", baseUrl: "https://oyster.example.com" });
    const user = newUser(raw);
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get(user.id),
    ).toEqual({ n: 0 });
  });
});
