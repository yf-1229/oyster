export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  FILES: R2Bucket;
  TEAM_ROOM: DurableObjectNamespace;
  GUEST_RATE_LIMIT: RateLimit;
  UPLOAD_RATE_LIMIT: RateLimit;
  AI: Ai;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  OWNER_EMAIL: string;
  GUEST_EMAIL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  LLM_API_URL?: string;
  LLM_API_KEY?: string;
  LLM_SYSTEMONE_URL?: string;
  /** 外部 LLM 操作 API (/api/ext, /api/me/api-tokens) の有効フラグ。"true"/"1" で有効、未設定は無効。 */
  LLM_EXT_ENABLED?: string;
  /** Tally 連携 (/api/tally, /api/surveys/from-tally) の有効フラグ。"true"/"1" で有効、未設定は無効。 */
  TALLY_ENABLED?: string;
  /** Web Push 用 VAPID 鍵 (両方設定で有効)。 */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** VAPID JWT の sub (mailto: から始まる連絡先)。未設定ならnoreply@<ホスト名>。 */
  VAPID_SUBJECT?: string;
};

export type Variables = {
  user: import("../shared/tasks").SessionUser;
  /** そのユーザーが見られる組織 (テナント境界)。owner は null で絞らない。 */
  orgIds: string[] | null;
};

export type App = {
  Bindings: Bindings;
  Variables: Variables;
};
