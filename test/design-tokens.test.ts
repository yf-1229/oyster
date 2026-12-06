import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

/**
 * 系列デザイントークンの逸脱検出。
 *
 * 正本: https://github.com/yf-1229/branchead/blob/main/series/tokens.css
 * 説明: https://github.com/yf-1229/branchead/blob/main/series/DESIGN.md
 *
 * 各リポジトリはトークンをコピーして持つ。許可色の一覧をここで固定し、一覧外の
 * hex が出たら落とす。新しい色を足すときは、先に branchead の正本 (ブランド色)
 * か DESIGN.md「データ色（情報を運ぶ色）」へ追加してからここを更新する。
 */

// series/tokens.css :root / :root[data-theme="dark"]
const CANONICAL = [
  "#f5f5f5", // --bh-canvas
  "#ffffff", // --bh-paper
  "#fafafa", // --bh-surface-alt
  "#0a0a0a", // --bh-ink
  "#171717", // --bh-ink-soft
  "#737373", // --bh-mid
  "#e5e5e5", // --bh-hairline
  "#e7000b", // --bh-ember
  "#1f1f1f", // dark --bh-surface-alt
  "#ededed", // dark --bh-ink-soft
  "#a3a3a3", // dark --bh-mid
] as const;

// series/DESIGN.md「データ色（情報を運ぶ色）」
const DATA = [
  "#B3453A", // Oyster 優先度 高
  "#B4771E", // Oyster 優先度 中
  "#8E8B7E", // Oyster 優先度 低
  "#EA4335", // Oyster Google ログインマーク
  "#4285F4",
  "#FBBC05",
  "#34A853",
] as const;

// 系列外だが DESIGN.md「Destructive Action」が許すアプリ固有の調整赤 (ダークのエラー)。
const APP_STATUS = ["#ff4d55"] as const;

const ALLOWED = new Set(
  [...CANONICAL, ...DATA, ...APP_STATUS].map((hex) => hex.toLowerCase()),
);

/** 系列色を宣言しているファイル。色を持つファイルを増やしたらここへ追加する。 */
const SERIES_FILES = [
  "../src/client/theme.ts",
  "../src/client/Board.tsx",
  "../src/client/HomePage.tsx",
  "../src/client/PreviewPage.tsx",
  "../src/client/auth/GoogleButton.tsx",
] as const;

const HEX = /#[0-9a-fA-F]{3,8}\b/g;

function normalize(hex: string): string {
  const value = hex.slice(1).toLowerCase();
  if (value.length === 3) {
    return `#${[...value].map((char) => char + char).join("")}`;
  }
  return `#${value.slice(0, 6)}`;
}

describe("系列デザイントークンの逸脱検出", () => {
  test.each(SERIES_FILES)("%s は許可色だけを使う", (path) => {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    const found = [...source.matchAll(HEX)].map(([hex]) => normalize(hex));
    const unapproved = [...new Set(found)].filter((hex) => !ALLOWED.has(hex));
    expect(unapproved).toEqual([]);
  });
});
