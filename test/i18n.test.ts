import { describe, expect, it } from "vitest";
import { docsSections } from "../src/shared/docs";
import { appShellLocale, detectLocale, LOCALES, resolveInitialLocale, translate } from "../src/shared/i18n";
import { renderDigest } from "../src/shared/digest";
import { meSettingsInput } from "../src/worker/validation";
import { ASSIGNEE_SELECTOR_LABELS, TASK_STATUS_LABELS } from "../src/shared/tasks";

describe("i18n", () => {
  it("日本語ブラウザだけ ja、それ以外は en", () => {
    expect(detectLocale("ja-JP,ja;q=0.9,en;q=0.8")).toBe("ja");
    expect(detectLocale("en-US,en;q=0.9")).toBe("en");
    expect(detectLocale("fr-FR")).toBe("en");
    expect(detectLocale(null)).toBe("en");
  });

  it("初期ロケールは保存設定 > ブラウザ言語で決まる", () => {
    // 日本語ブラウザの訪問者は保存設定が無ければ日本語で公開ページを見る。
    expect(resolveInitialLocale(null, "ja-JP,ja;q=0.9,en;q=0.8")).toBe("ja");
    expect(resolveInitialLocale(null, "ja")).toBe("ja");
    expect(resolveInitialLocale(null, "en-US,en;q=0.9")).toBe("en");
    expect(resolveInitialLocale(undefined, undefined)).toBe("en");
    // 英語を選んだユーザーの保存設定はブラウザ言語より優先され、維持される。
    expect(resolveInitialLocale("en", "ja-JP")).toBe("en");
    expect(resolveInitialLocale("ja", "en-US")).toBe("ja");
    // 不正な保存値はブラウザ言語へフォールバックする。
    expect(resolveInitialLocale("fr", "ja-JP")).toBe("ja");
    expect(resolveInitialLocale("", "en-US")).toBe("en");
  });

  it("ログイン後のシェル (タイトル・ヘッダー) は日本語固定、ログイン前はロケールに従う", () => {
    expect(appShellLocale("ja", true)).toBe("ja");
    expect(appShellLocale("en", true)).toBe("ja");
    expect(appShellLocale("ja", false)).toBe("ja");
    expect(appShellLocale("en", false)).toBe("en");
  });

  it("補間する", () => {
    expect(translate("ja", "auth.codeSentTo", { email: "a@example.com" })).toBe(
      "a@example.com 宛に送信しました",
    );
    expect(translate("en", "auth.codeSentTo", { email: "a@example.com" })).toBe(
      "Sent to a@example.com",
    );
  });

  it("docs の全キーが両言語で解決する", () => {
    for (const locale of LOCALES) {
      for (const section of docsSections(locale)) {
        expect(section.title, `${locale}:${section.id}`).not.toMatch(/^docs\./);
        expect(section.summary, `${locale}:${section.id}`).not.toMatch(/^docs\./);
        for (const point of section.points) expect(point).not.toMatch(/^docs\./);
        if (section.link) expect(section.link.label).not.toMatch(/^docs\./);
      }
    }
  });

  it("マイ設定は ja/en だけを受け付ける", () => {
    expect(meSettingsInput.safeParse({ locale: "en" }).success).toBe(true);
    expect(meSettingsInput.safeParse({ locale: "ja" }).success).toBe(true);
    expect(meSettingsInput.safeParse({ locale: "fr" }).success).toBe(false);
  });

  it("状態ラベルとボードガイドに絵文字・旧権限語・期限切れの赤を戻さない", () => {
    expect(TASK_STATUS_LABELS).toEqual({ todo: "予定", doing: "進行中", done: "完了" });
    expect(ASSIGNEE_SELECTOR_LABELS).toEqual({
      all: "全員",
      owner: "運営",
      admin: "管理メンバー",
      member: "メンバー",
    });
    for (const locale of LOCALES) {
      for (const key of ["task.status.todo", "task.status.doing", "task.status.done"] as const) {
        expect(translate(locale, key)).not.toMatch(/[📋🚧✅]/u);
      }
    }
    expect(translate("ja", "docs.board.p3")).toContain("管理メンバー");
    expect(translate("ja", "docs.board.p3")).not.toContain("ファシリテーター");
    expect(translate("ja", "docs.board.p4")).not.toContain("赤");
  });

  it("ダイジェストはロケール別の見出しと Intl 日付になる", () => {
    const content = {
      tasks: [{ id: "t1", title: "Ship", dueDate: "2026-02-03T10:00", groupName: "Dev" }],
      events: [],
      decisions: [],
    };
    const ja = renderDigest(content, new Date(Date.UTC(2026, 1, 2)), "ja");
    expect(ja.subject).toContain("[Oyster] 今週のサマリー (2/2)");
    expect(ja.text).toContain("期限が近いタスク");
    expect(ja.text).toContain("2/3 10:00");

    const en = renderDigest(content, new Date(Date.UTC(2026, 1, 2)), "en");
    expect(en.subject).toContain("[Oyster] Weekly summary (Feb 2)");
    expect(en.text).toContain("Tasks due soon");
    expect(en.text).toContain("Feb 3");
  });
});
