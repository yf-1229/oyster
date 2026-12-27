/// <reference types="vite/client" />

/**
 * ビルド時にクライアントへ埋め込まれる環境変数 (VITE_ 接頭辞)。
 * 設定方法と AdSense 側の手順は docs/adsense.md を参照。
 */
interface ImportMetaEnv {
  /** Google AdSense の publisher ID (ca-pub-XXXXXXXXXXXXXXXX 形式)。未設定・不正なら PR 枠。 */
  readonly VITE_ADSENSE_PUBLISHER_ID?: string;
  /** 公開トップ 1 枠目の slot ID (数字)。 */
  readonly VITE_ADSENSE_SLOT_HOME_1?: string;
  /** 公開トップ 2 枠目の slot ID (数字)。 */
  readonly VITE_ADSENSE_SLOT_HOME_2?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
