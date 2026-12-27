import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";
import {
  SEARCH_TYPES,
  SEARCH_TYPE_LABELS,
  searchHref,
  searchVariants,
  snippetAround,
  type SearchResult,
} from "../src/shared/search";
import type { SessionUser } from "../src/shared/tasks";
import { newDatabase, TestD1 } from "./d1";

vi.mock("../src/worker/middleware", () => ({
  requireUser: async (
    c: { env: { TEST_USER?: SessionUser }; set: (key: string, value: unknown) => void },
    next: () => Promise<void>,
  ) => {
    c.set("user", c.env.TEST_USER);
    // テナント境界はテストでは絞らない (グループ所属で判定する)。
    c.set("orgIds", null);
    await next();
  },
}));

import { searchRoutes } from "../src/worker/routes/search";

describe("searchVariants", () => {
  test("ひらがな→カタカナ・カタカナ→ひらがな", () => {
    expect(searchVariants("かんばん")).toContain("カンバン");
    expect(searchVariants("カンバン")).toContain("かんばん");
  });

  test("半角カナ→全角カナ (濁点を合成する)", () => {
    expect(searchVariants("ｶﾝﾊﾞﾝ")).toContain("カンバン");
    expect(searchVariants("ｶﾝﾊﾞﾝ")).toContain("かんばん");
  });

  test("全角英数↔半角英数", () => {
    expect(searchVariants("ＡＰＩ")).toContain("api");
    expect(searchVariants("API")).toContain("ＡＰＩ");
  });

  test("重複なし・最大6件・空クエリは空", () => {
    const variants = searchVariants("ＡＰＩ ｶﾝﾊﾞﾝ");
    expect(new Set(variants).size).toBe(variants.length);
    expect(variants.length).toBeLessThanOrEqual(6);
    expect(searchVariants("   ")).toEqual([]);
  });
});

describe("GET /search", () => {
  const NOW = 1_700_000_000;

  function setup() {
    const db = newDatabase();
    db.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "role", "status", "created_at", "updated_at")
      VALUES ('u1', 'Member', 'member@example.com', 1, 'guest', 'active', ${NOW}, ${NOW});

      INSERT INTO "groups" ("id", "name", "created_at", "updated_at")
      VALUES ('g1', 'Group', ${NOW}, ${NOW})
      ON CONFLICT("id") DO NOTHING;

      INSERT INTO "group_members" ("group_id", "user_id", "status")
      VALUES ('g1', 'u1', 'active')
      ON CONFLICT("group_id", "user_id") DO NOTHING;

      INSERT INTO "minutes" ("id", "title", "held_at", "body_markdown", "group_id", "created_by", "created_at", "updated_at")
      VALUES ('m1', '週次定例', '2026-01-05', '今日はカンバンで進めます。', 'g1', 'u1', ${NOW}, ${NOW});

      INSERT INTO "tasks" ("id", "title", "description", "position", "group_id", "created_by", "created_at", "updated_at")
      VALUES
        ('t1', 'API 設計', 'ＡＰＩの叩き台', 1, 'g1', 'u1', ${NOW}, ${NOW}),
        ('t2', '議事録', 'かんばんの運用', 2, 'g1', 'u1', ${NOW}, ${NOW});
    `);

    const user: SessionUser = {
      id: "u1",
      name: "Member",
      email: "member@example.com",
      role: "guest",
      status: "active",
      emailVerified: true,
      aiEnabled: true,
      aiFeaturesEnabled: false,
      preview: false,
    };
    const app = new Hono();
    app.route("/search", searchRoutes);
    const search = async (q: string) => {
      const res = await app.request(`/search?q=${encodeURIComponent(q)}`, {}, { DB: new TestD1(db), TEST_USER: user });
      const body = (await res.json()) as { results: SearchResult[] };
      expect(res.status).toBe(200);
      return body.results;
    };
    return { search };
  }

  test("「かんばん」で「カンバン」を含む議事録・タスクがヒットする", async () => {
    const { search } = setup();
    const ids = (await search("かんばん")).map((row) => row.id);
    expect(ids).toContain("m1");
    expect(ids).toContain("t2");
  });

  test("半角カナ「ｶﾝﾊﾞﾝ」でもヒットする", async () => {
    const { search } = setup();
    expect((await search("ｶﾝﾊﾞﾝ")).map((row) => row.id)).toContain("m1");
  });

  test("全角/半角の英数が相互にヒットする", async () => {
    const { search } = setup();
    expect((await search("ＡＰＩ")).map((row) => row.id)).toContain("t1");
    expect((await search("API")).map((row) => row.id)).toContain("t1");
  });
});

describe("snippetAround", () => {
  test("短い本文はそのまま返す", () => {
    expect(snippetAround("短い本文", "本文")).toBe("短い本文");
  });

  test("一致箇所の前後を切り出す", () => {
    const text = `${"あ".repeat(80)}キーワード${"い".repeat(80)}`;
    const result = snippetAround(text, "キーワード", 40);
    expect(result).toContain("キーワード");
    expect(result.startsWith("…")).toBe(true);
    expect(result.endsWith("…")).toBe(true);
  });

  test("一致しない場合は先頭から返す", () => {
    expect(snippetAround("abcdef", "zzz", 4)).toBe("abc…");
  });

  test("空白と改行を詰める", () => {
    expect(snippetAround("確認\n\nお願い します", "確認")).toBe("確認 お願い します");
  });
});

describe("searchHref", () => {
  test("グループ配下の画面へ遷移する", () => {
    expect(searchHref("task", "t1", "g1")).toBe("/groups/g1?task=t1");
    expect(searchHref("attachment", "f1", "g1")).toBe("/groups/g1?file=f1");
    expect(searchHref("survey", "s1", "g1")).toBe("/groups/g1?survey=s1");
    expect(searchHref("decision", "d1", "g1")).toBe("/groups/g1?tab=decisions");
    expect(searchHref("event", "e1", "g1")).toBe("/groups/g1?tab=events");
    expect(searchHref("minute", "m1", "g1")).toBe("/groups/g1?tab=logs");
  });

  test("グループが無いものはホームへ", () => {
    expect(searchHref("news", "n1", null)).toBe("/home");
  });
});

describe("SEARCH_TYPE_LABELS", () => {
  test("すべての種別にラベルがある", () => {
    for (const type of SEARCH_TYPES) {
      expect(SEARCH_TYPE_LABELS[type]).toBeTruthy();
    }
  });
});
