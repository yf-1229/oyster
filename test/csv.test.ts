import { describe, expect, test } from "vitest";
import {
  MAX_CSV_COLUMNS,
  aggregate,
  detectSeparator,
  decodeSurveyBytes,
  applyFilters,
  parseCsv,
  parseSurveyCsv,
  toCsvText,
  type FilterCondition,
} from "../src/shared/csv";

describe("parseCsv", () => {
  test("シンプルなCSV", () => {
    expect(parseCsv("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("クォート・エスケープ・改行入りフィールド", () => {
    expect(parseCsv('"a,1","b""2","c\n3",d')).toEqual([["a,1", 'b"2', "c\n3", "d"]]);
  });

  test("CRLF と末尾の空行", () => {
    expect(parseCsv("a,b\r\nc,d\r\n\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});

describe("parseSurveyCsv", () => {
  test("列名の正規化と空行除去", () => {
    const parsed = parseSurveyCsv("A,,A\n1,2,3\n\n4,5,6\n");
    expect(parsed).toEqual({
      columns: ["A", "列2", "A (2)"],
      rows: [
        ["1", "2", "3"],
        ["4", "5", "6"],
      ],
    });
  });

  test("行数が少ないデータは不足列を空で埋める", () => {
    const parsed = parseSurveyCsv("A,B\n1");
    expect(parsed?.rows).toEqual([["1", ""]]);
  });

  test("ヘッダーだけのCSVはnull", () => {
    expect(parseSurveyCsv("a,b")).toBeNull();
    expect(parseSurveyCsv("")).toBeNull();
  });
});

describe("applyFilters", () => {
  const columns = ["名前", "点数", "備考"];
  const rows = [
    ["佐藤", "80", "良し"],
    ["田中", "65", ""],
    ["鈴木", "90", "優"],
  ];
  const filter = (condition: FilterCondition) => applyFilters(rows, columns, [condition]);

  test("数値比較は数値として扱う", () => {
    const result = filter({ column: "点数", operator: "gte", value: "80" });
    expect(result.map((row) => row[0])).toEqual(["佐藤", "鈴木"]);
  });

  test("文字列の等価", () => {
    expect(filter({ column: "名前", operator: "eq", value: "田中" })).toEqual([
      ["田中", "65", ""],
    ]);
  });

  test("contains / notContains / empty / notEmpty", () => {
    expect(filter({ column: "備考", operator: "empty", value: "" }).length).toBe(1);
    expect(filter({ column: "備考", operator: "notEmpty", value: "" }).length).toBe(2);
    expect(filter({ column: "名前", operator: "contains", value: "藤" }).length).toBe(1);
    expect(filter({ column: "名前", operator: "notContains", value: "藤" }).length).toBe(2);
  });

  test("複数条件はAND", () => {
    const result = applyFilters(rows, columns, [
      { column: "点数", operator: "gte", value: "60" },
      { column: "点数", operator: "lt", value: "90" },
    ]);
    expect(result.map((row) => row[0])).toEqual(["佐藤", "田中"]);
  });

  test("未知の列はフィルタしない", () => {
    expect(filter({ column: "無い列", operator: "eq", value: "x" }).length).toBe(3);
  });
});

describe("aggregate", () => {
  const columns = ["チーム", "回答者", "満足度"];
  const rows = [
    ["A", "佐藤", "5"],
    ["A", "田中", "3"],
    ["B", "鈴木", "4"],
    ["A", "木村", "未回答"],
  ];

  test("グループ化で件数と平均", () => {
    const result = aggregate(rows, columns, {
      groupBy: ["チーム"],
      metrics: [{ column: "満足度", kind: "avg" }],
    });
    expect(result.header).toEqual(["チーム", "件数", "満足度 (平均)"]);
    expect(result.rows).toEqual([
      ["A", "3", "4"],
      ["B", "1", "4"],
    ]);
  });

  test("複数列のグループ化と合計・ユニーク数", () => {
    const result = aggregate(rows, columns, {
      groupBy: ["チーム"],
      metrics: [
        { column: "満足度", kind: "sum" },
        { column: "回答者", kind: "distinct" },
      ],
    });
    expect(result.rows[0]).toEqual(["A", "3", "8", "3"]);
  });

  test("グループ化なしは全体1行", () => {
    const result = aggregate(rows, columns, {
      groupBy: [],
      metrics: [{ column: "満足度", kind: "max" }],
    });
    expect(result.rows).toEqual([["4", "5"]]);
  });
});

describe("toCsvText", () => {
  test("クォートが必要なフィールドをエスケープする", () => {
    expect(toCsvText(["a", "b"], [["x,y"], ['"q"']])).toBe('a,b\r\n"x,y"\r\n"""q"""');
  });
});

describe("TSV とデコード", () => {
  test("タブ区切り", () => {
    expect(parseCsv("a\tb\n1\t2", "\t")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  test("TSV をヘッダー付きで解釈", () => {
    const parsed = parseSurveyCsv("性別\t満足度\n男性\t4", "\t");
    expect(parsed!.columns).toEqual(["性別", "満足度"]);
  });

  test("decodeSurveyBytes: UTF-8 はそのまま", async () => {
    const bytes = new TextEncoder().encode("名前,回答\n太郎,はい");
    const decoded = decodeSurveyBytes(bytes.buffer);
    expect(decoded.separator).toBe(",");
    expect(decoded.text).toContain("太郎");
  });

  test("decodeSurveyBytes: Shift-JIS をフォールバック", () => {
    const shiftJis = Uint8Array.from([0x89, 0x9e, 0x93, 0x9a, 0x2c, 0x0a]); // 「応答,\n」
    const decoded = decodeSurveyBytes(shiftJis.buffer);
    expect(decoded.text.startsWith("応答")).toBe(true);
  });

  test("decodeSurveyBytes: タブ優先の判定", () => {
    const bytes = new TextEncoder().encode("名前\t\t回答\n太郎\t\tはい");
    expect(decodeSurveyBytes(bytes.buffer).separator).toBe("\t");
  });
});

describe("BOM と区切り文字のゆらぎ", () => {
  test("UTF-8 BOM が付いていても列名がずれない", () => {
    const parsed = parseSurveyCsv("\uFEFF名前,回答\n太郎,はい");
    expect(parsed!.columns).toEqual(["名前", "回答"]);
    expect(parsed!.rows).toEqual([["太郎", "はい"]]);
  });

  test("sep= のヒント行を読み飛ばして区切り文字を決める", () => {
    const parsed = parseSurveyCsv("sep=;\r\n名前;回答\r\n太郎;はい");
    expect(parsed!.columns).toEqual(["名前", "回答"]);
    expect(parsed!.rows).toEqual([["太郎", "はい"]]);
  });

  test("sep= のヒントは CR だけの改行でも認識する", () => {
    const parsed = parseSurveyCsv("sep=,\rA,B\r1,2");
    expect(parsed!.columns).toEqual(["A", "B"]);
    expect(parsed!.rows).toEqual([["1", "2"]]);
  });

  test("区切り文字を省略するとタブ区切りを自動判定する (取り込み後の再読込)", () => {
    const parsed = parseSurveyCsv("性別\t満足度\n男性\t4\n女性\t5");
    expect(parsed!.columns).toEqual(["性別", "満足度"]);
    expect(parsed!.rows).toHaveLength(2);
  });

  test("クォート内の区切り文字では判定が揺れない", () => {
    expect(detectSeparator('"a,b",c\n1,2')).toBe(",");
    expect(detectSeparator('"a\tb"\tc')).toBe("\t");
  });

  test("decodeSurveyBytes は BOM とヒント行を落とす", () => {
    // `sep=,` + 改行 + データ (BOM 付き UTF-8)
    const utf8 = new TextEncoder().encode("\uFEFFsep=,\n名前,回答\n太郎,はい");
    const decoded = decodeSurveyBytes(utf8.buffer as ArrayBuffer);
    expect(decoded.separator).toBe(",");
    expect(decoded.text.startsWith("名前")).toBe(true);
  });

  test("decodeSurveyBytes: Excel の UTF-16LE (BOM 付き) を読む", () => {
    const text = "名前\t回答\r\n太郎\tはい";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < text.length; i += 1) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 0xff;
      bytes[3 + i * 2] = text.charCodeAt(i) >> 8;
    }
    const decoded = decodeSurveyBytes(bytes.buffer);
    expect(decoded.separator).toBe("\t");
    expect(decoded.text.startsWith("名前")).toBe(true);
  });
});

describe("parseCsv の壊れた入力", () => {
  test("フィールド途中のクォートは文字として残す", () => {
    expect(parseCsv('a,b\n1,3"')).toEqual([
      ["a", "b"],
      ["1", '3"'],
    ]);
  });

  test("閉じられないクォートは取り込み時だけ弾く", () => {
    // 新規取り込みは不正として拒否する
    expect(parseSurveyCsv('a,b\n"x,y\n', undefined, { rejectUnterminatedQuote: true })).toBeNull();
    // 既存の保存データは従来どおり読める (開けなくなる回帰を避ける)
    expect(parseSurveyCsv('a,b\n"x,y\n')).toEqual({
      columns: ["a", "b"],
      rows: [["x,y\n", ""]],
    });
    expect(parseCsv('a,b\n"x,y\n')).toEqual([
      ["a", "b"],
      ["x,y\n"],
    ]);
  });
});

describe("列名の一意性", () => {
  test("接尾辞つきの列名と衝突しても一意にする", () => {
    const parsed = parseSurveyCsv("A,A,A (2)\n1,2,3");
    expect(parsed!.columns).toEqual(["A", "A (2)", "A (2) (2)"]);
    expect(new Set(parsed!.columns).size).toBe(3);
  });

  test("空の列名は 列N になり、重複しない", () => {
    const parsed = parseSurveyCsv(",,\n1,2,3");
    expect(parsed!.columns).toEqual(["列1", "列2", "列3"]);
  });
});

describe("数値の解釈", () => {
  const columns = ["項目", "金額"];
  const rows = [
    ["A", "1,000"],
    ["A", "¥2,000"],
    ["A", "３０００円"],
    ["A", "(1,000)"],
    ["A", "50%"],
    ["A", "未回答"],
    ["A", "−500"],
  ];

  test("円・全角数字・会計式の負数を数値として合計する", () => {
    const result = aggregate(rows, columns, {
      groupBy: ["項目"],
      metrics: [{ column: "金額", kind: "sum" }],
    });
    expect(result.rows[0]).toEqual(["A", "7", "4550"]);
  });

  test("数値が無い列の平均・最小・最大は空セル", () => {
    const result = aggregate([["A", "あり"], ["A", "なし"]], columns, {
      groupBy: ["項目"],
      metrics: [
        { column: "金額", kind: "avg" },
        { column: "金額", kind: "min" },
        { column: "金額", kind: "max" },
        { column: "金額", kind: "sum" },
      ],
    });
    expect(result.rows[0]).toEqual(["A", "2", "", "", "", "0"]);
  });

  test("ユニーク数は空セルを数えない", () => {
    const result = aggregate(
      [
        ["A", ""],
        ["A", ""],
      ],
      columns,
      { groupBy: ["項目"], metrics: [{ column: "金額", kind: "distinct" }] },
    );
    expect(result.rows[0]).toEqual(["A", "2", "0"]);
  });
});

describe("aggregate の列ずれ", () => {
  test("存在しない列を指定してもヘッダーと行の幅が一致する", () => {
    const result = aggregate([["A", "1"]], ["項目", "値"], {
      groupBy: ["無い列", "項目"],
      metrics: [
        { column: "値", kind: "sum" },
        { column: "無い列", kind: "sum" },
      ],
    });
    expect(result.header).toEqual(["項目", "件数", "値 (合計)"]);
    expect(result.rows).toEqual([["A", "1", "1"]]);
    for (const row of result.rows) expect(row).toHaveLength(result.header.length);
  });

  test("同じ列の重複指定は 1 回だけ集計する", () => {
    const result = aggregate([["A", "2"]], ["項目", "値"], {
      groupBy: ["項目", "項目"],
      metrics: [
        { column: "値", kind: "sum" },
        { column: "値", kind: "sum" },
      ],
    });
    expect(result.header).toEqual(["項目", "件数", "値 (合計)"]);
    expect(result.rows).toEqual([["A", "1", "2"]]);
  });
});

describe("列数と行の幅の上限", () => {
  test("200 列までは読み、201 列は拒否する", () => {
    const header = (count: number) => Array.from({ length: count }, (_, i) => `c${i}`).join(",");
    const row = (count: number) => Array.from({ length: count }, () => "1").join(",");
    expect(parseSurveyCsv(`${header(MAX_CSV_COLUMNS)}\n${row(MAX_CSV_COLUMNS)}`)?.columns).toHaveLength(
      MAX_CSV_COLUMNS,
    );
    expect(parseSurveyCsv(`${header(MAX_CSV_COLUMNS + 1)}\n${row(MAX_CSV_COLUMNS + 1)}`)).toBeNull();
  });

  test("ヘッダーより多いセルは切り捨て、足りないセルは空で埋める", () => {
    expect(parseSurveyCsv("A,B\n1,2,3,4,5")?.rows).toEqual([["1", "2"]]);
    expect(parseSurveyCsv("A,B,C\n1")?.rows).toEqual([["1", "", ""]]);
  });
});
