-- iCal 購読フィード (GET /api/calendar-feed/<token>.ics) のトークン。
-- 0034 で作り 0042 (Google 連携廃止) で落としたテーブルを、ハッシュ保存前提で戻す。
-- 冪等: 既存テーブルがあっても何もしない。
--
-- token 列には平文ではなく SHA-256 ハッシュ (hex 64 桁) のみを保存する。
-- 0034 時代の平文トークンが残っていても、ハッシュ照合に一致しないため自動的に失効する。
-- user_id は PK かつ user への FK (ON DELETE CASCADE) なので、アカウント削除で行も消える。

CREATE TABLE IF NOT EXISTS "calendar_feed_tokens" (
  "user_id" TEXT PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "token" TEXT NOT NULL UNIQUE,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);
