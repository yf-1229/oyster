/**
 * 表示用のプロダクト名。UI・メール・ICS の表示だけに使う。
 * 公開ホストは `wrangler.jsonc` の routes と `BETTER_AUTH_URL` (`oyster.branchead.com`)。
 * worker 名、`oclabo_` トークン接頭辞、`EXT_KEY_OCLABO_*`、ICS の UID 接頭辞は
 * 既存データ互換のため変更しない。
 */
export const PRODUCT_NAME = "Oyster";
