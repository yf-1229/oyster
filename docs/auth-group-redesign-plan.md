# 認証分割・グループ中心への再編 計画

認証画面の分割、組織招待コードの廃止 (グループ招待コードへの一本化)、Admin のグループ内限定化、
メンバー管理のグループ単位化、グループ全員公開の廃止、お知らせのオーナー専用化、
/home タブの縮小について、現状・設計・工程をまとめる実装計画書。
実装完了後に security-audit スキルによるコードベース監査を実行する。

決定事項 (2026-11 時点、ユーザー確認済み):

1. ログインと新規登録は別ページに分割する
2. 組織招待コードは廃止し、ユーザーの参加は**グループの招待コード**で行う
3. **Admin はグループ内だけで Admin**。組織横断の Admin 役職は廃止し、
   グループの管理者 (manage レベル) がそのグループの中だけ管理する
4. **コードなしで新規登録しても普通に /home に入れる** (自分の組織が自動ででき、グループ作成も可能)。
   コードありの参加は pending となり、グループの管理者が承認する
5. メンバーは組織横断でまとめず、グループごとに表示・管理する
6. グループの「全員に公開」(is_public) は廃止する
7. お知らせは owner ロールのみが操作できる (他は閲覧のみ)
8. /home のタブは ホーム / グループ / 設定 / 連携 のみにする

## 前提: 現状と問題点

| 項目 | 現状 | 問題点 |
|---|---|---|
| 認証 | `client/AuthPage.tsx` がログイン・サインアップ兼用。email OTP は初回メールでその場でアカウントを作る。Google ボタンと組織招待コード欄が同居 | ログインと登録の区別がつかない。招待コード欄が何のためか不明瞭 |
| 組織招待コード | `organizations.invite_code`。使われどころは (1) AuthPage の `?invite=` / 手入力 → サインアップ自動参加 (`worker/registration.ts`)、(2) OnboardingPage の `POST /orgs/join`、(3) OrgSwitcher の `/orgs/join`、(4) MemberSection での表示・再発行 | どこに通じるか分かりにくい (ユーザー指摘どおり)。グループ招待コード (0038) と二重化 |
| Admin の権限 | `organization_roles.is_admin = 1` の役職が**組織横断**で全グループ閲覧 (`seesAllGroups`)・管理 (`canManageGroup`)・承認 (`member.approve`)・役職管理を持つ | 「Admin はグループ内だけ」にしたいのに、組織に入った瞬間に全グループへ権限が及ぶ |
| 新規登録の入口 | コードなしは guest/pending → オンボーディングで「組織を作る」か「コードで参加」を強制。アプリ API は active まで 403 | コードを持っていない人 (自分のワークスペースを作りたい人) がすぐ始められない |
| メンバー管理 | `/home` のメンバータブ (`MemberSection`) に組織横断の一覧 + 承認・停止・役職割当。グループのメンバーは GroupView 設定タブ | 組織単位でまとめた一覧とグループ単位の管理が併存 |
| グループ公開 | `groups.is_public`。公開グループは未所属でも閲覧可。ただし `groupLevel` の未所属既定が `manage` で、実質編集権限が出る | 「閲覧のみ公開」の意図と挙動が不一致。構造ごとなくす |
| お知らせ | `news.create` / `news.edit` / `news.delete` はカスタム役職にも付与できる権限 | 全員向け配信なのに権限が分散している |
| /home タブ | ホーム / グループ / メンバー (Admin) / マイ設定 / 連携 / 組織設定 (Admin) | タブが多く、メンバーが組織単位で見えてしまう |

## 1. 権限モデル: Admin のグループ内限定化

### 新しい権限の 3 層

| 層 | 主体 | できること |
|---|---|---|
| **owner ロール** (`OWNER_EMAIL` のアカウント) | 従来どおり全組織 | 組織設定・役職管理・お知らせ・全グループ閲覧・監査・ファネル。唯一の「組織をまたぐ」主体 |
| **グループ管理者** (`group_member_levels.level = 'manage'` のメンバー) | そのグループの中だけ | グループ設定 (名前・説明・招待コード再発行)、メンバー追加・除外・段階設定、**参加の承認・却下** |
| **一般メンバー** (カスタム役職 × 段階) | 役職が許す操作 | `can()` の既定どおり、役職の operation 権限 × グループ内段階 (view/edit/manage) で task 等の操作 |

つまり「Admin という組織役職」を廃止し、既存の**グループ内段階 (manage)** をグループ管理者として使う。
operation 権限 (task.create など) を持たせる**カスタム役職はそのまま残す**。

### 置き換え一覧 (worker)

| 現在 | 新 | 影響ファイル |
|---|---|---|
| `organization_roles.is_admin = 1` の Admin 役職 | 廃止。データ移行で既存 Admin は「一般」役職へ (グループ管理は manage レベルで付与し直す) | schema / migration 0039 |
| `seesAllGroups(user)` (owner or Admin が全グループ閲覧) | owner のみ。Admin は自分の所属グループのみ | `worker/groups.ts`、`visibleGroups`、search / agenda 等 |
| `canManageGroup(db, user, groupId)` (isAdmin or owner) | 「そのグループの manage レベル or owner」 | `worker/permissions.ts`、`requireOrgAdmin` の全使用箇所 (groups / orgs / files / tasks など) |
| `requireOrgAdmin` (グループ作成・編集・削除・メンバー管理) | グループ作成 = **active な組織メンバーなら誰でも**。編集・削除・メンバー管理・コード再発行 = グループの manage or owner | `worker/routes/groups.ts` |
| `member.approve` (Admin 固定キー、組織単位) | グループ単位の承認に置換: 対象グループの manage メンバー or owner が `POST /api/orgs/:orgId/members/:userId/approve` 相当を呼ぶ | 新規 `POST /api/groups/:id/members/:userId/approve` |
| `group.permission` (Admin 固定キー) | 廃止。段階設定はグループの manage メンバーが実施 (権限キーではなく level 判定) | `shared/permissions.ts`、PermissionsSettings |
| `groupLevel` の未設定既定 `manage` | 既定を `edit` に変更 (schema の default と揃える)。グループ作成者にだけ manage を明示付与 | `worker/permissions.ts` |

owner の「全グループ閲覧」はテナント境界 (組織の所有者向け) として残す。
Admin 固定キー (`member.approve` / `member.suspend` / `role.manage` / `org.manage`) は owner 専用キーに格上げし、
カスタム役職には入れられないのは従来どおり。

## 2. 認証の分割 (`/login` と `/signup`)

### 画面

- **`/login` (LoginPage)** — 既存ユーザー向け。メール → OTP コード入力 → ログイン。Google ボタン。招待コード欄は置かない。
- **`/signup` (SignupPage)** — 新規登録。メール + **グループ招待コード (任意)** → OTP → アカウント作成。Google ボタン (コードは cookie 経由で同じ仕組み)。
- `client/AuthPage.tsx` はこの 2 画面に分解し、共通部品 (OTP 入力・Google ボタン・ブランドヘッダー) はコンポーネント化して共有する。
- ルーティングは `client/router.ts` と `App.tsx` で `/login` / `/signup` を分ける。公開ナビ (`PublicNav`) の CTA も「ログイン」「新規登録」に分ける。
- i18n の `auth.*` 辞書を両画面分に整理 (ログイン側に招待コード文言が残らないように)。

### サーバー側の仕組み

better-auth の email OTP は sign-in type でログイン・登録を兼ねるため、
分割はまず「招待コード cookie をセットするのが /signup だけ」という形で実装する
(`/login` からは cookie を触らない)。

- cookie 名は `oclabo_invite` から `oclabo_group_invite` に変え、**中身はグループの招待コード**を受け持つ。
- `worker/auth.ts` の databaseHooks と `worker/registration.ts` は、コードの解決先を組織からグループに変える (§3)。
- better-auth の `disableSignUp` (email-otp プラグイン) で「ログイン画面では新規アカウントを作らない」を厳密化できるが、
  メール列挙のトレードオフがある。**保留事項**とし、v1 は案内文案で分割する。

## 3. 新規登録と組織参加の一本化

### 動線 (統一後)

```
[サインアップ /signup]
  ├ コードなし → アカウント active + **自分の組織を自動作成** → そのまま /home
  │               (グループ作成も可能。組織名は「◯◯の組織」で作り、設定で変更できる)
  └ グループコードあり → アカウント作成 + そのグループの組織へ pending 参加 + グループ所属
                          → 承認待ち画面 (pending が解けるまでアプリは 403)

[既存メンバー]  /home グループ一覧「招待コードで参加」(実装済み) → 即参加 (active のため)
[グループ管理者] グループ設定 > メンバー: 「承認待ち」を承認 / 却下
```

- **コードなし登録で /home に入れる**: サインアップフックで `organizations` を自動作成し
  (招待コードと同じ `newInviteCode` を内部値として発行)、`organization_members` を active・一般役職で作る。
  `user.status` も active。**OnboardingPage は廃止** (組織作成・コード参加とも自動化・別導線になったため)。
- **コードあり登録**: `joinInvitedGroup` (registration.ts の `joinInvitedOrg` 置換) で
  pending 組織参加 + `group_members` 登録を作る。pending ユーザーは既存の承認待ち画面 (StatusPage 相当) を見る。
- **`POST /api/groups/join` を拡張** (`worker/routes/groups.ts`):
  - ミドルウェアを `requireUser` → `requireAccount` に緩め、境界はルート内で判定する
    (別組織のグループコードで参加要求 = その組織への pending 参加)。
  - コードからグループを引く (`groups.invite_code`)。
  - ユーザーがその組織に active なら → 従来どおり即 `group_members` 追加。
  - 未参加 / pending なら → `organization_members` を **pending** で作り、`group_members` も先に入れる。
  - 既に pending なら 409。
- **承認**: 新規 `POST /api/groups/:id/members/:userId/approve` (そのグループの manage or owner)。
  承認で組織 active + 一般役職。却下で `organization_members` と `group_members` を削除。
- **通知**: pending 参加が発生したらグループの manage メンバー + owner に `notify` + Web Push (既存仕組みを流用)。

### 組織招待コードの削除

- 削除する: `POST /api/orgs/join`、`POST /api/orgs/:id/invite-code/rotate`、`GET /api/orgs/me` の `inviteCode`、
  `organizations.invite_code` 列 (migration で DROP COLUMN)、`findOrgByInviteCode`・orgs 側の `uniqueInviteCode`。
  OrgSwitcher / OnboardingPage の「コードで組織に参加」導線も削除。
- 既存の `?invite=` リンクは無効になる。運用中なら周知が必要。

## 4. メンバーのグループ単位化

- `/home` の**メンバータブと `client/sections/MemberSection.tsx` を削除**する。
- **`GET /api/groups/:id` の members に `status` を含め、pending を「承認待ち」として返す**
  (現在は `organization_members.status = 'active'` だけを join しているのを緩める)。
- GroupView 設定 > メンバーに「承認待ち」セクション (承認 / 却下) と、メンバー行ごとの段階 (view/edit/manage)
  セレクタを置く。段階設定はグループの manage メンバーができる (`group.permission` キーの廃止)。
- 手動のメンバー追加 (組織の active メンバーから選ぶ) はグループの manage メンバー向けに残す
  (`/api/members` は候補取得にそのまま使う)。
- **役職 (organization_roles) の割当は owner のみ**。設定タブの組織設定 (§8) で役職の定義を管理し、
  割当は owner がグループのメンバーパネルから行う。
- 組織単位の `member.suspend` API は残すが、v1 では UI を作らない (グループからの除外で足りる)。**保留事項**。

## 5. グループ全員公開 (is_public) の廃止

- `groups.is_public` 列を migration で DROP。`schema.ts`・`validation.ts` (groupInput)・
  `shared/domain.ts` の Group 型・`worker/groups.ts` (`isPublicGroup`)・`worker/routes/groups.ts`
  (`visibleGroups` / 詳細の公開閲覧判定)・`worker/routes/search.ts`・
  `client/GroupSection.tsx` / `GroupView.tsx` / `HomeHub.tsx` の「全員に公開」表示・スイッチを削除。
- これにより「未所属なのに実質 manage 権限」の既知の不整合も解消する
  (閲覧したい人にはグループ招待コードで参加してもらう)。
- docs (`shared/docs.ts` + i18n) から「全員に公開」の記述を削除。

## 6. お知らせのオーナー専用化

- `worker/routes/news.ts` の `can(db, me, null, "news.*")` 判定を `me.role === "owner"` に置換
  (作成・編集・削除とも)。閲覧 (`GET /news`) は組織メンバー全員のまま。
- `news.create` / `news.edit` / `news.delete` を権限体系から外す:
  `PERMISSION_KEYS`・`PERMISSION_LABELS`・`PERMISSION_GROUPS`・`DEFAULT_ROLE_PERMISSIONS`、
  `GLOBAL_PERMISSION_KEYS` から削除。既存の `organization_roles.permissions` JSON に残っていても
  読み出し側が `PERMISSION_KEYS` で濾過するため無視される。
- UI (`NewsSection`): 編集ボタンは `user.role === "owner"` のときだけ表示。
- オーナーが全員に送るのは現在どおり「アクティブ組織のメンバー全員」 (notifications + Web Push)。

## 7. /home のタブ再構成

```
ホーム (ダッシュボード + お知らせ)
グループ (一覧 + 招待コードで参加 + 作成 ※誰でも)
設定   (セグメント: 個人設定 / 組織設定 [owner: 役職・管理] / ファネル [owner])
連携   (IntegrationsPage)
```

- `HomeHub.tsx` の TABS を `home` / `groups` / `settings` / `integrations` の 4 つに縮小。
- `members` タブは削除 (§4)。`personal` と `settings` (組織設定) は「設定」タブ内のセグメント切替に統合
  (`Segmented` を使用。owner 以外には個人設定のみ表示)。
- `AdminPage` (サインアップファネル) はルート `admin` から設定タブ内の owner 専用セグメントに移す。
- メンバー表示が必要な場所はすべてグループ詳細 (GroupView 設定 > メンバー) に集約する。
- 組織切替 (`OrgSwitcher`) はそのまま残す (複数組織の pending / active はここで見える)。

## 8. 実装工程

各工程で `npm run typecheck && npm test && npm run build` を通して commit する
(標準の境界に従い、本番 D1 への migration と deploy は人の承認後)。

| # | 工程 | 主な対象 | 確認 |
|---|---|---|---|
| 1 | 認証分割 + 登録フローの自動化 | `AuthPage` 分解、`/login` `/signup`、registration.ts (個人組織の自動作成 / `joinInvitedGroup`)、OnboardingPage 削除、StatusPage の承認待ち表示 | コードなし登録で即 /home・グループ作成可。コードありで pending |
| 2 | 権限モデルの転換 (Admin のグループ内限定化) | migration 0039 (Admin 役職 → 一般への移行、`groupLevel` 既定 edit 化)、`permissions.ts` / `groups.ts` の `canManageGroup`・`seesAllGroups` 置換、`requireOrgAdmin` 全撤去、`group.permission` 廃止、グループ作成の権限緩和 | Admin でも未所属グループは 403、manage メンバーだけグループ管理可、誰でもグループ作成可 |
| 3 | グループ単位の参加承認 | `/groups/join` 拡張 (pending 参加)、`GET /groups/:id` に status、承認 / 却下 API、GroupView の承認待ち UI、参加通知 | 承認後に active + 所属、却下で行が消える、manage メンバー以外は承認不可 |
| 4 | 組織招待コードの削除 | `/orgs/join`・rotate・`invite_code` 列 DROP、`orgs.ts` 掃除 | orgs.test.ts の参加系をグループコード版に更新 |
| 5 | is_public 廃止 | migration (DROP COLUMN)、worker / client / docs 一掃 | 未所属は 403 になることを確認 |
| 6 | お知らせ owner 専用 | `news.ts`、permissions から news.* 削除、NewsSection ボタン | manage メンバー・カスタム役職が news 操作で 403、owner は可 |
| 7 | /home タブ縮小 + MemberSection 削除 | `HomeHub.tsx`、MemberSection 削除、設定タブ統合、AdminPage 移設 | owner 以外に組織横断メンバー一覧が見えない、`?tab=members` は home 扱いに |
| 8 | ドキュメント整合 | `plan.md`・`README.md`・`AGENTS.md`・`src/shared/docs.ts` + i18n・`SECURITY.md` | docs の記載と実装が一致 |
| 9 | **security-audit の実行** | security-audit スキルでコードベース監査。主対象: 認証分割・参加フロー (pending / 承認)・権限モデル転換・招待コード列挙耐性。Workers / D1 固有のリスクも含む | 指摘があれば修正して再実行 |

工程 2 が最大の変更点のため、先に `/groups` ルートの権限だけを切り替えて型・テストを直し、
次に search / agenda / files など `seesAllGroups` を使う他ルートを追って直す (2a / 2b に分けてもよい)。

## 9. 互換性・リスク

- **Admin データ移行**: 既存の Admin 役職メンバーは「一般」役職になる。グループ管理は
  移行 SQL で「自分が manage レベルだったグループ」に限定されるため、
  必要なら移行前に Admin の所属グループへ manage を付与しておく。
- **level 既定の変更** (`manage` → `edit`): `group_member_levels` に行がないメンバーの実効権限が下がる。
  対象は既存データの実査が必要 (移行 SQL で既定メンバーに行を足してもよい)。
- **招待コードの切替**: 組織コードの共有リンク・表示は一斉に無効化。グループコードの再共有が必要。
- **孤立 pending**: 旧コードで pending のまま残った `organization_members` 行はグループ所属がないため
  承認待ちに出ない。移行 SQL で洗い出して Admin (owner) に通知する。
- **is_public 廃止**: 公開していたグループは未所属メンバーから見えなくなる。周知 or 一括所属付与を検討。
- **権限の縮小** (news.*・group.permission): 付与済みの権限が実質無効になる。
  API は壊さないが、UI から該当スイッチを消す。
- **列の DROP**: SQLite 3.35+ の DROP COLUMN を使う (ローカル D1 は `.wrangler` 削除 + `db:migrate` で再作成)。

## 10. 保留事項 (実装開始前に決める)

1. better-auth の `disableSignUp` 有効化の要否 — ログイン画面からの新規作成を厳密に止めるか、
   文案で案内するだけで止めるか (メール列挙のトレードオフ)。
2. 個人組織の自動命名 (「◯◯の組織」) と後からの変更 — 設定タブの組織設定は owner 専用になるため、
   自分の組織の名前は個人設定側で変えられるようにするか。
3. 組織単位の `member.suspend` の UI — v1 は API のみ。必要になったら設定タブに戻す。
4. pending 参加の上限 — グループコードは承認なしでは組織に入れないが、
   1 グループあたりの承認待ち件数やコード再発行のレート制限を入れるか。
5. グループ作成の濫用対策 — active メンバーなら誰でも作れるため、作成数の上限や
  オーナーへの通知 (新規グループができた) を入れるか。
