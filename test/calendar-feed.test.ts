import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import { newDatabase, TestD1 } from "./d1";

/**
 * iCal 購読フィード (管理 API + 認証不要フィード本体) の結合テストと、
 * src/shared/ical.ts の純粋関数テスト。
 * セッション解決は `x-test-user` で差し替え、それ以外 (DB・トークン照合) は本物を通す。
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

import { calendarFeedIcsHandler, calendarFeedRoutes } from "../src/worker/routes/calendar-feed";
import { generateFeedToken, isFeedTokenFormat, sha256Hex } from "../src/worker/tokens";
import {
  buildIcsFeed,
  escapeIcsText,
  eventOverlapsFeedWindow,
  foldIcsLine,
  jstToIcsUtc,
  type IcalEvent,
} from "../src/shared/ical";
import type { SessionUser } from "../src/shared/tasks";

const NOW = 1_700_000_000;
const JST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 現在から offsetMs 後の JST "YYYY-MM-DDTHH:mm"。 */
function jst(offsetMs = 0): string {
  return new Date(Date.now() + JST_MS + offsetMs).toISOString().slice(0, 16);
}

function setup() {
  const db = newDatabase();
  const dayAgo40 = Date.now() - 40 * DAY_MS;
  db.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
    VALUES
      ('u1', 'U1', 'u1@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('u2', 'U2', 'u2@example.com', 1, 'guest', 'active', ${NOW}, ${NOW}),
      ('u3', 'U3', 'u3@example.com', 1, 'guest', 'suspended', ${NOW}, ${NOW}),
      ('u4', 'U4', 'u4@example.com', 0, 'guest', 'active', ${NOW}, ${NOW});

    INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
    VALUES
      ('ga', 'グループ1', 'org-default', 0, 'CODE1', ${NOW}, ${NOW}),
      ('gb', 'グループ2', 'org-default', 1, 'CODE2', ${NOW}, ${NOW}),
      ('gc', 'グループ3', 'org-default', 2, 'CODE3', ${NOW}, ${NOW});

    INSERT INTO "group_members" ("group_id", "user_id", "status")
    VALUES
      ('ga', 'u1', 'active'), ('ga', 'u2', 'active'),
      ('ga', 'u3', 'active'), ('ga', 'u4', 'active'),
      ('gb', 'u1', 'pending');

    INSERT INTO "events"
      ("id", "title", "starts_at", "ends_at", "group_id", "created_by", "created_at", "updated_at", "deleted_at")
    VALUES
      ('e-own',  '自分のグループの予定', '${jst(DAY_MS)}',  '${jst(DAY_MS + 3600_000)}', 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-esc',  '打ち合わせ, 要望; メモ', '${jst(2 * DAY_MS)}', NULL, 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-long', '長期イベント', '${jst(-40 * DAY_MS)}', '${jst(DAY_MS)}', 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-edge-past', '境界の過去イベント', '${jst(-29 * DAY_MS)}', NULL, 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-pend', 'pending グループの予定', '${jst(DAY_MS)}', NULL, 'gb', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-other', '非メンバー グループの予定', '${jst(DAY_MS)}', NULL, 'gc', 'u2', ${NOW}, ${NOW}, NULL),
      ('e-del',  '削除済みイベント', '${jst(DAY_MS)}', NULL, 'ga', 'u1', ${NOW}, ${NOW}, ${dayAgo40}),
      ('e-far-future', '1年より先のイベント', '${jst(400 * DAY_MS)}', NULL, 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-far-past', '30日より前のイベント', '${jst(-40 * DAY_MS)}', '${jst(-40 * DAY_MS + 3600_000)}', 'ga', 'u1', ${NOW}, ${NOW}, NULL),
      ('e-invalid', '範囲外の開始日時', '2026-13-40T25:61', NULL, 'ga', 'u1', ${NOW}, ${NOW}, NULL);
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
  app.route("/api/me/calendar-feed", calendarFeedRoutes);
  app.get("/api/calendar-feed/:token", calendarFeedIcsHandler);
  const env = {
    DB: new TestD1(db) as unknown as D1Database,
    TEST_USER: userFor,
  };
  const call = (method: string, path: string, user: string | null, body?: unknown) =>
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
    );
  // Hono の route() はサブ側 "/" をベースパスに吸収するため、末尾スラッシュなしで呼ぶ
  // (本番 index.ts のマウントとクライアントの呼び出しも同じ)。
  const manage = (method: string, user: string | null) => call(method, "/api/me/calendar-feed", user);
  const feed = (tokenPath: string) => call("GET", `/api/calendar-feed/${tokenPath}`, null);
  return { db, manage, feed };
}

async function issue(db: ReturnType<typeof newDatabase>, manage: (m: string, u: string | null) => Promise<Response>) {
  const res = await manage("POST", "u1");
  expect(res.status).toBe(201);
  const body = (await res.json()) as { token: string; url: string };
  const stored = db
    .prepare(`SELECT "token" FROM "calendar_feed_tokens" WHERE "user_id" = 'u1'`)
    .get() as { token: string };
  return { ...body, storedHash: stored.token };
}

describe("フィードトークン管理 API", () => {
  test("発行: 平文トークンと URL を返し、DB には SHA-256 ハッシュのみ保存する", async () => {
    const { db, manage } = setup();
    const { token, url, storedHash } = await issue(db, manage);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isFeedTokenFormat(token)).toBe(true);
    expect(url).toBe(`/api/calendar-feed/${token}.ics`);
    // DB の値は平文ではなく、平文の SHA-256 ハッシュ。
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedHash).not.toBe(token);
    expect(storedHash).toBe(await sha256Hex(token));
  });

  test("状態取得: 平文トークンもハッシュも返さない", async () => {
    const { db, manage } = setup();
    const before = await manage("GET", "u1");
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({ issued: false, createdAt: null });

    const { token, storedHash } = await issue(db, manage);
    const res = await manage("GET", "u1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { issued: boolean; createdAt: string | null };
    expect(body.issued).toBe(true);
    expect(typeof body.createdAt).toBe("string");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(token);
    expect(raw).not.toContain(storedHash);
  });

  test("管理 API は認証必須 (未ログインは 401)", async () => {
    const { manage } = setup();
    expect((await manage("GET", null)).status).toBe(401);
    expect((await manage("POST", null)).status).toBe(401);
    expect((await manage("DELETE", null)).status).toBe(401);
  });

  test("再生成: 旧 URL は 404、新 URL は 200。平文は毎回応答のみ", async () => {
    const { db, manage, feed } = setup();
    const first = await issue(db, manage);
    const secondRes = await manage("POST", "u1");
    expect(secondRes.status).toBe(201);
    const second = (await secondRes.json()) as { token: string; url: string };
    expect(second.token).not.toBe(first.token);
    expect((await feed(`${first.token}.ics`)).status).toBe(404);
    expect((await feed(`${second.token}.ics`)).status).toBe(200);
    // 再生成でも DB はハッシュのまま。
    const stored = db
      .prepare(`SELECT "token" FROM "calendar_feed_tokens" WHERE "user_id" = 'u1'`)
      .get() as { token: string };
    expect(stored.token).toBe(await sha256Hex(second.token));
  });

  test("無効化: DELETE で 204 → フィードは 404、状態は未発行。再 DELETE は 404", async () => {
    const { db, manage, feed } = setup();
    const { token } = await issue(db, manage);
    expect((await feed(`${token}.ics`)).status).toBe(200);
    expect((await manage("DELETE", "u1")).status).toBe(204);
    expect((await feed(`${token}.ics`)).status).toBe(404);
    expect(await (await manage("GET", "u1")).json()).toEqual({ issued: false, createdAt: null });
    expect((await manage("DELETE", "u1")).status).toBe(404);
  });

  test("監査ログには発行の事実のみで、平文トークンもハッシュも載らない", async () => {
    const { db, manage } = setup();
    const { token, storedHash } = await issue(db, manage);
    const rows = db
      .prepare(
        `SELECT "action", "entity_type", "before", "after" FROM "audit_logs" WHERE "entity_type" = 'calendarFeedToken'`,
      )
      .all() as Array<{ action: string; entity_type: string; before: string | null; after: string | null }>;
    expect(rows.length).toBe(1);
    expect(rows[0].action).toBe("create");
    const raw = JSON.stringify(rows[0]);
    expect(raw).not.toContain(token);
    expect(raw).not.toContain(storedHash);
  });
});

describe("フィード本体 GET /api/calendar-feed/<token>.ics", () => {
  test("認証不要で 200、ヘッダは text/calendar と no-store", async () => {
    const { db, manage, feed } = setup();
    const { token } = await issue(db, manage);
    const res = await feed(`${token}.ics`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  test("自分が active のグループの未削除イベントのみ含む", async () => {
    const { db, manage, feed } = setup();
    const { token } = await issue(db, manage);
    const body = await (await feed(`${token}.ics`)).text();
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("VERSION:2.0");
    expect(body).toContain("UID:e-own@oyster.branchead.com");
    expect(body).toContain("DTSTAMP:");
    expect(body).toContain("SUMMARY:自分のグループの予定");
    // フィード本体でも RFC 5545 の TEXT エスケープが効いている。
    expect(body).toContain("UID:e-esc@oyster.branchead.com");
    expect(body).toContain("SUMMARY:打ち合わせ\\, 要望\\; メモ");
    expect(body).not.toContain("打ち合わせ, 要望; メモ");
    expect(body).toContain("UID:e-long@oyster.branchead.com");
    expect(body).toContain("UID:e-edge-past@oyster.branchead.com");
    // pending グループ・非メンバー グループ・削除済み・期間外は除外。
    expect(body).not.toContain("e-pend");
    expect(body).not.toContain("e-other");
    expect(body).not.toContain("e-del");
    expect(body).not.toContain("e-far-future");
    expect(body).not.toContain("e-far-past");
    // 出欠やメールアドレスは含めない。
    expect(body).not.toContain("ATTENDEE");
    expect(body).not.toContain("@example.com");
  });

  test("誤トークン・形式違いはすべて同じ 404", async () => {
    const { db, manage, feed } = setup();
    const { token } = await issue(db, manage);
    const wrong = generateFeedToken();
    expect(wrong).not.toBe(token);
    expect((await feed(`${wrong}.ics`)).status).toBe(404);
    expect((await feed(`${token}`)).status).toBe(404); // .ics 無し
    expect((await feed(`short.ics`)).status).toBe(404);
    expect((await feed(`${"a".repeat(44)}.ics`)).status).toBe(404);
    expect((await feed(`../me.ics`)).status).toBe(404);
  });

  test("停止中または未認証のユーザーのトークンは一律 404 (コントロールは 200)", async () => {
    const { db, manage, feed } = setup();
    // active かつ認証済みなら 200 (コントロール)。
    const active = await issue(db, manage);
    expect((await feed(`${active.token}.ics`)).status).toBe(200);
    // 停止中 (suspended) ユーザー: 有効なトークンでも 404。
    const suspendedRes = await manage("POST", "u3");
    expect(suspendedRes.status).toBe(201);
    const suspended = (await suspendedRes.json()) as { token: string };
    expect((await feed(`${suspended.token}.ics`)).status).toBe(404);
    // 未認証 (emailVerified でない) ユーザー: 有効なトークンでも 404。
    const unverifiedRes = await manage("POST", "u4");
    expect(unverifiedRes.status).toBe(201);
    const unverified = (await unverifiedRes.json()) as { token: string };
    expect((await feed(`${unverified.token}.ics`)).status).toBe(404);
  });

  test("範囲外の開始日時を持つイベントはフィードに含めない", async () => {
    const { db, manage, feed } = setup();
    const { token } = await issue(db, manage);
    const body = await (await feed(`${token}.ics`)).text();
    expect(body).not.toContain("e-invalid");
    // コントロール: 同じグループの正常なイベントは含まれる。
    expect(body).toContain("UID:e-own@oyster.branchead.com");
  });
});

describe("ical 純粋関数", () => {
  test("escapeIcsText は RFC 5545 の TEXT エスケープを行う", () => {
    expect(escapeIcsText("a,b;c\\d\ne\rf")).toBe("a\\,b\\;c\\\\d\\ne\\nf");
    expect(escapeIcsText("そのまま")).toBe("そのまま");
  });

  test("foldIcsLine は 75 オクテットで折り返し、マルチバイトを分断しない", () => {
    const ascii = foldIcsLine(`X:${"a".repeat(80)}`);
    const lines = ascii.split("\r\n ");
    expect(lines[0]).toHaveLength(75);
    expect(lines[1]).toBe("a".repeat(7));
    // 3 バイト文字が境界に来ても文字単位で折る (各行 75 オクテット以下)。
    const multi = foldIcsLine(`X:${"あ".repeat(40)}`);
    for (const line of multi.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(multi.split("\r\n").length).toBeGreaterThan(1);
  });

  test("jstToIcsUtc は JST を正しく UTC に変換する", () => {
    expect(jstToIcsUtc("2026-01-05T19:00")).toBe("20260105T100000Z");
    // 日付をまたぐケース (JST 02:30 → 前日 17:30 UTC)。
    expect(jstToIcsUtc("2026-01-01T02:30")).toBe("20251231T173000Z");
    expect(jstToIcsUtc("2026-12-31T23:59")).toBe("20261231T145900Z");
    expect(jstToIcsUtc("not-a-date")).toBeNull();
    expect(jstToIcsUtc(null)).toBeNull();
  });

  test("jstToIcsUtc は範囲外の月・日・時・分・秒や存在しない日付を null にする", () => {
    expect(jstToIcsUtc("2026-13-01T00:00")).toBeNull(); // 13 月
    expect(jstToIcsUtc("2026-00-10T00:00")).toBeNull(); // 0 月
    expect(jstToIcsUtc("2026-01-00T00:00")).toBeNull(); // 0 日
    expect(jstToIcsUtc("2026-01-32T00:00")).toBeNull(); // 32 日
    expect(jstToIcsUtc("2026-04-31T00:00")).toBeNull(); // 4 月は 30 日まで
    expect(jstToIcsUtc("2023-02-29T00:00")).toBeNull(); // うるう年でない年の 2/29
    expect(jstToIcsUtc("2026-01-01T24:00")).toBeNull(); // 24 時
    expect(jstToIcsUtc("2026-01-01T23:60")).toBeNull(); // 60 分
    expect(jstToIcsUtc("2026-01-01T10:00:60")).toBeNull(); // 60 秒
    // うるう年の 2/29 は有効 (JST 09:00 → UTC 00:00)。
    expect(jstToIcsUtc("2024-02-29T09:00")).toBe("20240229T000000Z");
    // 2100 年はうるう年でない (100 の倍数だが 400 の倍数でない)。
    expect(jstToIcsUtc("2100-02-29T00:00")).toBeNull();
    expect(jstToIcsUtc("2000-02-29T00:00")).toBe("20000228T150000Z"); // 400 の倍数はうるう年
  });

  test("buildIcsFeed は解釈できない開始日時のイベントを除外する", () => {
    const base = { endsAt: null, location: null, description: null, groupName: null };
    const feed = buildIcsFeed(
      [
        { ...base, id: "bad", title: "範囲外", startsAt: "2026-13-01T00:00" },
        { ...base, id: "good", title: "正常", startsAt: "2026-03-10T15:00" },
      ],
      Date.UTC(2026, 2, 1, 0, 0, 0),
    );
    expect(feed).not.toContain("UID:bad@");
    expect(feed).toContain("UID:good@oyster.branchead.com");
  });

  test("buildIcsFeed は endsAt 無しを開始+1時間にし、UID は安定、CRLF で返す", () => {
    const event: IcalEvent = {
      id: "evt-1",
      title: "会議, 社内",
      startsAt: "2026-03-10T15:00",
      endsAt: null,
      location: null,
      description: null,
      groupName: "グループ1",
    };
    const feed = buildIcsFeed([event], Date.UTC(2026, 2, 1, 0, 0, 0));
    expect(feed.endsWith("\r\n")).toBe(true);
    // CRLF のみで、単独の LF が無い。
    for (const line of feed.split("\r\n")) expect(line).not.toContain("\n");
    expect(feed).toContain("UID:evt-1@oyster.branchead.com");
    expect(feed).toContain("DTSTART:20260310T060000Z");
    expect(feed).toContain("DTEND:20260310T070000Z");
    expect(feed).toContain("DTSTAMP:20260301T000000Z");
    expect(feed).toContain("SUMMARY:会議\\, 社内");
    expect(feed).toContain("X-OCLABO-GROUP:グループ1");
    // 同じ入力なら UID は不変。
    expect(buildIcsFeed([event], Date.UTC(2026, 2, 2))).toContain("UID:evt-1@oyster.branchead.com");
  });

  test("eventOverlapsFeedWindow は過去 30 日〜未来 1 年との重なりで判定する", () => {
    const now = Date.UTC(2026, 5, 15, 0, 0, 0);
    const at = (iso: string) => new Date(iso).toISOString().slice(0, 16);
    expect(
      eventOverlapsFeedWindow({ startsAt: at("2026-06-16T10:00:00Z"), endsAt: null }, now),
    ).toBe(true);
    expect(
      eventOverlapsFeedWindow({ startsAt: at("2026-05-20T10:00:00Z"), endsAt: null }, now),
    ).toBe(true); // 26 日前 (30 日以内)
    expect(
      eventOverlapsFeedWindow({ startsAt: at("2026-04-10T10:00:00Z"), endsAt: null }, now),
    ).toBe(false); // 35 日前
    expect(
      eventOverlapsFeedWindow({ startsAt: at("2027-06-20T10:00:00Z"), endsAt: null }, now),
    ).toBe(false); // 1 年超
    // 期間外でも長いイベントは終了が窓内なら含む。
    expect(
      eventOverlapsFeedWindow(
        { startsAt: at("2026-04-01T10:00:00Z"), endsAt: at("2026-06-20T10:00:00Z") },
        now,
      ),
    ).toBe(true);
  });
});
