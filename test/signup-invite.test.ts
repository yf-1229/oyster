import { describe, expect, test, vi } from "vitest";
import { getAuth } from "../src/worker/auth";
import type { Bindings } from "../src/worker/types";
import { newDatabase, TestD1 } from "./d1";

const NOW = 1_700_000_000;
const OWNER = "owner@example.com";

/** 本物の better-auth の create hook を通して、招待コード付きサインアップを再現する。 */
async function signUp(inviteCookie?: string) {
  const raw = newDatabase();
  raw.exec(`
    INSERT INTO "user" ("id", "name", "email", "role", "status", "created_at", "updated_at")
    VALUES ('owner', 'Owner', '${OWNER}', 'owner', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "invite_code", "created_at", "updated_at")
    VALUES ('gx', 'Team', 'GROUPCODE1', ${NOW}, ${NOW});
  `);
  const env = {
    DB: new TestD1(raw),
    BETTER_AUTH_URL: "http://localhost:5173",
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
  if (inviteCookie) headers.set("cookie", `oclabo_group_invite=${inviteCookie}`);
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
    const raw = await signUp("GROUPCODE1");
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
    const raw = await signUp("BADCODE");
    const user = newUser(raw);
    expect(user.status).toBe("active");
    expect(
      raw.prepare('SELECT COUNT(*) AS "n" FROM "group_members" WHERE "user_id" = ?').get(user.id),
    ).toEqual({ n: 0 });
  });
});
