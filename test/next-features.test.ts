import { describe, expect, it } from "vitest";
import {
  nextOccurrence,
  recurrenceEnded,
  type Task,
} from "../src/shared/tasks";
import {
  EMPTY_BOARD_FILTER,
  filterTasks,
  isFilterActive,
  type BoardFilter,
} from "../src/shared/views";
import {
  currentMonth,
  monthGrid,
  monthRange,
  shiftMonth,
} from "../src/shared/calendar";
import { digestAlreadySent, renderDigest, shouldSendDigest } from "../src/shared/digest";
import {
  describeTemplate,
  templatePermission,
  type TaskTemplatePayload,
} from "../src/shared/templates";
import {
  matchesConditions,
  matchesTrigger,
  parseActions,
  parseTrigger,
  planAutomationActions,
} from "../src/worker/automation";
import type { AutomationRule } from "../src/shared/automation";
import {
  automationInput,
  automationOrderInput,
  meSettingsInput,
  taskInput,
  templateInput,
} from "../src/worker/validation";

describe("nextOccurrence", () => {
  it("毎日は翌日、毎週は7日後", () => {
    expect(nextOccurrence("2026-01-31T10:00", "daily")).toBe("2026-02-01T10:00");
    expect(nextOccurrence("2026-01-31T10:00", "weekly")).toBe("2026-02-07T10:00");
  });

  it("毎月は月末を翌月の末日に丸める", () => {
    expect(nextOccurrence("2026-01-31T09:30", "monthly")).toBe("2026-02-28T09:30");
    expect(nextOccurrence("2026-01-15T23:59", "monthly")).toBe("2026-02-15T23:59");
  });

  it("none と不正な日付は null", () => {
    expect(nextOccurrence("2026-01-01T10:00", "none")).toBeNull();
    expect(nextOccurrence("", "daily")).toBeNull();
  });
});

describe("recurrenceEnded", () => {
  it("終了日を過ぎたら true。終了日当日は false", () => {
    expect(recurrenceEnded("2026-03-01T10:00", "2026-02-28")).toBe(true);
    expect(recurrenceEnded("2026-02-28T10:00", "2026-02-28")).toBe(false);
    expect(recurrenceEnded("2026-03-01T10:00", null)).toBe(false);
  });
});

function task(overrides: Partial<Task>): Task {
  return {
    id: "t1",
    title: "議事録を共有",
    description: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    assigneeIds: [],
    assigneeSelectors: [],
    recurrence: "none",
    recurrenceUntil: null,
    recurrenceSeriesId: null,
    position: 0,
    labels: [],
    groupId: "g1",
    checklist: { total: 0, done: 0 },
    blockedBy: [],
    blocks: [],
    createdBy: "u1",
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

describe("filterTasks", () => {
  const tasks = [
    task({ id: "a", title: "ロゴ候補", priority: "high", labels: ["デザイン"], assigneeIds: ["u1"] }),
    task({ id: "b", title: "会場の下見", priority: "low", dueDate: "2026-02-01T10:00" }),
    task({ id: "c", title: "完了済み", dueDate: "2026-01-01T10:00", status: "done" }),
  ];
  const filter = (patch: Partial<BoardFilter>): BoardFilter => ({ ...EMPTY_BOARD_FILTER, ...patch });

  it("テキスト・担当・優先度・ラベルで絞り込む", () => {
    expect(filterTasks(tasks, filter({ text: "ロゴ" })).map((item) => item.id)).toEqual(["a"]);
    expect(filterTasks(tasks, filter({ assigneeId: "u1" })).map((item) => item.id)).toEqual(["a"]);
    expect(filterTasks(tasks, filter({ priority: "low" })).map((item) => item.id)).toEqual(["b"]);
    expect(filterTasks(tasks, filter({ label: "デザイン" })).map((item) => item.id)).toEqual(["a"]);
  });

  it("期限切れのみは未完了かつ期限が過去", () => {
    expect(filterTasks(tasks, filter({ overdueOnly: true }), "2026-02-10T00:00").map((item) => item.id)).toEqual(["b"]);
  });

  it("空のフィルタは全件、isFilterActive は入力を検知する", () => {
    expect(filterTasks(tasks, EMPTY_BOARD_FILTER)).toHaveLength(3);
    expect(isFilterActive(EMPTY_BOARD_FILTER)).toBe(false);
    expect(isFilterActive(filter({ text: "x" }))).toBe(true);
    expect(isFilterActive(filter({ overdueOnly: true }))).toBe(true);
  });
});

describe("calendar", () => {
  it("月グリッドは 6 週 × 7 日で、月初を含む", () => {
    const weeks = monthGrid(2026, 2);
    expect(weeks).toHaveLength(6);
    expect(weeks.flat()).toHaveLength(42);
    expect(weeks[0]?.[0]?.date).toBe("2026-02-01");
    expect(weeks.flat().filter((day) => day.inMonth)).toHaveLength(28);
  });

  it("月の範囲と前後の移動", () => {
    expect(monthRange(2026, 2)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange(2024, 2).to).toBe("2024-02-29");
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(currentMonth("2026-03-15T10:00")).toEqual({ year: 2026, month: 3 });
  });
});

describe("digest", () => {
  it("daily は毎日、weekly は月曜だけ", () => {
    const monday = new Date(Date.UTC(2026, 1, 2));
    const tuesday = new Date(Date.UTC(2026, 1, 3));
    expect(shouldSendDigest("daily", tuesday)).toBe(true);
    expect(shouldSendDigest("weekly", monday)).toBe(true);
    expect(shouldSendDigest("weekly", tuesday)).toBe(false);
    expect(shouldSendDigest("off", monday)).toBe(false);
  });

  it("設定した時刻 (JST) にだけ送る", () => {
    const at21 = new Date("2026-02-03T21:00:00+09:00");
    const at20 = new Date("2026-02-03T20:00:00+09:00");
    expect(shouldSendDigest("daily", at21, 21)).toBe(true);
    expect(shouldSendDigest("daily", at20, 21)).toBe(false);
    expect(shouldSendDigest("daily", at21, 9)).toBe(false);
  });

  it("weekly は指定した曜日 (JST) だけ", () => {
    const monday21 = new Date("2026-02-02T21:00:00+09:00");
    const tuesday21 = new Date("2026-02-03T21:00:00+09:00");
    expect(shouldSendDigest("weekly", monday21, 21, 1)).toBe(true);
    expect(shouldSendDigest("weekly", tuesday21, 21, 1)).toBe(false);
    expect(shouldSendDigest("weekly", monday21, 21, 2)).toBe(false);
    expect(shouldSendDigest("weekly", monday21, 20, 1)).toBe(false);
  });

  it("同じ日に二重送信しない", () => {
    const sent = new Date("2026-02-02T21:00:00+09:00");
    expect(digestAlreadySent("daily", sent, new Date("2026-02-02T21:00:05+09:00"))).toBe(true);
    expect(digestAlreadySent("daily", sent, new Date("2026-02-02T22:00:00+09:00"))).toBe(true);
    expect(digestAlreadySent("daily", sent, new Date("2026-02-03T21:00:00+09:00"))).toBe(false);
    expect(digestAlreadySent("weekly", sent, new Date("2026-02-07T21:00:00+09:00"))).toBe(true);
    expect(digestAlreadySent("weekly", sent, new Date("2026-02-09T21:00:00+09:00"))).toBe(false);
    expect(digestAlreadySent("daily", null, sent)).toBe(false);
  });

  it("配信時刻・曜日の範囲を検証する", () => {
    expect(meSettingsInput.safeParse({ digestHour: 21 }).success).toBe(true);
    expect(meSettingsInput.safeParse({ digestHour: 24 }).success).toBe(false);
    expect(meSettingsInput.safeParse({ digestWeekday: 6 }).success).toBe(true);
    expect(meSettingsInput.safeParse({ digestWeekday: 7 }).success).toBe(false);
  });

  it("HTML をエスケープし、空でも本文を返す", () => {
    const rendered = renderDigest(
      {
        tasks: [{ id: "t1", title: "<script>alert(1)</script>", dueDate: "2026-02-03T10:00", groupName: "開発" }],
        events: [],
        decisions: [],
      },
      new Date(Date.UTC(2026, 1, 2)),
    );
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.subject).toContain("2/2");

    const empty = renderDigest({ tasks: [], events: [], decisions: [] });
    expect(empty.text).toContain("今週の更新はありません");
  });
});

describe("template helpers", () => {
  it("kind ごとの必要権限", () => {
    expect(templatePermission("task")).toBe("task.create");
    expect(templatePermission("decision")).toBe("decision.create");
    expect(templatePermission("minute")).toBe("log.edit");
  });

  it("一覧用の説明文", () => {
    const payload: TaskTemplatePayload = {
      title: "定例の議事録",
      description: null,
      priority: "high",
      status: "todo",
      labels: ["会議"],
      assigneeIds: [],
      assigneeSelectors: [],
      dueTime: "10:00",
    };
    expect(describeTemplate("task", payload)).toContain("10:00");
    expect(describeTemplate("task", payload)).toContain("会議");
  });
});

describe("automation parsing", () => {
  it("trigger を読み、壊れた設定は既定値に落とす", () => {
    expect(parseTrigger("task.created", "{}")).toEqual({ type: "task.created" });
    expect(parseTrigger("task.status_changed", '{"to":"done"}')).toEqual({
      type: "task.status_changed",
      to: "done",
    });
    expect(parseTrigger("task.status_changed", "not json")).toEqual({
      type: "task.status_changed",
      to: "doing",
    });
  });

  it("valid なアクションだけを残す", () => {
    expect(
      parseActions(
        JSON.stringify([
          { type: "set_priority", value: "high" },
          { type: "set_priority", value: "urgent" },
          { type: "add_label", value: " 重要 " },
          { type: "assign_user", userId: "" },
          { type: "unknown" },
        ]),
      ),
    ).toEqual([
      { type: "set_priority", value: "high" },
      { type: "add_label", value: "重要" },
    ]);
    expect(parseActions("[]")).toEqual([]);
    expect(parseActions("broken")).toEqual([]);
  });

  it("trigger の一致判定", () => {
    expect(matchesTrigger({ type: "task.created" }, { type: "task.created" })).toBe(true);
    expect(matchesTrigger({ type: "task.created" }, { type: "task.status_changed", to: "done" })).toBe(false);
    expect(
      matchesTrigger({ type: "task.status_changed", to: "done" }, { type: "task.status_changed", to: "done" }),
    ).toBe(true);
    expect(
      matchesTrigger({ type: "task.status_changed", to: "done" }, { type: "task.status_changed", to: "doing" }),
    ).toBe(false);
  });

  it("conditions を trigger_config から読み、空なら条件なし", () => {
    expect(
      parseTrigger("task.created", '{"conditions":{"label":"重要","priority":"high"}}'),
    ).toEqual({ type: "task.created", conditions: { label: "重要", priority: "high" } });
    expect(
      parseTrigger("task.status_changed", '{"to":"done","conditions":{"assigneeId":"u1"}}'),
    ).toEqual({ type: "task.status_changed", to: "done", conditions: { assigneeId: "u1" } });
    expect(parseTrigger("task.created", '{"conditions":{}}')).toEqual({ type: "task.created" });
    expect(parseTrigger("task.created", "broken")).toEqual({ type: "task.created" });
  });
});

function automationRule(
  input: Pick<AutomationRule, "id"> & Partial<AutomationRule>,
): AutomationRule {
  return {
    groupId: "g1",
    name: input.id,
    enabled: true,
    trigger: { type: "task.created" },
    actions: [],
    position: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...input,
  };
}

describe("automation conditions", () => {
  const state = { priority: "medium" as const, labels: ["bug"], assigneeIds: ["u1"] };

  it("条件なしは常に一致し、指定した条件は AND で絞る", () => {
    expect(matchesConditions(undefined, state)).toBe(true);
    expect(matchesConditions({}, state)).toBe(true);
    expect(matchesConditions({ label: "bug" }, state)).toBe(true);
    expect(matchesConditions({ label: "feature" }, state)).toBe(false);
    expect(matchesConditions({ assigneeId: "u1" }, state)).toBe(true);
    expect(matchesConditions({ assigneeId: "u2" }, state)).toBe(false);
    expect(matchesConditions({ priority: "medium" }, state)).toBe(true);
    expect(matchesConditions({ priority: "high" }, state)).toBe(false);
    expect(matchesConditions({ label: "bug", assigneeId: "u1", priority: "medium" }, state)).toBe(true);
    expect(matchesConditions({ label: "bug", assigneeId: "u2" }, state)).toBe(false);
  });

  it("条件不一致のルールは適用しない (既存ルールは常に一致)", () => {
    const plan = planAutomationActions(
      [
        automationRule({ id: "always" }),
        automationRule({ id: "high", trigger: { type: "task.created", conditions: { priority: "high" } } }),
        automationRule({ id: "bug", trigger: { type: "task.created", conditions: { label: "bug" } } }),
      ],
      { type: "task.created" },
      state,
    );
    expect(plan.rules.map((rule) => rule.id)).toEqual(["always", "bug"]);
  });

  it("position 昇順に評価し、同一フィールドは後勝ち", () => {
    const plan = planAutomationActions(
      [
        automationRule({
          id: "last",
          position: 2,
          actions: [{ type: "set_priority", value: "high" }],
        }),
        automationRule({
          id: "first",
          position: 0,
          actions: [{ type: "set_priority", value: "low" }],
        }),
        automationRule({
          id: "middle",
          position: 1,
          actions: [{ type: "add_label", value: "自動" }],
        }),
      ],
      { type: "task.created" },
      state,
    );
    expect(plan.rules.map((rule) => rule.id)).toEqual(["first", "middle", "last"]);
    expect(plan.priority).toBe("high");
    expect(plan.labels).toEqual(["bug", "自動"]);
    expect(plan.changed).toBe(true);
  });
});

describe("new validation schemas", () => {
  it("taskInput は recurrence の既定値 none", () => {
    const parsed = taskInput.safeParse({ title: "x", groupId: "g1" });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.recurrence).toBe("none");
    expect(taskInput.safeParse({ title: "x", groupId: "g1", recurrence: "yearly" }).success).toBe(false);
  });

  it("templateInput は kind ごとの payload を検証する", () => {
    expect(
      templateInput.safeParse({
        kind: "minute",
        groupId: "g1",
        name: "定例",
        payload: { title: "定例", bodyMarkdown: "本文", url: "https://example.com" },
      }).success,
    ).toBe(true);
    expect(
      templateInput.safeParse({
        kind: "task",
        groupId: "g1",
        name: "定例",
        payload: { title: "x", priority: "urgent" },
      }).success,
    ).toBe(false);
  });

  it("automationInput はアクション 1 件以上", () => {
    const base = {
      groupId: "g1",
      name: "完了時",
      trigger: { type: "task.status_changed", to: "done" },
    };
    expect(
      automationInput.safeParse({ ...base, actions: [{ type: "set_priority", value: "high" }] }).success,
    ).toBe(true);
    expect(automationInput.safeParse({ ...base, actions: [] }).success).toBe(false);
    expect(
      automationInput.safeParse({
        ...base,
        trigger: {
          type: "task.status_changed",
          to: "done",
          conditions: { label: "重要", assigneeId: "u1", priority: "high" },
        },
        actions: [{ type: "set_priority", value: "high" }],
      }).success,
    ).toBe(true);
    expect(
      automationInput.safeParse({
        ...base,
        trigger: { type: "task.created", conditions: { priority: "urgent" } },
        actions: [{ type: "set_priority", value: "high" }],
      }).success,
    ).toBe(false);
    expect(
      automationInput.safeParse({
        ...base,
        trigger: { type: "task.created", conditions: { unknown: "x" } },
        actions: [{ type: "set_priority", value: "high" }],
      }).success,
    ).toBe(false);
  });

  it("automationOrderInput は ids の配列を要求する", () => {
    expect(automationOrderInput.safeParse({ groupId: "g1", ids: ["a", "b"] }).success).toBe(true);
    expect(automationOrderInput.safeParse({ groupId: "g1", ids: [] }).success).toBe(false);
  });
});
