import { describe, expect, it } from "vitest";
import { LOCALES, MESSAGES } from "../src/shared/i18n";

/**
 * #66 再発防止: /docs (docs.*) の利用者向け文言に内部情報が混入しないことを固定する。
 * 対象を docs.* に絞り、誤検知を避けるため検出パターンは以下に限定する。
 * - 既知の環境変数名 (RESEND_API_KEY, VAPID, BETTER_AUTH など) と大文字スネークケースの類似トークン
 * - 内部 API パス (/api/...)
 * - 内部ステータス語の単独使用 (pending / active) と、権限キーが括弧・引用符付きで
 *   露出している場合 (例: "(manage)", "'pending'")
 * - 内部用語の権限レベル表記 "view / edit / manage" (実UIラベルは view only / can edit / can manage)
 * - 内部用語の "manage permission" (通常表現の "can manage" / "permission to manage" は許可)
 * - アプリ内ルートのパス直書き (例: "/home")。"add/edit" のような一般的な複合語は対象外
 */
const KNOWN_ENV_KEYS = ["RESEND_API_KEY", "VAPID", "BETTER_AUTH", "BETTER_AUTH_SECRET"];
const ENV_LIKE_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;
const API_PATH = /\/api\//;
const BARE_STATUS_WORD = /\b(?:pending|active)\b/i;
const KEY_IN_QUOTES_OR_PARENS = /[('"（(]\s*(?:pending|active|manage|view|edit)\s*['")）)]/i;
const PERMISSION_LEVEL_TRIPLET = /\bview\s*\/\s*edit\s*\/\s*manage\b/i;
const MANAGE_PERMISSION_PHRASE = /\bmanage\s+permission\b/i;
const APP_ROUTE_PATH =
  /\/(?:home|groups|settings|board|calendar|notifications|integrations|preview|login|signup|docs|pricing)\b/;

const docsEntries = Object.entries(MESSAGES).filter(([key]) => key.startsWith("docs."));

describe("docs の内部情報除去 (#66)", () => {
  it("docs.* キーが存在する", () => {
    expect(docsEntries.length).toBeGreaterThan(0);
  });

  for (const locale of LOCALES) {
    it(`${locale}: docs.* に既知の環境変数名・API パス・内部ステータス/権限キーがない`, () => {
      for (const [key, messages] of docsEntries) {
        const value = messages[locale];
        for (const envKey of KNOWN_ENV_KEYS) {
          expect(value, `${locale}:${key} に環境変数名 ${envKey}`).not.toContain(envKey);
        }
        expect(value, `${locale}:${key} に環境変数風トークン`).not.toMatch(ENV_LIKE_TOKEN);
        expect(value, `${locale}:${key} に内部 API パス`).not.toMatch(API_PATH);
        expect(value, `${locale}:${key} に内部ステータス語`).not.toMatch(BARE_STATUS_WORD);
        expect(value, `${locale}:${key} に括弧・引用符付きの権限/ステータスキー`).not.toMatch(
          KEY_IN_QUOTES_OR_PARENS,
        );
        expect(value, `${locale}:${key} に内部用語の権限レベル表記 (view / edit / manage)`).not.toMatch(
          PERMISSION_LEVEL_TRIPLET,
        );
        expect(value, `${locale}:${key} に内部用語 (manage permission)`).not.toMatch(MANAGE_PERMISSION_PHRASE);
        expect(value, `${locale}:${key} にアプリ内ルートのパス直書き`).not.toMatch(APP_ROUTE_PATH);
      }
    });
  }
});
