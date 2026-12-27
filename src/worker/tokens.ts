/**
 * 外部 LLM (ChatGPT など) からの操作用 API トークン。
 * 平文は "oclabo_" + base64url 43 桁。DB には SHA-256 ハッシュ (hex) のみを保存する。
 */
export const API_TOKEN_PREFIX = "oclabo_";
const TOKEN_BODY = /^[A-Za-z0-9_-]{43}$/;

/** 32 バイトの乱数からトークン文字列を生成する (合計 50 文字)。 */
export function generateApiToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return API_TOKEN_PREFIX + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 形式だけを確認する (認証は hashApiToken での照合で行う)。 */
export function isApiTokenFormat(value: string): boolean {
  return value.startsWith(API_TOKEN_PREFIX) && TOKEN_BODY.test(value.slice(API_TOKEN_PREFIX.length));
}

/** 任意の文字列を SHA-256 (hex) でハッシュ化する。トークン照合用に DB へ保存する値。 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** トークンを SHA-256 (hex) でハッシュ化する。照合用に DB へ保存する値。 */
export async function hashApiToken(token: string): Promise<string> {
  return sha256Hex(token);
}

/**
 * iCal 購読フィード用トークン。32 バイトの乱数を base64url (43 桁) にしたもの。
 * URL セーフで、DB には SHA-256 ハッシュのみを保存する。
 */
const FEED_TOKEN_BODY = /^[A-Za-z0-9_-]{43}$/;

export function generateFeedToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** フィード URL のパスに載せる形 (末尾 .ics 込み) かを確認する。 */
export function isFeedTokenFormat(value: string): boolean {
  return FEED_TOKEN_BODY.test(value);
}
