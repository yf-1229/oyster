-- 決定事項のテンプレートを廃止する。タスクと議事録のテンプレートは残す。
DELETE FROM "templates" WHERE "kind" = 'decision';
