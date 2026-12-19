-- Google ログインと Google カレンダー連携 (OAuth 同期 / ICS フィード) を完全に廃止。
-- 認証はメール OTP (ワンタイムコード) のみ。残っている google の account 行と
-- 連携用テーブルを削除する。
DELETE FROM account WHERE provider_id = 'google';

DROP TABLE IF EXISTS calendar_connections;
DROP TABLE IF EXISTS calendar_feed_tokens;
