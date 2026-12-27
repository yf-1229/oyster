/**
 * Google AdSense 手動広告枠の設定解決 (クライアントとテストで共有する純粋関数)。
 *
 * 公開トップページ (未ログインのランディング) にだけ手動で 2 枠置く。
 * 自動広告 (enable_page_level_ads)・アンカー広告・全画面広告は使わない。
 * publisher ID / slot ID が未設定・不正ならその枠は自社プロモーション (PR) 枠にフォールバックし、
 * 壊れた ins タグや AdSense スクリプトは一切出さない。
 *
 * 設定はビルド時にクライアントへ埋め込まれる環境変数 (VITE_ 接頭辞) で行う。
 * 手順は docs/adsense.md を参照。
 */

/** 公開トップに置く広告枠の ID。最大 2 枠 (手動配置のみ)。 */
export const AD_SLOT_IDS = ["home-1", "home-2"] as const;
export type AdSlotId = (typeof AD_SLOT_IDS)[number];

/** AdSense の adsbygoogle.js を配信するホスト。 */
export const ADSENSE_SCRIPT_ORIGIN = "https://pagead2.googlesyndication.com";

/** publisher ID は `ca-pub-` + 16 桁の数字 (AdSense の標準形式)。 */
const PUBLISHER_ID_PATTERN = /^ca-pub-\d{16}$/;

/** slot ID は数字のみ (実務上 10 桁。長すぎる値は誤設定とみなす)。 */
const SLOT_ID_PATTERN = /^\d{1,20}$/;

/** publisher ID の形式チェック。未設定・不正なら null。 */
export function parsePublisherId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return PUBLISHER_ID_PATTERN.test(trimmed) ? trimmed : null;
}

/** slot ID の形式チェック。未設定・不正なら null。 */
export function parseSlotId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SLOT_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export type ResolvedAdSlot =
  | { slot: AdSlotId; kind: "adsense"; publisherId: string; slotId: string }
  | { slot: AdSlotId; kind: "fallback" };

/** クライアントが import.meta.env から集めた生の値。 */
export type AdSenseEnv = {
  publisherId?: unknown;
  slotHome1?: unknown;
  slotHome2?: unknown;
};

/**
 * 枠ごとの解決結果。publisher ID が無効なら全枠フォールバック。
 * publisher ID が有効でも slot ID が無効な枠は、その枠だけフォールバック。
 */
export function resolveAdSlots(env: AdSenseEnv): Record<AdSlotId, ResolvedAdSlot> {
  const publisherId = parsePublisherId(env.publisherId);
  const rawSlots: Record<AdSlotId, unknown> = { "home-1": env.slotHome1, "home-2": env.slotHome2 };
  const resolved = {} as Record<AdSlotId, ResolvedAdSlot>;
  for (const slot of AD_SLOT_IDS) {
    const slotId = publisherId ? parseSlotId(rawSlots[slot]) : null;
    resolved[slot] = slotId
      ? { slot, kind: "adsense", publisherId: publisherId as string, slotId }
      : { slot, kind: "fallback" };
  }
  return resolved;
}

/** adsbygoogle.js の URL。client に publisher ID を載せる標準形。 */
export function adSenseScriptUrl(publisherId: string): string {
  return `${ADSENSE_SCRIPT_ORIGIN}/pagead/js/adsbygoogle.js?client=${encodeURIComponent(publisherId)}`;
}

/**
 * フォールバック (PR 枠) で紹介する自社サービス。実在する URL のみ。
 * 広告と誤認させないよう、枠のラベルは「PR」にする。
 */
export const PR_LINKS = [
  { name: "Cycload", href: "https://cycload.branchead.com" },
  { name: "jouhou", href: "https://jouhou.branchead.com" },
  { name: "branchead studio", href: "https://branchead.com" },
] as const;
