import { describe, expect, test } from "vitest";
import {
  LEVELS,
  LEVEL_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_KEYS,
  levelAllows,
  resolvePermissions,
} from "../src/shared/permissions";

describe("levelAllows", () => {
  test("view は閲覧と出欠だけ", () => {
    expect(levelAllows("view", "event.attend")).toBe(true);
    expect(levelAllows("view", "task.create")).toBe(false);
  });

  test("edit は作成・編集、manage は削除も", () => {
    expect(levelAllows("edit", "task.create")).toBe(true);
    expect(levelAllows("edit", "task.delete")).toBe(false);
    expect(levelAllows("manage", "task.delete")).toBe(true);
  });
});

describe("resolvePermissions", () => {
  test("owner は全キー", () => {
    expect(resolvePermissions({ role: "owner" })).toEqual([...PERMISSION_KEYS]);
  });

  test("段階が無い (未所属) は権限なし", () => {
    expect(resolvePermissions({ role: "guest" })).toEqual([]);
    expect(resolvePermissions({ role: "guest", level: null })).toEqual([]);
  });

  test("段階ごとの固定マップになる", () => {
    for (const level of LEVELS) {
      expect(resolvePermissions({ role: "guest", level })).toEqual([...LEVEL_PERMISSIONS[level]]);
    }
  });

  test("view は作成できない", () => {
    const keys = resolvePermissions({ role: "guest", level: "view" });
    expect(keys).toContain("event.attend");
    expect(keys).not.toContain("task.create");
    expect(keys).not.toContain("comment.create");
  });

  test("コメントは edit で投稿、manage で削除できる", () => {
    const edit = resolvePermissions({ role: "guest", level: "edit" });
    expect(edit).toContain("comment.create");
    expect(edit).not.toContain("comment.delete");
    const manage = resolvePermissions({ role: "guest", level: "manage" });
    expect(manage).toContain("comment.create");
    expect(manage).toContain("comment.delete");
  });

  test("お知らせは権限キーに含まれない (owner 専用)", () => {
    for (const level of LEVELS) {
      const keys = resolvePermissions({ role: "guest", level });
      expect(keys).not.toContain("news.create" as never);
      expect(keys).not.toContain("news.edit" as never);
      expect(keys).not.toContain("news.delete" as never);
    }
    expect(PERMISSION_GROUPS.some((group) => group.label === "お知らせ")).toBe(false);
  });

  test("段階のキーはすべて既知の権限キー", () => {
    for (const level of LEVELS) {
      for (const key of LEVEL_PERMISSIONS[level]) expect(PERMISSION_KEYS).toContain(key);
    }
  });

  test("manage はエクスポートまで含み、edit は含まない", () => {
    expect(resolvePermissions({ role: "guest", level: "manage" })).toContain("export.run");
    expect(resolvePermissions({ role: "guest", level: "edit" })).not.toContain("export.run");
  });
});
