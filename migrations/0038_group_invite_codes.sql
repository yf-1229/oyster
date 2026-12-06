-- グループごとの招待コード。コードを知っている組織メンバーが自分で参加できる
-- (組織の招待コードと同じ仕組み。既定は非公開、Admin はコードを再発行できる)。

ALTER TABLE "groups" ADD COLUMN "invite_code" TEXT;

-- 既存グループにはランダムなコードを割り当てる (10 桁)。
-- SQLite の ALTER TABLE は非 NULL 制約を付ける既定値と一緒にしか追加できないため、
-- 列は NULL 可だがアプリ層では必ず設定する。
UPDATE "groups" SET "invite_code" = upper(hex(randomblob(5))) WHERE "invite_code" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "groups_invite_code_unique" ON "groups" ("invite_code");
