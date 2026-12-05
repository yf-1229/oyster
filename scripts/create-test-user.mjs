#!/usr/bin/env node
/**
 * ローカル D1 に「テストユーザー」を用意する (開発専用)。
 *
 * 作るもの:
 *   user            email_verified=1 / status=active / role=guest
 *   organizations   テスト用グループ (1 ユーザー 1 組織)
 *   organization_roles  Admin (is_admin) と 一般
 *   organization_members 上のユーザーを Admin / active で所属
 *   groups / group_members / group_member_levels  「全体」グループ (manage)
 *
 * `--local` だけを使うので本番 D1 には触らない。何度実行しても同じ状態になる。
 * ログインは通常どおりメール OTP (RESEND_API_KEY 未設定なら dev サーバーのログに
 * verification_otp_dev としてコードが出る)。
 *
 * 使い方:
 *   npm run db:test-user
 *   npm run db:test-user -- --email me@example.com --name 山田 --org 勉強会
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADMIN_ROLE_NAME,
  ADMIN_ROLE_PERMISSIONS,
  GENERAL_ROLE_NAME,
  GENERAL_ROLE_PERMISSIONS,
  PERMISSION_KEYS,
  isOrgPermission,
} from "../src/shared/permissions.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATABASE = "oclabo";
/** 招待コードの文字 (src/worker/routes/orgs.ts の CODE_ALPHABET と同じ。0/O/1/I を使わない)。 */
const INVITE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { email: undefined, name: undefined, org: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "使い方: npm run db:test-user -- [オプション]",
          "",
          "  --email <addr>   テストユーザーのメール (既定 test@example.com)",
          "  --name <name>    表示名 (既定 テストユーザー)",
          "  --org <name>     所属させる組織名 (既定 テストグループ)",
          "",
          "本番 D1 には触れません (wrangler d1 execute --local のみ)。",
        ].join("\n"),
      );
      process.exit(0);
    }
    if (arg === "--remote") fail("--remote は使いません (ローカル専用のスクリプトです)");
    const [key, inline] = arg.split("=", 2);
    const value = inline ?? argv[++i];
    if (key === "--email") options.email = value;
    else if (key === "--name") options.name = value;
    else if (key === "--org") options.org = value;
    else fail(`不明なオプション: ${arg} (--help を参照)`);
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const email = (options.email ?? process.env.TEST_USER_EMAIL ?? "test@example.com")
  .trim()
  .toLowerCase();
const name = (options.name ?? "テストユーザー").trim() || "テストユーザー";
const orgName = (options.org ?? "テストグループ").trim() || "テストグループ";
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(`メールアドレスの形が不正です: ${email}`);

/** 共有プレビュー用のアカウントは組織を持てない (isPreviewGuest)。作ると画面と食い違う。 */
function devVar(key) {
  try {
    const match = new RegExp(`^${key}=(.*)$`, "m").exec(readFileSync(join(root, ".dev.vars"), "utf8"));
    return match?.[1]?.trim() || "";
  } catch {
    return "";
  }
}
const guestEmail = (devVar("GUEST_EMAIL") || "guest@example.com").toLowerCase();
if (email === guestEmail) {
  fail(`${email} は共有プレビュー用アカウントです。別のメールを --email で指定してください`);
}

const wrangler = join(root, "node_modules", ".bin", "wrangler");
if (!existsSync(wrangler)) fail("wrangler が見つかりません。先に npm install を実行してください");

function sql(command) {
  try {
    const output = execFileSync(
      wrangler,
      ["d1", "execute", DATABASE, "--local", "--json", "--command", command],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const parsed = JSON.parse(output);
    return (Array.isArray(parsed) ? parsed[0]?.results : []) ?? [];
  } catch (error) {
    const detail = String(error.stderr ?? error.message ?? error).trim();
    if (/no such table/i.test(detail)) {
      fail("ローカル D1 にテーブルがありません。先に `npm run db:migrate` を実行してください");
    }
    fail(`D1 の実行に失敗しました:\n${detail}`);
  }
}

/** SQL 文字列リテラル。シングルクォートを二重にするだけ。 */
function q(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 既定の権限セット (src/worker/orgs.ts の serializeRolePermissions と同じ)。 */
function permissionsJson(keys) {
  return JSON.stringify(PERMISSION_KEYS.filter((key) => keys.includes(key) && !isOrgPermission(key)));
}

const now = Math.floor(Date.now() / 1000);
const hash = createHash("sha256").update(`oclabo-test-user:${email}`).digest("hex");
// 何度実行しても同じ行に当たるよう、ID はメールから決める。
const userId = `tu${hash.slice(0, 30)}`;
const orgId = `to_${hash.slice(0, 26)}`;
const adminRoleId = `tr_${hash.slice(0, 24)}a`;
const generalRoleId = `tr_${hash.slice(0, 24)}g`;
const groupId = `tg_${hash.slice(0, 26)}`;
let inviteCode = "";
for (let i = 0; i < 10; i += 1) {
  inviteCode += INVITE_ALPHABET[Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16) % INVITE_ALPHABET.length];
}

// ---------------------------------------------------------------------------
// 1. ユーザー
// ---------------------------------------------------------------------------
const [existingUser] = sql(`select id, role, status from user where email = ${q(email)}`);
const uid = existingUser?.id ?? userId;
const created = !existingUser;

sql(
  `insert into user (id, name, email, email_verified, image, role, status, ai_enabled, created_at, updated_at)
   values (${q(uid)}, ${q(name)}, ${q(email)}, 1, null, 'guest', 'active', 1, ${now}, ${now})
   on conflict(email) do update set
     name = excluded.name,
     email_verified = 1,
     status = 'active',
     updated_at = excluded.updated_at;`,
);

// ---------------------------------------------------------------------------
// 2. 組織 (所属が無いときだけ作る。1 ユーザー 1 組織)
// ---------------------------------------------------------------------------
const [membership] = sql(
  `select org_id, status from organization_members where user_id = ${q(uid)} order by created_at limit 1;`,
);

let createdOrg = false;
if (!membership) {
  const adminPermissions = permissionsJson(ADMIN_ROLE_PERMISSIONS);
  const generalPermissions = permissionsJson(GENERAL_ROLE_PERMISSIONS);
  sql(
    `insert into organizations (id, name, description, invite_code, created_by, created_at, updated_at)
     values (${q(orgId)}, ${q(orgName)}, ${q("テスト用の組織です。")}, ${q(inviteCode)}, ${q(uid)}, ${now}, ${now});
     insert into organization_roles (id, org_id, name, permissions, position, is_admin, created_at, updated_at)
     values
       (${q(adminRoleId)}, ${q(orgId)}, ${q(ADMIN_ROLE_NAME)}, ${q(adminPermissions)}, 0, 1, ${now}, ${now}),
       (${q(generalRoleId)}, ${q(orgId)}, ${q(GENERAL_ROLE_NAME)}, ${q(generalPermissions)}, 1, 0, ${now}, ${now});
     insert into organization_members (org_id, user_id, role_id, status, created_at, updated_at)
     values (${q(orgId)}, ${q(uid)}, ${q(adminRoleId)}, 'active', ${now}, ${now});
     insert into groups (id, org_id, name, description, position, is_public, created_at, updated_at)
     values (${q(groupId)}, ${q(orgId)}, ${q("全体")}, ${q("組織全体のグループです。")}, 0, 1, ${now}, ${now});
     insert into group_members (group_id, user_id) values (${q(groupId)}, ${q(uid)});
     insert into group_member_levels (group_id, user_id, level) values (${q(groupId)}, ${q(uid)}, 'manage');`,
  );
  createdOrg = true;
}

// ---------------------------------------------------------------------------
// 3. 確認と案内
// ---------------------------------------------------------------------------
const [check] = sql(
  `select
     (select count(*) from organization_members where user_id = ${q(uid)} and status = 'active') as memberships,
     (select count(*) from groups where org_id = ${q(orgId)}) as groups,
     (select count(*) from user where email = ${q(email)} and email_verified = 1) as verified;`,
);

const authUrl = devVar("BETTER_AUTH_URL") || "http://localhost:5173";

const [orgRow] = sql(
  `select o.name as org_name, o.invite_code as invite_code,
          r.name as role_name, m.status as status
   from organization_members m
   join organizations o on o.id = m.org_id
   left join organization_roles r on r.id = m.role_id
   where m.user_id = ${q(uid)} limit 1;`,
);

console.log(
  [
    "",
    created ? "✔ テストユーザーを作成しました" : "✔ テストユーザーは既にあります (設定をそろえました)",
    "",
    `  email : ${email}`,
    `  name  : ${name}`,
    `  user  : ${uid} (role=${existingUser?.role ?? "guest"}, status=active, email_verified=1)`,
    `  org   : ${orgRow?.org_name ?? orgName}${orgRow?.role_name ? ` / 役職 ${orgRow.role_name}` : ""}` +
      `${orgRow?.status ? ` (${orgRow.status})` : ""}${createdOrg ? " — 新規作成" : ""}`,
    orgRow?.invite_code ? `  招待コード: ${orgRow.invite_code}` : "",
    "",
    `  確認: 所属 ${check?.memberships ?? 0} 件 / グループ ${check?.groups ?? 0} 件 / 認証済み ${check?.verified ?? 0}`,
    "",
    "ログイン (パスワードはありません。メール OTP):",
    `  1. npm run dev   (${authUrl})`,
    `  2. ${authUrl}/login で ${email} を入力`,
    "  3. ターミナルに出る verification_otp_dev の code を入力",
    "     (RESEND_API_KEY が空のときだけログに出ます)",
    "",
  ]
    .filter((line) => line !== undefined)
    .join("\n"),
);
