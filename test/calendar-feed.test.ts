import { type DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  desiredCalendarItems,
  ensureFeedToken,
  feedTokenUser,
  generateFeedToken,
  rotateFeedToken,
} from "../src/worker/calendar";
import { getDb } from "../src/worker/db/client";
import { escapeIcsText, feedUid, foldIcsLine, icsUtcStamp, renderIcsFeed } from "../src/worker/ics";
import { calendarFeedRoutes } from "../src/worker/routes/calendar";
import type { App } from "../src/worker/types";
import { newDatabase, TestD1 } from "./d1";

const ORIGIN = "https://oclabo.test";

describe("ICS の基本 (RFC 5545)", () => {
  it("TEXT をエスケープする", () => {
    expect(escapeIcsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
    expect(escapeIcsText("一行目\r\n二行目")).toBe("一行目\\n二行目");
  });

  it("JST を UTC の Z 形式にする", () => {
    expect(icsUtcStamp("2026-01-02T10:00")).toBe("20260102T010000Z");
    expect(icsUtcStamp("2026-01-02T05:00:00+09:00")).toBe("20260101T200000Z");
  });

  it("75 オクテットで折り返し、マルチバイト文字を分割しない", () => {
    const ascii = foldIcsLine("x".repeat(76));
    expect(ascii).toHaveLength(2);
    expect(ascii[1]!.startsWith(" ")).toBe(true);

    const japanese = foldIcsLine(`SUMMARY:${"あ".repeat(40)}`);
    for (const line of japanese) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    // 継続行を連結すると元の文字列に戻る (壊れた文字が無い)
    expect(japanese.map((line, index) => (index === 0 ? line : line.slice(1))).join("")).toBe(
      `SUMMARY:${"あ".repeat(40)}`,
    );
  });

  it("oclaboId から安定した UID を作る", () => {
    expect(feedUid("task:t1")).toBe("oclabo-task-t1@oclabo");
    expect(feedUid("event:e1")).toBe("oclabo-event-e1@oclabo");
  });

  it("task と event を 1 つの VCALENDAR に書き出す", () => {
    const body = renderIcsFeed(
      [
        {
          oclaboId: "task:t1",
          summary: "[タスク] 議事録, 共有",
          description: "優先度: 高\nhttps://oclabo.test/",
          location: null,
          start: { dateTime: "2026-01-02T10:00:00+09:00" },
          end: { dateTime: "2026-01-02T11:00:00+09:00" },
          hash: "h1",
          updatedAt: new Date("2026-01-02T00:00:00Z"),
        },
        {
          oclaboId: "event:e1",
          summary: "[出席] キックオフ",
          description: "出欠: 出席",
          location: "会議室",
          start: { date: "2026-01-03" },
          end: { date: "2026-01-04" },
          hash: "h2",
          updatedAt: new Date("2026-01-02T00:00:00Z"),
        },
      ],
      { calendarName: "Oyster" },
    );

    expect(body.endsWith("\r\n")).toBe(true);
    expect(body).not.toMatch(/[^\r]\n/); // CRLF 以外の改行が無い
    for (const line of body.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(body).toContain("BEGIN:VCALENDAR\r\n");
    expect(body).toContain("PRODID:-//Oyster//Oyster Calendar Feed//JA");
    expect(body).toContain("X-WR-CALNAME:Oyster");
    // 表示名を変えても UID は変えない (Google カレンダー側のイベント重複を防ぐ)
    expect(body).toContain("UID:oclabo-task-t1@oclabo");
    expect(body).toContain("DTSTAMP:20260102T000000Z");
    expect(body).toContain("DTSTART:20260102T010000Z");
    expect(body).toContain("DTEND:20260102T020000Z");
    expect(body).toContain("SUMMARY:[タスク] 議事録\\, 共有");
    expect(body).toContain("DTSTART;VALUE=DATE:20260103");
    expect(body).toContain("DTEND;VALUE=DATE:20260104");
    expect(body).toContain("LOCATION:会議室");
    expect(body).not.toContain("VTIMEZONE");
    expect(body).toContain("END:VCALENDAR\r\n");

    // calendarName 省略時の既定も表示名 Oyster
    expect(renderIcsFeed([])).toContain("X-WR-CALNAME:Oyster\r\n");
  });
});

describe("フィードトークン", () => {
  function env(sqlite: DatabaseSync) {
    const d1 = new TestD1(sqlite) as unknown as D1Database;
    return { d1, db: getDb(d1) };
  }

  it("発行は冪等で、再生成すると旧トークンが解決できなくなる", async () => {
    const sqlite = newDatabase();
    sqlite.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES ('u1', 'A', 'a@example.com', 1, 'guest', 'active', 1, 1);
    `);
    const { db } = env(sqlite);

    const first = await ensureFeedToken(db, "u1");
    expect(first).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(await ensureFeedToken(db, "u1")).toBe(first);
    expect(await feedTokenUser(db, first)).toBe("u1");

    const second = await rotateFeedToken(db, "u1");
    expect(second).not.toBe(first);
    expect(await feedTokenUser(db, first)).toBeNull();
    expect(await feedTokenUser(db, second)).toBe("u1");
    expect(await feedTokenUser(db, "")).toBeNull();
    expect(await feedTokenUser(db, generateFeedToken())).toBeNull();
  });

  it("停止・未確認アカウントのトークンは解決できない", async () => {
    const sqlite = newDatabase();
    sqlite.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES
        ('suspended', 'S', 's@example.com', 1, 'guest', 'suspended', 1, 1),
        ('unverified', 'U', 'u@example.com', 0, 'guest', 'active', 1, 1);
    `);
    const { db } = env(sqlite);

    const suspended = await ensureFeedToken(db, "suspended");
    expect(await feedTokenUser(db, suspended)).toBeNull();
    const unverified = await ensureFeedToken(db, "unverified");
    expect(await feedTokenUser(db, unverified)).toBeNull();
  });
});

describe("GET /calendar/feed.ics", () => {
  /** u1 に担当タスク・出席イベント、u2 に別のタスク・イベントを入れる。 */
  function setup() {
    const sqlite = newDatabase();
    const now = 1_767_225_600_000; // 2026-01-01T00:00:00Z
    sqlite.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES
        ('u1', 'A', 'a@example.com', 1, 'guest', 'active', ${now}, ${now}),
        ('u2', 'B', 'b@example.com', 1, 'guest', 'active', ${now}, ${now});

      INSERT INTO "organizations" ("id", "name", "created_by", "created_at", "updated_at")
      VALUES ('o1', 'Org', 'u1', ${now}, ${now});

      INSERT INTO "organization_roles"
        ("id", "org_id", "name", "permissions", "position", "is_admin", "created_at", "updated_at")
      VALUES ('r1', 'o1', 'Admin', '[]', 0, 1, ${now}, ${now});

      INSERT INTO "organization_members" ("org_id", "user_id", "role_id", "status", "created_at", "updated_at")
      VALUES ('o1', 'u1', 'r1', 'active', ${now}, ${now}), ('o1', 'u2', 'r1', 'active', ${now}, ${now});

      INSERT INTO "group_members" ("group_id", "user_id") VALUES ('g1', 'u1'), ('g1', 'u2');
      INSERT INTO "group_member_levels" ("group_id", "user_id", "level") VALUES ('g1', 'u1', 'manage');
      -- 脱退テスト用: u1 はもう 1 つ別グループにも所属している (脱退後もフィードは空にならない)。
      INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
      VALUES ('g0', '別グループ', 'o1', 9, 'CODE000000', ${now}, ${now});
      INSERT INTO "group_members" ("group_id", "user_id", "status") VALUES ('g0', 'u1', 'active');

      INSERT INTO "tasks"
        ("id", "title", "description", "due_date", "position", "group_id", "created_by", "created_at", "updated_at")
      VALUES
        ('t1', '議事録', '概要, メモ', '2026-01-02T10:00', 1, 'g1', 'u1', ${now}, ${now}),
        ('t2', '削除予定', NULL, '2026-01-03T09:00', 2, 'g1', 'u1', ${now}, ${now}),
        ('t3', '他人のタスク', NULL, '2026-01-04T09:00', 3, 'g1', 'u2', ${now}, ${now}),
        ('t4', '期限なし', NULL, NULL, 4, 'g1', 'u1', ${now}, ${now}),
        ('t5', '完了済み', NULL, '2026-01-06T09:00', 5, 'g1', 'u1', ${now}, ${now});
      UPDATE "tasks" SET "status" = 'done' WHERE "id" = 't5';

      INSERT INTO "task_assignees" ("task_id", "user_id")
      VALUES ('t1', 'u1'), ('t2', 'u1'), ('t3', 'u2'), ('t4', 'u1'), ('t5', 'u1');

      INSERT INTO "events"
        ("id", "title", "starts_at", "ends_at", "location", "group_id", "created_by", "created_at", "updated_at")
      VALUES
        ('e1', 'キックオフ', '2026-01-05T19:00', '2026-01-05T21:00', '会議室', 'g1', 'u1', ${now}, ${now}),
        ('e2', '他人の予定', '2026-01-06T19:00', NULL, NULL, 'g1', 'u2', ${now}, ${now}),
        ('e3', '欠席した予定', '2026-01-07T19:00', NULL, NULL, 'g1', 'u1', ${now}, ${now});

      INSERT INTO "attendance" ("event_id", "user_id", "status", "updated_at")
      VALUES ('e1', 'u1', 'yes', ${now}), ('e2', 'u2', 'yes', ${now}), ('e3', 'u1', 'no', ${now});
    `);

    const d1 = new TestD1(sqlite) as unknown as D1Database;
    const db = getDb(d1);
    const app = new Hono();
    app.route("/calendar", calendarFeedRoutes);
    const request = (path: string, init?: RequestInit) =>
      app.request(path, init, { DB: d1, BETTER_AUTH_URL: ORIGIN } as unknown as App["Bindings"]);
    return { sqlite, db, request };
  }

  it("トークン無し・不正トークンは 404 で中身を返さない", async () => {
    const { request } = setup();
    for (const path of ["/calendar/feed.ics", "/calendar/feed.ics?token=nope"]) {
      const res = await request(path);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain("BEGIN:VCALENDAR");
    }
  });

  it("自分の担当タスクと出席イベントだけを text/calendar で返す", async () => {
    const { db, request } = setup();
    const token = await ensureFeedToken(db, "u1");
    const res = await request(`/calendar/feed.ics?token=${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");

    const body = await res.text();
    expect(body).toContain("UID:oclabo-task-t1@oclabo");
    expect(body).toContain("SUMMARY:[タスク] 議事録");
    expect(body).toContain("DTSTART:20260102T010000Z");
    expect(body).toContain("DTEND:20260102T020000Z");
    expect(body).toContain("DESCRIPTION:優先度: 中\\n概要\\, メモ\\nhttps://oclabo.test/");
    expect(body).toContain("UID:oclabo-event-e1@oclabo");
    expect(body).toContain("SUMMARY:[出席] キックオフ");
    expect(body).toContain("LOCATION:会議室");

    // 他人のタスク・他人のイベント・欠席・期限なし・完了済みは含めない
    expect(body).not.toContain("他人のタスク");
    expect(body).not.toContain("他人の予定");
    expect(body).not.toContain("欠席した予定");
    expect(body).not.toContain("期限なし");
    expect(body).not.toContain("完了済み");
  });

  it("脱退後は、出欠行と担当行が残っていても中身を出さない", async () => {
    const { sqlite, db, request } = setup();
    const token = await ensureFeedToken(db, "u1");
    const before = await request(`/calendar/feed.ics?token=${token}`);
    expect(await before.text()).toContain("UID:oclabo-event-e1@oclabo");

    // 脱退・除外時に group_members は消えるが、出欠や担当の行が残っている状況。
    sqlite.exec(`DELETE FROM "group_members" WHERE "user_id" = 'u1' AND "group_id" = 'g1'`);
    const after = await request(`/calendar/feed.ics?token=${token}`);
    const body = await after.text();
    expect(body).not.toContain("UID:oclabo-event-e1@oclabo");
    expect(body).not.toContain("キックオフ");
    expect(body).not.toContain("UID:oclabo-task-t1@oclabo");
    expect(body).not.toContain("議事録");
  });

  it("ETag と If-None-Match で 304 を返す", async () => {
    const { db, request } = setup();
    const token = await ensureFeedToken(db, "u1");
    const first = await request(`/calendar/feed.ics?token=${token}`);
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();

    const second = await request(`/calendar/feed.ics?token=${token}`, {
      headers: { "if-none-match": etag! },
    });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
    expect(second.headers.get("etag")).toBe(etag);
  });

  it("期限変更で UID は変わらず内容と ETag が変わり、削除で消える", async () => {
    const { sqlite, db, request } = setup();
    const token = await ensureFeedToken(db, "u1");
    const before = await request(`/calendar/feed.ics?token=${token}`);
    const beforeBody = await before.text();
    const beforeEtag = before.headers.get("etag");

    sqlite.exec(`UPDATE "tasks" SET "due_date" = '2026-01-02T15:00', "updated_at" = 2 WHERE "id" = 't1'`);
    const after = await request(`/calendar/feed.ics?token=${token}`);
    const afterBody = await after.text();
    expect(afterBody).toContain("UID:oclabo-task-t1@oclabo");
    expect(afterBody).toContain("DTSTART:20260102T060000Z");
    expect(afterBody).not.toContain("DTSTART:20260102T010000Z");
    expect(after.headers.get("etag")).not.toBe(beforeEtag);
    expect(beforeBody).not.toBe(afterBody);

    sqlite.exec(`UPDATE "tasks" SET "deleted_at" = 3 WHERE "id" = 't2'`);
    const deleted = await request(`/calendar/feed.ics?token=${token}`);
    const deletedBody = await deleted.text();
    expect(deletedBody).not.toContain("oclabo-task-t2@oclabo");
    expect(deletedBody).toContain("oclabo-task-t1@oclabo");
  });

  it("再生成すると旧 URL は 404、新 URL は同じ内容を返す", async () => {
    const { db, request, sqlite } = setup();
    const oldToken = await ensureFeedToken(db, "u1");
    const newToken = await rotateFeedToken(db, "u1");

    const oldRes = await request(`/calendar/feed.ics?token=${oldToken}`);
    expect(oldRes.status).toBe(404);

    const newRes = await request(`/calendar/feed.ics?token=${newToken}`);
    expect(newRes.status).toBe(200);
    expect(await newRes.text()).toContain("UID:oclabo-task-t1@oclabo");

    // 他人 (u2) のフィードは u1 のタスクを含まない
    const otherToken = await ensureFeedToken(db, "u2");
    const otherBody = await (await request(`/calendar/feed.ics?token=${otherToken}`)).text();
    expect(otherBody).toContain("他人のタスク");
    expect(otherBody).not.toContain("oclabo-task-t1@oclabo");
    expect(sqlite).toBeTruthy();
  });
});

describe("カレンダー同期の担当者ワイルドカード", () => {
  it("`all` は同じグループのメンバーにだけ配る (他組織のタスクを混ぜない)", async () => {
    const sqlite = newDatabase();
    const now = 1_767_225_600_000;
    sqlite.exec(`
      INSERT INTO "user" ("id", "name", "email", "role", "status", "created_at", "updated_at")
      VALUES
        ('u1', 'A', 'a@example.com', 'guest', 'active', ${now}, ${now}),
        ('u2', 'B', 'b@example.com', 'guest', 'active', ${now}, ${now});

      INSERT INTO "groups" ("id", "name", "org_id", "position", "invite_code", "created_at", "updated_at")
      VALUES ('ga', 'A', 'org-a', 0, 'CODEA', ${now}, ${now}), ('gb', 'B', 'org-b', 1, 'CODEB', ${now}, ${now});

      INSERT INTO "group_members" ("group_id", "user_id", "status")
      VALUES ('ga', 'u1', 'active'), ('gb', 'u2', 'active');
      INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
      VALUES ('ga', 'u1', 'edit'), ('gb', 'u2', 'edit');

      INSERT INTO "tasks"
        ("id", "title", "description", "due_date", "position", "group_id", "created_by",
         "created_at", "updated_at", "assignee_selectors")
      VALUES
        ('mine', '自分のグループ', NULL, '2026-01-02T10:00', 0, 'ga', 'u1', ${now}, ${now}, '["all"]'),
        ('other', '他組織のタスク', '秘密', '2026-01-02T10:00', 0, 'gb', 'u2', ${now}, ${now}, '["all"]');
    `);
    const db = getDb(new TestD1(sqlite) as unknown as D1Database);
    const items = await desiredCalendarItems(
      db,
      { BETTER_AUTH_URL: ORIGIN } as unknown as App["Bindings"],
      "u1",
    );
    expect(items.map((item) => item.summary)).toEqual(["[タスク] 自分のグループ"]);
  });
});
