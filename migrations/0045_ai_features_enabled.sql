-- AI検索 (go-with-me の clef スコアリング) と議事録抽出 (LLM) は既定オフ。
-- ai_enabled (既定オン) はラベリング専用になり、ai_features_enabled (既定オフ) が
-- AI検索・議事録抽出の明示オプトインを制御する。
-- 既存ユーザーは ai_features_enabled が既定値 0 になるため、全員いったんオフ
-- (明示オプトイン必須)。ai_enabled の値はこのマイグレーションでは変更しない。

ALTER TABLE "user" ADD COLUMN "ai_features_enabled" INTEGER NOT NULL DEFAULT 0;
