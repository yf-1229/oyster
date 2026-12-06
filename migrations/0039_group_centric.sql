-- グループ中心への再編 (docs/auth-group-redesign-plan.md)。
--
-- 1. グループ参加に状態を持たせる。招待コードでの参加は承認待ち (pending)、
--    グループの管理者が承認すると active になる。
-- 2. 組織の役職 (organization_roles) を段階 (group_member_levels) へ移す。
--    Admin 役職だったメンバーは所属グループで manage、他は既定の edit。
-- 3. 組織招待コード (organizations.invite_code) と全員公開 (groups.is_public) を廃止する。
-- 4. 組織のアクティブ切替 (session.active_org_id) を廃止する。
--
-- organizations はテナント境界として内部にだけ残す。invite_code は UNIQUE 制約を
-- 持つため ALTER TABLE DROP COLUMN では消せない。子テーブルごと作り直す
-- (FK 有効のまま親を DROP すると子が ON DELETE CASCADE で消えるため、
--  先に子を作り直し、子 → 親の順で DROP する)。

ALTER TABLE "group_members" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active';
CREATE INDEX IF NOT EXISTS "group_members_user_status_idx"
  ON "group_members" ("user_id", "status");

-- 役職 → 段階。Admin 役職のメンバーだけ manage を明示し、他は既定 (edit) に任せる。
INSERT INTO "group_member_levels" ("group_id", "user_id", "level")
SELECT gm."group_id", gm."user_id", 'manage'
FROM "group_members" gm
INNER JOIN "groups" g ON g."id" = gm."group_id"
INNER JOIN "organization_members" om
  ON om."user_id" = gm."user_id" AND om."org_id" = g."org_id"
INNER JOIN "organization_roles" r ON r."id" = om."role_id" AND r."is_admin" = 1
WHERE NOT EXISTS (
  SELECT 1 FROM "group_member_levels" l
  WHERE l."group_id" = gm."group_id" AND l."user_id" = gm."user_id"
);

-- 組織側で停止されていたメンバーは、その組織のグループからも外す
-- (締め出し = グループから除外)。停止は組織ごとの状態なので、無関係な組織にある
-- グループの所属は残す (グループの org_id と organization_members.org_id を相関させる)。
DELETE FROM "group_member_levels"
WHERE EXISTS (
  SELECT 1
  FROM "group_members" gm
  INNER JOIN "groups" g ON g."id" = gm."group_id"
  INNER JOIN "organization_members" om
    ON om."user_id" = gm."user_id" AND om."org_id" = g."org_id"
   AND om."status" = 'suspended'
  WHERE gm."group_id" = "group_member_levels"."group_id"
    AND gm."user_id" = "group_member_levels"."user_id"
);
DELETE FROM "group_members"
WHERE EXISTS (
  SELECT 1
  FROM "groups" g
  INNER JOIN "organization_members" om
    ON om."user_id" = "group_members"."user_id" AND om."org_id" = g."org_id"
   AND om."status" = 'suspended'
  WHERE g."id" = "group_members"."group_id"
);
-- 外したメンバーの担当も外す (脱退時と同じ後始末)。
DELETE FROM "task_assignees"
WHERE EXISTS (
  SELECT 1
  FROM "tasks" t
  INNER JOIN "groups" g ON g."id" = t."group_id"
  INNER JOIN "organization_members" om
    ON om."user_id" = "task_assignees"."user_id" AND om."org_id" = g."org_id"
   AND om."status" = 'suspended'
  WHERE t."id" = "task_assignees"."task_id"
);

-- organizations の作り直し (invite_code を落とす)。
-- FK 有効のまま親を DROP すると子が CASCADE で消えるため、先に退避してから
-- 子 → 親の順で DROP し、新しい定義で作り直して戻す。
CREATE TABLE "organizations_backup" AS
  SELECT "id", "name", "description", "created_by", "created_at", "updated_at" FROM "organizations";
CREATE TABLE "organization_roles_backup" AS SELECT * FROM "organization_roles";
CREATE TABLE "organization_members_backup" AS SELECT * FROM "organization_members";

DROP TABLE "organization_members";
DROP TABLE "organization_roles";
DROP TABLE "organizations";

CREATE TABLE "organizations" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "created_by" TEXT NOT NULL REFERENCES "user"("id"),
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);
INSERT INTO "organizations" ("id", "name", "description", "created_by", "created_at", "updated_at")
  SELECT "id", "name", "description", "created_by", "created_at", "updated_at" FROM "organizations_backup";

CREATE TABLE "organization_roles" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "org_id" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "permissions" TEXT NOT NULL DEFAULT '[]',
  "position" INTEGER NOT NULL DEFAULT 0,
  "is_admin" INTEGER NOT NULL DEFAULT 0,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);
INSERT INTO "organization_roles"
  SELECT "id", "org_id", "name", "permissions", "position", "is_admin", "created_at", "updated_at"
  FROM "organization_roles_backup";

CREATE TABLE "organization_members" (
  "org_id" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "role_id" TEXT REFERENCES "organization_roles"("id") ON DELETE SET NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL,
  PRIMARY KEY ("org_id", "user_id")
);
INSERT INTO "organization_members"
  SELECT "org_id", "user_id", "role_id", "status", "created_at", "updated_at"
  FROM "organization_members_backup";

DROP TABLE "organization_members_backup";
DROP TABLE "organization_roles_backup";
DROP TABLE "organizations_backup";

CREATE INDEX IF NOT EXISTS "organization_roles_org_idx"
  ON "organization_roles" ("org_id", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "organization_roles_admin_unique"
  ON "organization_roles" ("org_id") WHERE "is_admin" = 1;
CREATE INDEX IF NOT EXISTS "organization_members_user_idx"
  ON "organization_members" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "organization_members_org_idx"
  ON "organization_members" ("org_id", "status");

-- 全員公開の廃止。未所属の人はグループ招待コードで参加する。
ALTER TABLE "groups" DROP COLUMN "is_public";

-- 組織のアクティブ切替の廃止。API はすべてグループ単位で解決する。
ALTER TABLE "session" DROP COLUMN "active_org_id";
