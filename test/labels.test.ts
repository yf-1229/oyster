import { describe, expect, test } from "vitest";
import {
  inferColumnLabels,
  inferRole,
  toDate,
  alignColumnLabels,
  mergeColumnLabels,
  toNumber,
  validateColumnLabels,
  type ColumnRole,
} from "../src/shared/labels";

const rows = (values: string[][]) => values;

describe("toDate / toNumber", () => {
  test("ISO / スラッシュ / 日本語日付", () => {
    expect(toDate("2024-01-15")).toBe(Date.UTC(2024, 0, 15));
    expect(toDate("2024/1/5 10:00")).toBe(Date.UTC(2024, 0, 5));
    expect(toDate("2024年1月15日")).toBe(Date.UTC(2024, 0, 15));
    expect(toDate("月曜日")).toBeNull();
    // 存在しない日付は繰り上げず、日付として扱わない (集計の月がずれない)
    expect(toDate("2026-02-30")).toBeNull();
    expect(toDate("2025-04-31")).toBeNull();
    expect(toDate("2023-02-29")).toBeNull();
    expect(toDate("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    // 2 桁年 + 1 桁の日も読む
    expect(toDate("26/01/5 10:00")).toBe(Date.UTC(2026, 0, 5));
    expect(toDate("26/1/5 10:00")).toBe(Date.UTC(2026, 0, 5));
    expect(toDate("2026-1-5 10:00")).toBe(Date.UTC(2026, 0, 5));
  });

  test("数値の正規化", () => {
    expect(toNumber("1,234")).toBe(1234);
    expect(toNumber("1,234円")).toBe(1234);
    expect(toNumber("abc")).toBeNull();
    expect(toNumber("")).toBeNull();
  });
});

describe("inferRole", () => {
  const cases: Array<{ name: string; values: string[]; expected: ColumnRole }> = [
    {
      name: "回答ID",
      values: ["r1", "r2", "r3", "r4", "r5"],
      expected: "id",
    },
    {
      name: "回答日",
      values: ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"],
      expected: "date",
    },
    {
      name: "性別",
      values: ["男性", "女性", "男性", "女性", "その他"],
      expected: "category",
    },
    {
      name: "price",
      values: ["100", "250", "1,200", "80"],
      expected: "amount",
    },
    {
      name: "利用回数",
      values: ["1", "3", "2", "1", "5"],
      expected: "scale",
    },
    {
      name: "知ったきっかけ (複数選択)",
      values: ["SNS;友人", "SNS", "友人;TV", "TV", "SNS;TV;友人"],
      expected: "multi",
    },
    {
      name: "自由記述",
      values: ["改善してほしい点は特にありませんでした", "使いにくい", "また利用したいです", "特に無し"],
      expected: "freetext",
    },
  ];

  for (const { name, values, expected } of cases) {
    test(`${name} → ${expected}`, () => {
      expect(inferRole(name, values, values.length)).toBe(expected);
    });
  }

  test("尺度の数字列は scale として扱う (数量と誤判定させない)", () => {
    const values = ["1", "2", "3", "4", "5", "4", "3"];
    expect(inferRole("満足度", values, values.length)).toBe("scale");
  });
});

describe("inferColumnLabels", () => {
  test("品質フラグ: 欠損と型ゆれ", () => {
    const labels = inferColumnLabels(
      ["日付", "金額", "カテゴリ"],
      rows([
        ["2024-01-01", "100", "A"],
        ["", "200", "B"],
        ["2024-01-03", "非数字", "A"],
      ]),
    );
    expect(labels[0]!.quality).toContain("missing");
    expect(labels[1]!.quality).toContain("formatMismatch");
    expect(labels[2]!.role).toBe("category");
  });

  test("全列にラベルが付く", () => {
    const labels = inferColumnLabels(
      ["id", "回答日", "性別"],
      rows([
        ["1", "2024-01-01", "男性"],
        ["2", "2024-01-02", "女性"],
      ]),
    );
    expect(labels).toHaveLength(3);
    expect(labels.map((label) => label.role)).toEqual(["id", "date", "category"]);
  });
});

describe("validateColumnLabels", () => {
  const columns = ["名前", "点数", "任意"];

  test("実在する列のラベルを正規化して受け付ける", () => {
    const labels = validateColumnLabels(
      [
        { name: " 名前 ", role: "category", quality: ["missing"] },
        { name: "点数", role: "scale", quality: ["missing", "missing"] },
      ],
      columns,
    );
    expect(labels).toEqual([
      { name: "名前", role: "category", quality: ["missing"] },
      { name: "点数", role: "scale", quality: ["missing"] },
    ]);
  });

  test("quality が無ければ空配列にする", () => {
    expect(validateColumnLabels([{ name: "任意", role: "freetext" }], columns)).toEqual([
      { name: "任意", role: "freetext", quality: [] },
    ]);
  });

  test("存在しない列・未知の役割・未知の品質フラグは拒否する", () => {
    expect(validateColumnLabels([{ name: "無い列", role: "category" }], columns)).toBeNull();
    expect(validateColumnLabels([{ name: "名前", role: "unknown" }], columns)).toBeNull();
    expect(validateColumnLabels([{ name: "名前", role: "category", quality: ["broken"] }], columns)).toBeNull();
  });

  test("同じ列の重複・列数を超えるラベルは拒否する", () => {
    expect(
      validateColumnLabels(
        [
          { name: "名前", role: "category" },
          { name: "名前", role: "freetext" },
        ],
        columns,
      ),
    ).toBeNull();
    expect(
      validateColumnLabels(
        [
          { name: "名前", role: "category" },
          { name: "点数", role: "scale" },
          { name: "任意", role: "freetext" },
          { name: "任意", role: "freetext" },
        ],
        columns,
      ),
    ).toBeNull();
  });

  test("配列でない・空の名前は拒否する", () => {
    expect(validateColumnLabels(null, columns)).toBeNull();
    expect(validateColumnLabels({}, columns)).toBeNull();
    expect(validateColumnLabels([{ name: "  ", role: "category" }], columns)).toBeNull();
    expect(validateColumnLabels([null], columns)).toBeNull();
  });
});

describe("toNumber (集計と同じ解釈)", () => {
  test("通貨記号・全角数字・会計式の負数を数値にする", () => {
    expect(toNumber("¥2,000")).toBe(2000);
    expect(toNumber("￥2,000")).toBe(2000);
    expect(toNumber("$1,000")).toBe(1000);
    expect(toNumber("３０００円")).toBe(3000);
    expect(toNumber("(1,000)")).toBe(-1000);
    expect(toNumber("−500")).toBe(-500);
    expect(toNumber("50%")).toBe(50);
  });

  test("数値でない値は null", () => {
    expect(toNumber("未回答")).toBeNull();
    // 全角の小数点・記号、見えない文字
    expect(toNumber("１２．５")).toBe(12.5);
    expect(toNumber("－５００")).toBe(-500);
    expect(toNumber("1\u200b000")).toBe(1000);
    expect(toNumber("１，２３４")).toBe(1234);
    // 桁区切りとして筋が通らないカンマは数値にしない (複数選択の回答など)
    expect(toNumber("1,2,3")).toBeNull();
    expect(toNumber("1,23")).toBeNull();
    // 16 進・2 進は数値ではなく ID のことが多い
    expect(toNumber("0x10")).toBeNull();
    expect(toNumber("0b11")).toBeNull();
    expect(toNumber("0")).toBe(0);
    // 通貨記号が括弧の外にある会計表示
    expect(toNumber("¥(1,000)")).toBe(-1000);
    expect(toNumber("￥(1,000)")).toBe(-1000);
    expect(toNumber("(1,000)円")).toBe(-1000);
    expect(toNumber("（1,000）円")).toBe(-1000);
    expect(toNumber("")).toBeNull();
    expect(toNumber("-")).toBeNull();
  });

  test("金額列の役割推定に効く", () => {
    const labels = inferColumnLabels(["金額"], [["¥2,000"], ["¥3,000"]]);
    expect(labels[0]!.role).toBe("amount");
  });
});

describe("toNumber の丸括弧", () => {
  test("桁区切り付きの丸括弧だけを負数にする", () => {
    expect(toNumber("(1,000)")).toBe(-1000);
    expect(toNumber("(12.5)")).toBe(-12.5);
    expect(toNumber("（1,000）")).toBe(-1000);
    expect(toNumber("(1,000円)")).toBe(-1000);
    expect(toNumber("(1,000 円)")).toBe(-1000);
    // 選択肢の見出し "(1)" は数値にしない (列が数値扱いになるのを避ける)
    expect(toNumber("(1)")).toBeNull();
    expect(toNumber("(500)")).toBeNull();
  });

  test("選択肢の列は数値列と判定しない", () => {
    const labels = inferColumnLabels(["区分"], [["(1)"], ["(2)"], ["(1)"]]);
    expect(labels[0]!.role).not.toBe("quantity");
    expect(labels[0]!.role).not.toBe("scale");
  });
});

describe("alignColumnLabels (古い列名の付け替え)", () => {
  test("列数が同じなら位置で現在の列名に付け替える", () => {
    // 旧パーサーは "A (2)" を重複させていた。いまの列名に合わせて保存できる。
    const aligned = alignColumnLabels(
      [
        { name: "A", role: "category", quality: [] },
        { name: "A (2)", role: "quantity", quality: ["missing"] },
        { name: "A (2)", role: "freetext", quality: [] },
      ],
      ["A", "A (2)", "A (2) (2)"],
    );
    expect(
      validateColumnLabels(aligned, ["A", "A (2)", "A (2) (2)", "A (2)"]),
    ).toEqual([
      { name: "A", role: "category", quality: [] },
      { name: "A (2)", role: "quantity", quality: ["missing"] },
      { name: "A (2) (2)", role: "freetext", quality: [] },
    ]);
  });

  test("列数が違う・配列でない場合はそのまま返す", () => {
    const labels = [{ name: "A", role: "category" }];
    expect(alignColumnLabels(labels, ["A", "B"])).toBe(labels);
    expect(alignColumnLabels(null, ["A"])).toBeNull();
    expect(alignColumnLabels([], ["A"])).toEqual([]);
  });
});

describe("alignColumnLabels の順序", () => {
  test("名前がそろっていれば順序が違っても並べ替えない", () => {
    const labels = [
      { name: "B", role: "quantity", quality: [] },
      { name: "A", role: "category", quality: [] },
    ];
    expect(alignColumnLabels(labels, ["A", "B"])).toBe(labels);
  });
});

describe("mergeColumnLabels", () => {
  test("名前が一致するラベルはそのまま使う", () => {
    const stored = [
      { name: "名前", role: "category" as const, quality: [] },
      { name: "金額", role: "amount" as const, quality: ["missing" as const] },
    ];
    const merged = mergeColumnLabels(["名前", "金額"], [["佐藤", "1"]], stored);
    expect(merged[0]).toEqual({ name: "名前", role: "category", quality: [] });
    expect(merged[1]).toEqual({ name: "金額", role: "amount", quality: ["missing"] });
  });

  test("列名がずれていたら位置で引き継ぎ、足りない列は推定で埋める", () => {
    const stored = [{ name: "姓,名\t年齢", role: "category" as const, quality: [] }];
    const merged = mergeColumnLabels(
      ["姓,名", "日付"],
      [
        ["佐藤", "2026-01-01"],
        ["鈴木", "2026-01-02"],
      ],
      stored,
    );
    expect(merged.map((label) => label.name)).toEqual(["姓,名", "日付"]);
    expect(merged[0]).toEqual({ name: "姓,名", role: "category", quality: [] });
    expect(merged[1]!.role).toBe("date");
  });

  test("保存が無ければ推定だけを返す", () => {
    expect(mergeColumnLabels(["A"], [["1"]], [])).toEqual(inferColumnLabels(["A"], [["1"]]));
  });
});
