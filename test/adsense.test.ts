import { describe, expect, test } from "vitest";
import {
  AD_SLOT_IDS,
  ADSENSE_SCRIPT_ORIGIN,
  PR_LINKS,
  adSenseScriptUrl,
  parsePublisherId,
  parseSlotId,
  resolveAdSlots,
} from "../src/shared/adsense";

const VALID_PUBLISHER = "ca-pub-1234567890123456";

describe("parsePublisherId", () => {
  test("ca-pub- + 16 桁数字を受理する", () => {
    expect(parsePublisherId(VALID_PUBLISHER)).toBe(VALID_PUBLISHER);
  });

  test("前後の空白はトリムする", () => {
    expect(parsePublisherId(`  ${VALID_PUBLISHER}\n`)).toBe(VALID_PUBLISHER);
  });

  test("未設定・非文字列は null", () => {
    expect(parsePublisherId(undefined)).toBeNull();
    expect(parsePublisherId(null)).toBeNull();
    expect(parsePublisherId("")).toBeNull();
    expect(parsePublisherId(1234567890123456)).toBeNull();
    expect(parsePublisherId({})).toBeNull();
  });

  test("形式不正は null (桁数違い・接頭辞違い・非数字・大文字)", () => {
    expect(parsePublisherId("ca-pub-123456789012345")).toBeNull(); // 15 桁
    expect(parsePublisherId("ca-pub-12345678901234567")).toBeNull(); // 17 桁
    expect(parsePublisherId("pub-1234567890123456")).toBeNull();
    expect(parsePublisherId("ca-pub-123456789012345a")).toBeNull();
    expect(parsePublisherId("CA-PUB-1234567890123456")).toBeNull();
    expect(parsePublisherId("ca-pub-1234567890123456extra")).toBeNull();
  });
});

describe("parseSlotId", () => {
  test("数字のみを受理する", () => {
    expect(parseSlotId("1234567890")).toBe("1234567890");
    expect(parseSlotId("1")).toBe("1");
    expect(parseSlotId(" 42 ")).toBe("42");
  });

  test("未設定・非文字列・空文字・非数字・長すぎる値は null", () => {
    expect(parseSlotId(undefined)).toBeNull();
    expect(parseSlotId(null)).toBeNull();
    expect(parseSlotId("")).toBeNull();
    expect(parseSlotId(1234567890)).toBeNull();
    expect(parseSlotId("12a3")).toBeNull();
    expect(parseSlotId("ca-pub-1234567890123456")).toBeNull();
    expect(parseSlotId("12345678901234567890")).toBe("12345678901234567890"); // 20 桁までは許容
    expect(parseSlotId("123456789012345678901")).toBeNull(); // 21 桁は誤設定とみなす
  });
});

describe("resolveAdSlots", () => {
  test("枠は最大 2 つ (home-1 / home-2)", () => {
    expect(AD_SLOT_IDS).toEqual(["home-1", "home-2"]);
  });

  test("全未設定なら両枠フォールバック (PR 枠)", () => {
    const resolved = resolveAdSlots({});
    expect(resolved["home-1"]).toEqual({ slot: "home-1", kind: "fallback" });
    expect(resolved["home-2"]).toEqual({ slot: "home-2", kind: "fallback" });
  });

  test("publisher ID が不正なら slot が有効でも全枠フォールバック", () => {
    const resolved = resolveAdSlots({
      publisherId: "not-a-publisher-id",
      slotHome1: "1234567890",
      slotHome2: "2345678901",
    });
    expect(resolved["home-1"].kind).toBe("fallback");
    expect(resolved["home-2"].kind).toBe("fallback");
  });

  test("publisher ID が有効かつ両 slot が有効なら両枠 adsense", () => {
    const resolved = resolveAdSlots({
      publisherId: VALID_PUBLISHER,
      slotHome1: "1234567890",
      slotHome2: "2345678901",
    });
    expect(resolved["home-1"]).toEqual({
      slot: "home-1",
      kind: "adsense",
      publisherId: VALID_PUBLISHER,
      slotId: "1234567890",
    });
    expect(resolved["home-2"]).toEqual({
      slot: "home-2",
      kind: "adsense",
      publisherId: VALID_PUBLISHER,
      slotId: "2345678901",
    });
  });

  test("slot ID が片方だけ不正ならその枠だけフォールバック", () => {
    const resolved = resolveAdSlots({
      publisherId: VALID_PUBLISHER,
      slotHome1: "1234567890",
      slotHome2: "abc",
    });
    expect(resolved["home-1"].kind).toBe("adsense");
    expect(resolved["home-2"]).toEqual({ slot: "home-2", kind: "fallback" });
  });

  test("slot ID が未設定の枠はフォールバック", () => {
    const resolved = resolveAdSlots({ publisherId: VALID_PUBLISHER, slotHome1: "1234567890" });
    expect(resolved["home-1"].kind).toBe("adsense");
    expect(resolved["home-2"].kind).toBe("fallback");
  });
});

describe("adSenseScriptUrl", () => {
  test("adsbygoogle.js の標準 URL (client に publisher ID) を返す", () => {
    expect(adSenseScriptUrl(VALID_PUBLISHER)).toBe(
      `${ADSENSE_SCRIPT_ORIGIN}/pagead/js/adsbygoogle.js?client=${VALID_PUBLISHER}`,
    );
    expect(adSenseScriptUrl(VALID_PUBLISHER)).toBe(
      "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890123456",
    );
  });

  test("publisher ID はエスケープされる", () => {
    expect(adSenseScriptUrl("ca-pub-1234567890123456&x=1")).toContain("client=ca-pub-1234567890123456%26x%3D1");
  });
});

describe("PR_LINKS (フォールバック枠)", () => {
  test("実在する自社サービスのみを https で並べる", () => {
    expect(PR_LINKS.length).toBeGreaterThanOrEqual(3);
    for (const link of PR_LINKS) {
      expect(link.href).toMatch(/^https:\/\//);
      expect(link.name.length).toBeGreaterThan(0);
    }
    const hrefs = PR_LINKS.map((link) => link.href);
    expect(hrefs).toContain("https://cycload.branchead.com");
    expect(hrefs).toContain("https://jouhou.branchead.com");
    expect(hrefs).toContain("https://branchead.com");
  });
});
