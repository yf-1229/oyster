import { describe, expect, it, test } from "vitest";
import { parseTaskInput, parseTaskPatch } from "../src/worker/tasks/validation";
import { suggestLabelsByKeyword } from "../src/worker/files/labels";
import {
  checklistInput,
  checklistPatch,
  commentInput,
  commentPatch,
  goWithMeSearchInput,
  groupInput,
  inviteCodeInput,
  organizationRoleInput,
  reactionInput,
} from "../src/worker/validation";

describe("suggestLabelsByKeyword", () => {
  test("テキストからキーワードでラベル候補を返す", () => {
    expect(suggestLabelsByKeyword("次回MTGの議事録を共有")).toEqual(
      expect.arrayContaining(["会議", "議事録"]),
    );
  });

  test("該当が無ければ空配列", () => {
    expect(suggestLabelsByKeyword("こんにちは")).toEqual([]);
  });
});

describe("parseTaskInput", () => {
  test("title を trim し、priority の既定値は medium、status の既定値は todo", () => {
    const result = parseTaskInput({ title: "  議事録を共有  ", groupId: "g1" });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      title: "議事録を共有",
      priority: "medium",
      status: "todo",
      description: null,
      dueDate: null,
      assigneeIds: [],
      assigneeSelectors: [],
      labels: [],
      recurrence: "none",
      recurrenceUntil: null,
      groupId: "g1",
    });
  });

  test("作成時に status を指定できる", () => {
    const result = parseTaskInput({ title: "x", status: "doing", groupId: "g1" });
    expect(result.success).toBe(true);
    expect(result.data?.status).toBe("doing");
  });

  test("空の title は拒否する", () => {
    expect(parseTaskInput({ title: "   ", groupId: "g1" }).success).toBe(false);
  });

  test("未知のフィールドは拒否する (createdBy の上書き防止)", () => {
    expect(parseTaskInput({ title: "x", createdBy: "attacker", groupId: "g1" }).success).toBe(
      false,
    );
  });

  test("dueDate は日時を受け付け、日付のみは T23:59 に正規化する", () => {
    const dateOnly = parseTaskInput({ title: "x", dueDate: "2026-11-30", groupId: "g1" });
    expect(dateOnly.success).toBe(true);
    if (dateOnly.success) expect(dateOnly.data.dueDate).toBe("2026-11-30T23:59");
    expect(
      parseTaskInput({ title: "x", dueDate: "2026-11-30T18:00", groupId: "g1" }).success,
    ).toBe(true);
    expect(
      parseTaskInput({ title: "x", dueDate: "2026-11-30T25:00", groupId: "g1" }).success,
    ).toBe(false);
    expect(parseTaskInput({ title: "x", dueDate: "2026/11/30", groupId: "g1" }).success).toBe(false);
  });

  test("assigneeIds は複数受け付け、assigneeId は拒否する", () => {
    const parsed = parseTaskInput({ title: "x", groupId: "g1", assigneeIds: ["u1", "u2"] });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.assigneeIds).toEqual(["u1", "u2"]);
    expect(
      parseTaskInput({ title: "x", groupId: "g1", assigneeId: "u1" }).success,
    ).toBe(false);
  });
});

describe("parseTaskPatch", () => {
  test("部分更新と status 変更を受け付ける", () => {
    const result = parseTaskPatch({ status: "doing" });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ status: "doing" });
  });

  test("不正な status は拒否する", () => {
    expect(parseTaskPatch({ status: "archived" }).success).toBe(false);
  });

  test("未知のフィールドは拒否する (position の直接変更防止)", () => {
    expect(parseTaskPatch({ position: 1 }).success).toBe(false);
  });

  test("空オブジェクトは拒否する", () => {
    expect(parseTaskPatch({}).success).toBe(false);
  });

  test("dueDate の日時と複数担当を受け付け、assigneeId は拒否する", () => {
    const parsed = parseTaskPatch({ dueDate: "2026-11-30T18:00", assigneeIds: ["u1", "u2"] });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.dueDate).toBe("2026-11-30T18:00");
      expect(parsed.data.assigneeIds).toEqual(["u1", "u2"]);
    }
    expect(parseTaskPatch({ assigneeId: "u1" }).success).toBe(false);
  });
});

describe("域の入力検証", () => {
  test("決定事項は日付と真偽値を検証する", async () => {
    const { decisionInput } = await import("../src/worker/validation");
    expect(
      decisionInput.safeParse({ title: "方針", decidedAt: "2026-11-06", groupId: "g1" }).success,
    ).toBe(true);
    expect(
      decisionInput.safeParse({ title: "方針", decidedAt: "2026/11/06", groupId: "g1" }).success,
    ).toBe(false);
  });

  test("出欠は yes/no/maybe のみ", async () => {
    const { attendanceInput } = await import("../src/worker/validation");
    expect(attendanceInput.safeParse({ status: "maybe" }).success).toBe(true);
    expect(attendanceInput.safeParse({ status: "absent" }).success).toBe(false);
  });

  test("エクスポート種別は既知のものだけ", async () => {
    const { exportInput } = await import("../src/worker/validation");
    expect(exportInput.safeParse({ types: ["tasks", "minutes"] }).success).toBe(true);
    expect(exportInput.safeParse({ types: ["tasks"], groupId: "g1" }).success).toBe(true);
    expect(exportInput.safeParse({ types: ["secrets"] }).success).toBe(false);
    expect(exportInput.safeParse({ types: [] }).success).toBe(false);
  });

  test("共有リンクは http(s) のみ受け付け、ラベルを持てる", async () => {
    const { fileLinkInput } = await import("../src/worker/validation");
    expect(
      fileLinkInput.safeParse({ title: "x", url: "javascript:alert(1)", groupId: "g1" }).success,
    ).toBe(false);
    expect(
      fileLinkInput.safeParse({ title: "x", url: "https://example.com", groupId: "g1" }).success,
    ).toBe(true);
    expect(
      fileLinkInput.safeParse({ title: "x", url: "not a url", groupId: "g1" }).success,
    ).toBe(false);
    const parsed = fileLinkInput.safeParse({
      title: "x",
      url: "https://example.com",
      labels: ["資料"],
      groupId: "g1",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.labels).toEqual(["資料"]);
  });

  test("グループ作成と招待コード参加の入力", () => {
    expect(groupInput.safeParse({ name: "チーム" }).success).toBe(true);
    expect(groupInput.safeParse({ name: "" }).success).toBe(false);
    expect(groupInput.safeParse({ name: "x", extra: true }).success).toBe(false);
    // 全員公開は廃止したので受け付けない。
    expect(groupInput.safeParse({ name: "x", isPublic: true }).success).toBe(false);
    expect(inviteCodeInput.safeParse({ inviteCode: "ABCDE23456" }).success).toBe(true);
    expect(inviteCodeInput.safeParse({ inviteCode: "" }).success).toBe(false);
  });

  test("議事録はグループに紐付けられる", async () => {
    const { minuteInput } = await import("../src/worker/validation");
    expect(
      minuteInput.safeParse({
        title: "定例",
        heldAt: "2026-11-06",
        url: "https://notion.so/abc",
        bodyMarkdown: "本文",
        groupId: "g1",
      }).success,
    ).toBe(true);
  });

  test("文書本文は 200000 文字まで", async () => {
    const { fileDocumentInput, filePatch } = await import("../src/worker/validation");
    expect(
      fileDocumentInput.safeParse({
        filename: "a.md",
        bodyMarkdown: "a".repeat(200001),
        groupId: "g1",
      }).success,
    ).toBe(false);
    expect(fileDocumentInput.safeParse({ filename: "a.md", groupId: "g1" }).success).toBe(true);
    expect(filePatch.safeParse({ bodyMarkdown: "ok" }).success).toBe(true);
    expect(filePatch.safeParse({}).success).toBe(false);
  });

  test("暦に存在しない日付・時刻は拒否する", async () => {
    const { decisionInput, eventInput } = await import("../src/worker/validation");
    expect(
      decisionInput.safeParse({ title: "x", decidedAt: "2026-02-31", groupId: "g1" }).success,
    ).toBe(false);
    expect(
      decisionInput.safeParse({ title: "x", decidedAt: "2026-11-06", groupId: "g1" }).success,
    ).toBe(true);
    expect(eventInput.safeParse({ title: "x", startsAt: "2026-99-99", groupId: "g1" }).success).toBe(
      false,
    );
    expect(
      eventInput.safeParse({ title: "x", startsAt: "2026-11-06T25:00", groupId: "g1" }).success,
    ).toBe(false);
    expect(
      eventInput.safeParse({ title: "x", startsAt: "2026-11-06T23:59", groupId: "g1" }).success,
    ).toBe(true);
  });
});

describe("group is required", () => {
  test("タスク・決定事項・イベントは groupId 必須", async () => {
    const { decisionInput, eventInput } = await import("../src/worker/validation");
    expect(parseTaskInput({ title: "x" }).success).toBe(false);
    expect(parseTaskInput({ title: "x", groupId: null }).success).toBe(false);
    expect(parseTaskInput({ title: "x", groupId: "g1" }).success).toBe(true);
    expect(decisionInput.safeParse({ title: "x", decidedAt: "2026-11-08" }).success).toBe(false);
    expect(
      decisionInput.safeParse({ title: "x", decidedAt: "2026-11-08", groupId: "g1" }).success,
    ).toBe(true);
    expect(eventInput.safeParse({ title: "x", startsAt: "2026-11-08T10:00" }).success).toBe(false);
    expect(
      eventInput.safeParse({ title: "x", startsAt: "2026-11-08T10:00", groupId: "g1" }).success,
    ).toBe(true);
  });
});

describe("goWithMeSearchInput", () => {
  it("defaults limit and labels", () => {
    const result = goWithMeSearchInput.safeParse({ query: "予算", groupId: "g1" });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ labels: [], limit: 20 });
  });

  it("rejects an empty query and too many labels", () => {
    expect(goWithMeSearchInput.safeParse({ query: " ", groupId: "g1" }).success).toBe(false);
    expect(goWithMeSearchInput.safeParse({ query: "", labels: ["予算"], groupId: "g1" }).success).toBe(
      true,
    );
    expect(
      goWithMeSearchInput.safeParse({
        query: "x",
        labels: Array.from({ length: 11 }, (_, i) => `l${i}`),
        groupId: "g1",
      }).success,
    ).toBe(false);
  });
});

import { meSettingsInput } from "../src/worker/validation";

describe("meSettingsInput", () => {
  it("accepts aiEnabled and a trimmed 1-50 char name, at least one required", () => {
    expect(meSettingsInput.safeParse({ aiEnabled: false }).success).toBe(true);
    expect(meSettingsInput.safeParse({ aiFeaturesEnabled: false }).success).toBe(true);
    expect(meSettingsInput.safeParse({ aiFeaturesEnabled: true, aiEnabled: true }).success).toBe(true);
    expect(meSettingsInput.safeParse({ aiFeaturesEnabled: "no" }).success).toBe(false);
    expect(meSettingsInput.safeParse({ name: "  さかな  " }).success).toBe(true);
    const parsed = meSettingsInput.safeParse({ name: "  さかな  ", aiEnabled: true });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.name).toBe("さかな");
    expect(meSettingsInput.safeParse({ aiEnabled: "no" }).success).toBe(false);
    expect(meSettingsInput.safeParse({}).success).toBe(false);
    expect(meSettingsInput.safeParse({ name: "   " }).success).toBe(false);
    expect(meSettingsInput.safeParse({ name: "a".repeat(51) }).success).toBe(false);
  });
});

describe("meDeleteInput", () => {
  it("accepts only an email string", async () => {
    const { meDeleteInput } = await import("../src/worker/validation");
    expect(meDeleteInput.safeParse({ email: "a@example.com" }).success).toBe(true);
    expect(meDeleteInput.safeParse({}).success).toBe(false);
    expect(meDeleteInput.safeParse({ email: "" }).success).toBe(false);
    expect(meDeleteInput.safeParse({ email: "a@example.com", extra: true }).success).toBe(false);
  });
});

describe("deleted user email", () => {
  it("builds a unique unreachable address and detects it", async () => {
    const { deletedUserEmail, isDeletedUserEmail } = await import("../src/shared/domain");
    const email = deletedUserEmail("u1");
    expect(email).toBe("deleted-u1@deleted.invalid");
    expect(isDeletedUserEmail(email)).toBe(true);
    expect(isDeletedUserEmail("u1@example.com")).toBe(false);
  });
});

describe("permission inputs", () => {
  test("グループ段階は view/edit/manage のみ", async () => {
    const { memberLevelInput } = await import("../src/worker/validation");
    expect(memberLevelInput.safeParse({ level: "view" }).success).toBe(true);
    expect(memberLevelInput.safeParse({ level: "admin" }).success).toBe(false);
  });
});

describe("file and minute group is required", () => {
  test("文書・リンク・議事録・go-with-me は groupId 必須", async () => {
    const {
      fileDocumentInput,
      fileLinkInput,
      goWithMeLabelInput,
      goWithMeReindexInput,
      goWithMeSearchInput,
      minuteInput,
    } = await import("../src/worker/validation");
    expect(fileDocumentInput.safeParse({ filename: "a.md" }).success).toBe(false);
    expect(fileDocumentInput.safeParse({ filename: "a.md", groupId: "g1" }).success).toBe(true);
    expect(fileLinkInput.safeParse({ title: "x", url: "https://example.com" }).success).toBe(false);
    expect(
      fileLinkInput.safeParse({ title: "x", url: "https://example.com", groupId: "g1" }).success,
    ).toBe(true);
    expect(
      minuteInput.safeParse({ title: "x", heldAt: "2026-11-08", url: "https://notion.so/x", bodyMarkdown: "b" }).success,
    ).toBe(false);
    // 議事録はアプリ内で書けるので、外部リンクは任意 (壊れた URL だけ拒否する)。
    expect(
      minuteInput.safeParse({ title: "x", heldAt: "2026-11-08", groupId: "g1" }).success,
    ).toBe(true);
    expect(
      minuteInput.safeParse({ title: "x", heldAt: "2026-11-08", url: null, groupId: "g1" }).success,
    ).toBe(true);
    expect(
      minuteInput.safeParse({ title: "x", heldAt: "2026-11-08", url: "notion.so/x", groupId: "g1" }).success,
    ).toBe(false);
    expect(goWithMeSearchInput.safeParse({ query: "x" }).success).toBe(false);
    expect(goWithMeReindexInput.safeParse({}).success).toBe(false);
    expect(goWithMeLabelInput.safeParse({}).success).toBe(false);
  });
});

describe("コメントとチェックリストの入力", () => {
  test("コメントは対象・本文を必須にし、空白だけは拒否する", () => {
    expect(
      commentInput.safeParse({ targetType: "task", targetId: "t1", body: "  確認です  " }).success,
    ).toBe(true);
    expect(commentInput.safeParse({ targetType: "task", targetId: "t1", body: "   " }).success).toBe(
      false,
    );
    expect(
      commentInput.safeParse({ targetType: "unknown", targetId: "t1", body: "x" }).success,
    ).toBe(false);
    expect(commentPatch.safeParse({ body: "" }).success).toBe(false);
  });

  test("リアクションは許可した絵文字だけ", () => {
    expect(reactionInput.safeParse({ emoji: "👍" }).success).toBe(true);
    expect(reactionInput.safeParse({ emoji: "🔥" }).success).toBe(false);
  });

  test("チェックリストは text か done のどちらかを要求する", () => {
    expect(checklistInput.safeParse({ text: "資料を共有" }).success).toBe(true);
    expect(checklistInput.safeParse({ text: " " }).success).toBe(false);
    expect(checklistPatch.safeParse({ done: true }).success).toBe(true);
    expect(checklistPatch.safeParse({}).success).toBe(false);
  });
});
