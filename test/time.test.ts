import { describe, expect, test } from "vitest";
import { compareDuePriority, type Task } from "../src/shared/tasks";
import {
  formatDateTime,
  formatDue,
  formatDueWithWeekday,
  isOverdue,
  normalizeDue,
  nowJst,
  quickDue,
  toDateTimeInput,
  weekdayJst,
} from "../src/shared/time";

describe("nowJst", () => {
  test("UTC を JST の YYYY-MM-DDTHH:mm にする", () => {
    expect(nowJst(Date.UTC(2026, 10, 8, 0, 0))).toBe("2026-11-08T09:00");
  });
});

describe("formatDue", () => {
  test("日時は M/D HH:mm", () => {
    expect(formatDue("2026-11-08T18:00")).toBe("11/8 18:00");
  });

  test("23:59 は日付だけ", () => {
    expect(formatDue("2026-11-08T23:59")).toBe("11/8");
  });
});

describe("weekdayJst", () => {
  test("2026-11-08 は日曜", () => {
    expect(weekdayJst("2026-11-08T18:00")).toBe("日");
  });

  test("2026-11-13 は金曜", () => {
    expect(weekdayJst("2026-11-13")).toBe("金");
  });
});

describe("formatDateTime", () => {
  test("年・曜日・時刻を落とさない", () => {
    expect(formatDateTime("2026-11-06T10:00")).toBe("2026-11-06 (金) 10:00");
    expect(formatDateTime("2026-01-05 09:30")).toBe("2026-01-05 (月) 09:30");
  });

  test("日付だけの値は日付だけ", () => {
    expect(formatDateTime("2026-11-01")).toBe("2026-11-01 (日)");
  });

  test("解釈できない値は空文字", () => {
    expect(formatDateTime("")).toBe("");
    expect(formatDateTime("2026-02-30")).toBe("");
    expect(formatDateTime(null)).toBe("");
  });
});

describe("formatDueWithWeekday", () => {
  test("曜日付きで M/D (曜) HH:mm", () => {
    expect(formatDueWithWeekday("2026-11-08T18:00")).toBe("11/8 (日) 18:00");
  });

  test("23:59 は曜日付き日付だけ", () => {
    expect(formatDueWithWeekday("2026-11-13T23:59")).toBe("11/13 (金)");
  });
});

describe("isOverdue", () => {
  test("現在より前なら true", () => {
    expect(isOverdue("2026-11-08T18:00", "2026-11-08T18:01")).toBe(true);
    expect(isOverdue("2026-11-08T18:00", "2026-11-08T17:59")).toBe(false);
    expect(isOverdue(null)).toBe(false);
  });
});

describe("toDateTimeInput", () => {
  test("日付のみは T23:59 を補う", () => {
    expect(toDateTimeInput("2026-11-08")).toBe("2026-11-08T23:59");
    expect(toDateTimeInput("2026-11-08T18:00:00")).toBe("2026-11-08T18:00");
    expect(toDateTimeInput(null)).toBe("");
  });
});

describe("quickDue", () => {
  test("今日は now の日付で時刻は 18:00", () => {
    expect(quickDue("today", "", "2026-11-08T09:00")).toBe("2026-11-08T18:00");
  });

  test("明日は now 基準で、時刻は current から引き継ぐ", () => {
    expect(quickDue("tomorrow", "2026-11-20T10:30", "2026-11-08T09:00")).toBe(
      "2026-11-09T10:30",
    );
  });

  test("今週末は直近の土曜 (日曜から)", () => {
    expect(quickDue("weekend", "", "2026-11-08T09:00")).toBe("2026-11-14T18:00");
  });

  test("今週末は土曜なら当日", () => {
    expect(quickDue("weekend", "", "2026-11-14T09:00")).toBe("2026-11-14T18:00");
  });

  test("来週は 7 日後", () => {
    expect(quickDue("nextweek", "", "2026-11-08T09:00")).toBe("2026-11-15T18:00");
  });
});

const makeTask = (dueDate: string | null, priority: "high" | "medium" | "low") =>
  ({
    id: dueDate ?? priority,
    title: "",
    description: null,
    status: "todo",
    priority,
    dueDate,
    assigneeIds: [],
    position: 0,
    labels: [],
    groupId: null,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
    deletedAt: null,
  }) as Task;

describe("compareDuePriority", () => {
  test("期限の日時で比較する (なしは最後)", () => {
    expect(
      compareDuePriority(makeTask("2026-11-09T10:00", "low"), makeTask("2026-11-08T18:00", "high")),
    ).toBeGreaterThan(0);
    expect(compareDuePriority(makeTask(null, "high"), makeTask("2026-11-08T18:00", "low"))).toBeGreaterThan(0);
  });

  test("期限が同じなら優先度で比較する", () => {
    expect(
      compareDuePriority(makeTask("2026-11-08T18:00", "high"), makeTask("2026-11-08T18:00", "low")),
    ).toBeLessThan(0);
    expect(
      compareDuePriority(makeTask("2026-11-08T18:00", "low"), makeTask("2026-11-08T18:00", "high")),
    ).toBeGreaterThan(0);
    expect(compareDuePriority(makeTask(null, "medium"), makeTask(null, "medium"))).toBe(0);
  });
});

describe("normalizeDue", () => {
  test("日時は分までに切り詰める", () => {
    expect(normalizeDue("2026-11-08T18:00:30")).toBe("2026-11-08T18:00");
    expect(normalizeDue("2026-11-08 18:00")).toBe("2026-11-08T18:00");
  });

  test("日付だけの値はその日の 23:59", () => {
    expect(normalizeDue("2026-11-08")).toBe("2026-11-08T23:59");
  });

  test("実在しない日付・時刻は null", () => {
    expect(normalizeDue("2026-02-30")).toBeNull();
    expect(normalizeDue("2026-13-01T10:00")).toBeNull();
    expect(normalizeDue("2026-11-08T24:00")).toBeNull();
    expect(normalizeDue("2026-11-08T10:60")).toBeNull();
    expect(normalizeDue("")).toBeNull();
    expect(normalizeDue(null)).toBeNull();
    expect(normalizeDue(undefined)).toBeNull();
    expect(normalizeDue("next week")).toBeNull();
  });

  test("タイムゾーン接尾辞は無視して壁時計として扱う", () => {
    expect(normalizeDue("2026-11-08T18:00:00.000Z")).toBe("2026-11-08T18:00");
    expect(normalizeDue("2026-11-08T18:00+09:00")).toBe("2026-11-08T18:00");
  });
});

describe("解釈できない値の表示", () => {
  test("formatDue は空文字 (NaN を画面に出さない)", () => {
    expect(formatDue("")).toBe("");
    expect(formatDue(null)).toBe("");
    expect(formatDue("不正")).toBe("");
    expect(formatDue("2026-02-30T10:00")).toBe("");
  });

  test("weekdayJst / formatDueWithWeekday は空文字", () => {
    expect(weekdayJst("")).toBe("");
    expect(weekdayJst("2026-02-30")).toBe("");
    expect(formatDueWithWeekday("")).toBe("");
    expect(formatDueWithWeekday("不正")).toBe("");
  });

  test("秒とタイムゾーン接尾辞を受けても表示は変わらない", () => {
    expect(formatDue("2026-11-08T18:00:30")).toBe("11/8 18:00");
    expect(formatDueWithWeekday("2026-11-08T18:00:00Z")).toBe("11/8 (日) 18:00");
  });
});

describe("isOverdue の境界", () => {
  test("日付だけの期限はその日の 23:59 まで期限切れにしない", () => {
    expect(isOverdue("2026-11-08", "2026-11-08T10:00")).toBe(false);
    expect(isOverdue("2026-11-08", "2026-11-08T23:58")).toBe(false);
    expect(isOverdue("2026-11-08", "2026-11-09T00:00")).toBe(true);
  });

  test("不正な値は期限切れにしない", () => {
    expect(isOverdue("", "2026-11-08T18:00")).toBe(false);
    expect(isOverdue("不正", "2026-11-08T18:00")).toBe(false);
    expect(isOverdue("2026-11-08T18:00", "")).toBe(false);
    expect(isOverdue("2026-11-08T18:00", "不正")).toBe(false);
  });

  test("秒が付いていても分単位で比較する", () => {
    expect(isOverdue("2026-11-08T18:00:30", "2026-11-08T18:00")).toBe(false);
    expect(isOverdue("2026-11-08T18:00:30", "2026-11-08T18:01")).toBe(true);
  });
});

describe("quickDue の時刻の扱い", () => {
  test("不正な時刻は 18:00 にフォールバックする", () => {
    expect(quickDue("today", "2026-11-08T99:99", "2026-11-08T09:00")).toBe("2026-11-08T18:00");
    expect(quickDue("today", "2026-11-08", "2026-11-08T09:00")).toBe("2026-11-08T18:00");
  });

  test("月末・年末をまたいでも日付が繰り上がる", () => {
    expect(quickDue("tomorrow", "", "2026-12-31T09:00")).toBe("2027-01-01T18:00");
    expect(quickDue("weekend", "", "2026-11-30T09:00")).toBe("2026-12-05T18:00");
  });
});

describe("compareDuePriority の正規化", () => {
  test("日付だけの期限は同日 23:59 として後ろに並ぶ", () => {
    expect(
      compareDuePriority(makeTask("2026-11-08", "high"), makeTask("2026-11-08T10:00", "low")),
    ).toBeGreaterThan(0);
  });

  test("不正な期限は期限なしと同じ扱いで最後", () => {
    expect(compareDuePriority(makeTask("不正", "high"), makeTask("2026-11-08T18:00", "low"))).toBeGreaterThan(0);
    expect(compareDuePriority(makeTask("不正", "medium"), makeTask(null, "medium"))).toBe(0);
  });
});

describe("normalizeDue の末尾", () => {
  test("タイムゾーン接尾辞のあとに余計な文字があれば null", () => {
    expect(normalizeDue("2026-11-08T18:00junk")).toBeNull();
    expect(normalizeDue("2026-11-08T18:00 補足")).toBeNull();
    expect(normalizeDue("2026-11-08T18:00:00.500Z")).toBe("2026-11-08T18:00");
    expect(normalizeDue("2026-11-08T18:00:00.500+0900")).toBe("2026-11-08T18:00");
  });
});
