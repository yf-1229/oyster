# 認証分割・グループ中心への再編 計画

認証画面の分割、組織招待コードの廃止 (グループ招待コードへの一本化)、
「組織 = グループ」へのモデル転換、Admin のグループ内限定化、
グループ全員公開の廃止、お知らせのオーナー専用化、/home タブの縮小について、
現状・設計・工程をまとめる実装計画書。実装完了後に security-audit スキルによる
コードベース監査を実行する。

決定事項 (2026-11 時点、ユーザー確認済み):

1. ログインと新規登録は別ページに分割する
2. 組織招待コードは廃止し、ユーザーの参加は**グループの招待コード**で行う
3. **登録した人は誰でも「ただの 1 ユーザー」として /home に入れる**。
   個人組織の自動作成はしない。グループの作成も自由にできる
4. **組織 = グループ**。UI と概念から「組織」を消し、グループがそのまま
   ワークスペース (テナント) になる。Admin はグループ内だけで Admin
5. グループコードでの参加は pending となり、グループの管理者が承認する
6. メンバーはグループごとに表示・管理する (組織横断の一覧は持たない)
7. グループの「全員に公開」(is_public) は廃止する
8. お知らせは owner ロールのみが操作でき、全ユーザーに配信する (他は閲覧のみ)
9. /home のタブは ホーム / グループ / 設定 / 連携 のみにする

## 前提: 現状と問題点

| 項目 | 現状 | 問題点 |
|---|---|---|
| 認証 | `client/AuthPage.tsx` がログイン・サインアップ兼用。email OTP は初回メールでその場でアカウントを作る。Google ボタンと組織招待コード欄が同居 | ログインと登録の区別がつかない。招待コード欄が何のためか不明瞭 |
| 組織招待コード | `organizations.invite_code`。使われどころは (1) AuthPage の `?invite=` → サインアップ自動参加 (`worker/registration.ts`)、(2) OnboardingPage の `POST /orgs/join`、(3) OrgSwitcher の `/orgs/join`、(4) MemberSection での表示・再発行 | どこに通じるか分かりにくい (ユーザー指摘どおり)。グループ招待コード (0038) と二重化 |
| 組織 | UI に「組織」が露出 (OrgSwitcher、組織設定タブ、オンポーディング)。アプリ API は `organization_members.status=active` まで 403。新規ユーザーは組織を作るかコード参加を強制される | 使い手にとっての単位はグループなのに、その上に組織という階層がもう一段ある。コードなしでは始められない |
| Admin の権限 | `organization_roles.is_admin=1` の役職が**組織横断**で全グループ閲覧 (`seesAllGroups`)・管理 (`canManageGroup`)・承認を持つ | 「Admin はグループ内だけ」にしたいのに、組織に入った瞬間に全グループへ権限が及ぶ |
| 役職 | `organization_roles` の Admin / カスタム役職が operation 権限を持つ | 組織 = グループの世界では「組織の役職」が宙に浮く |
| メンバー管理 | `/home` のメンバータブ (`MemberSection`) に組織横断の一覧 + 承認・停止・役職割当 | 組織単位でまとめた一覧を持たせたくない |
| グループ公開 | `groups.is_public`。未所属でも閲覧可だが、`groupLevel` の未所属既定が `manage` で実質編集権限が出る | 「閲覧のみ公開」の意図と挙動が不一致。構造ごとなくす |
| お知らせ | `news.*` はカスタム役職にも付与できる権限 | 全員向け配信なのに権限が分散している |
| /home タブ | ホーム / グループ / メンバー (Admin) / マイ設定 / 連携 / 組織設定 (Admin) | タブが多く、組織単位の画面が目立つ |

## 1. モデル: 組織 = グループ

### 概念図 (転換後)

```
user (グローバルなアカウント。登録したら誰でもただの 1 ユーザー)
  └ group_members (status: pending | active, level: view | edit | manage)
       └ group  … これ自体がワークスペース (テナント)。招待コードを持つ
```

- **ユーザーに「所属組織」は無い**。`/home` は自分が参加しているグループ (= 承認済みの
  `group_members`) を並べる。参加前は空の状態から始め、グループを作るかコードで参加する。
- **`organizations` は内部のテナント境界としてだけ残す** (行単位の `org_id` フィルタ、
  テナント分離の実装都合)。UI・API には一切出さない。新規グループには
  **1 グループ 1 組織**で内部 org を自動作成し、`groups.org_id` に紐付ける。
- 既存の「1 組織に複数グループ」のデータはそのまま内部に残る (ユーザーからは見えないため影響なし)。
- `organization_members` (参加状態) と `organization_roles` (役職) は**新規には使わない**。
  アカウントの有効性ゲート (`requireUser` の 403) は `organization_members.status` を見るのをやめ、
  メール確認済みであることだけを要件にする。参加の承認は `group_members.status` に移る。

### 権限の 3 層

| 層 | 主体 | できること |
|---|---|---|
| **owner ロール** (`OWNER_EMAIL` のアカウント) | プラットフォーム全体 | 全グループ閲覧・管理、お知らせ、監査・ロールバック、ファネル。既存の owner 特例をそのまま拡張 |
| **グループ管理者** (`group_member_levels.level = 'manage'`) | そのグループの中だけ | グループ設定 (名前・説明・招待コード再発行)、メンバー追加・除外・段階設定、**参加の承認・却下**、グループ削除 |
| **一般メンバー** (edit / view) | 役割に応じた操作 | `edit` = タスク・コメント・ファイル等の標準操作。`view` = 閲覧のみ |

- **役職体系 (`organization_roles`) は廃止**する。実効権限は「段階 × 固定マップ」だけ:
  `manage` = 全操作、`edit` = 標準操作 (現「一般」の既定権限)、`view` = 閲覧のみ。
  段階はグループの管理者がメンバーごとに変えられる (既存の `group_member_levels` をそのまま使用)。
- `groupLevel` の未設定既定は `manage` → **`edit`** に変更 (schema の default と揃える)。
  グループ作成者にだけ manage を明示付与する。

### worker の置き換え一覧

| 現在 | 新 |
|---|---|
| `requireUser` が `organization_members.status=active` を要求 (403) | メール確認済き + `user.status=active` だけ。未所属でも /home の API が使える |
| `seesAllGroups` (owner or Admin が全グループ) | owner のみ。他は自分の所属グループのみ |
| `canManageGroup` (isAdmin or owner) | 「そのグループの manage or owner」 |
| `requireOrgAdmin` (グループ作成・編集・削除・メンバー管理) | 作成 = ログイン済みなら誰でも。編集・削除・メンバー管理・コード再発行 = グループの manage or owner |
| `can()` の `rolePermissions` (役職) | 段階の固定マップへ置換。`shared/permissions.ts` から役職依存を削除 |
| `member.approve` (組織単位の承認) | 新規 `POST /api/groups/:id/members/:userId/approve` (グループ単位) |
| `group.permission` (Admin 固定キー) | 廃止。段階設定はグループの manage が実施 |
| セッションの `active_org_id`・`POST /orgs/:id/activate`・OrgSwitcher | 廃止。API はすべて group_id ベースで解決 |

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
- `worker/auth.ts` の databaseHooks と `worker/registration.ts` は §3 のグループ参加に置換。
- better-auth の `disableSignUp` で「ログイン画面では新規アカウントを作らない」を厳密化できるが、
  メール列挙のトレードオフがある。**保留事項**とし、v1 は案内文案で分割する。

## 3. 新規登録とグループ参加

### 動線 (統一後)

```
[サインアップ /signup]
  ├ コードなし → アカウント active → そのまま /home (まだグループなし)
  │               「グループを作る」か「招待コードで参加」で始める
  └ グループコードあり → アカウント active + そのグループへ pending 所属
                          → /home は「承認待ち」の表示 (グループ管理者の承認で active)

[既存メンバー]  /home グループ一覧「招待コードで参加」(実装済み) → 即 active 所属
[グループ管理者] グループ設定 > メンバー: 「承認待ち」を承認 / 却下
```

- **コードなし登録**: 組織もグループも作らない。`user.status=active` にして /home へ。
  「ようこそ」状態 (グループ 0 件) で GroupSection の「グループを作成」「招待コードで参加」を案内する。
- **コードあり登録**: `joinInvitedGroup` (registration.ts の `joinInvitedOrg` 置換) で
  `group_members` を **pending** で作る。pending のグループは /home に「承認待ち」として見える
  (中身は読めない)。承認で active、却下で行削除。
- **`POST /api/groups/join` を拡張**:
  - 既存は「active な組織メンバーなら即所属」。これを「コードが正しければ
    ログイン済みなら誰でも即 pending 所属」に単純化する (組織境界の判定は不要になる)。
  - 既に pending なら 409。active 所属済みなら 200 (冪等) か 409 は実装時に揃える。
- **承認・却下**: 新規 `POST /api/groups/:id/members/:userId/approve|reject`。
  グループの manage or owner が呼べる。却下は `group_members` と `group_member_levels` を削除。
- **通知**: pending 参加が発生したらグループの manage メンバー + owner に `notify` + Web Push (既存仕組みを流用)。
- **OnboardingPage は廃止** (組織作成・コード参加とも別導線になったため)。

### 組織招待コードの削除

- 削除する: `POST /api/orgs/join`、`POST /api/orgs/:id/invite-code/rotate`、`GET /api/orgs/me`、
  `organizations.invite_code` 列 (migration で DROP COLUMN)、`findOrgByInviteCode`。
  OrgSwitcher / OnboardingPage / MemberSection の該当 UI も削除。
- 既存の `?invite=` リンクは無効になる。運用中なら周知が必要。

## 4. メンバーのグループ単位化

- `/home` の**メンバータブと `client/sections/MemberSection.tsx` を削除**する。
- **`GET /api/groups/:id` の members に `status` (pending/active) を含める**。
  pending はグループの設定 > メンバーに「承認待ち」セクションで表示 (承認 / 却下)。
- メンバー行ごとに段階 (view/edit/manage) セレクタを置く。段階設定はグループの manage メンバーができる。
- 手動のメンバー追加は廃止し、**招待コードの共有だけで参加させる**
  (組織横断の候補一覧 `/api/members` が不要になる)。管理者がコードを再発行して締め出す運用に寄せる。
- 組織単位の `member.suspend` は廃止。ユーザーを締め出す = グループから除外。
  アカウント自体の無効化は owner の既存フロー (セッション・アカウント削除) に任せる。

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
  (作成・編集・削除とも)。
- **配信先は「アクティブ組織のメンバー」から「全ユーザー」に変える**
  (組織がゲートでなくなったため。`notifications` は全ユーザーに挿入)。
- `news.create` / `news.edit` / `news.delete` を権限体系から外す:
  `PERMISSION_KEYS`・`PERMISSION_LABELS`・`PERMISSION_GROUPS`・`DEFAULT_ROLE_PERMISSIONS`、
  `GLOBAL_PERMISSION_KEYS` から削除。既存の `organization_roles.permissions` JSON に残っていても
  読み出し側が `PERMISSION_KEYS` で濾過するため無視される。
- UI (`NewsSection`): 編集ボタンは `user.role === "owner"` のときだけ表示。

## 7. /home のタブ再構成

```
ホーム (ダッシュボード + お知らせ)
グループ (一覧 + 招待コードで参加 + 作成 ※誰でも)
設定   (セグメント: 個人設定 / 管理 [owner: ファネル・監査系])
連携   (IntegrationsPage)
```

- `HomeHub.tsx` の TABS を `home` / `groups` / `settings` / `integrations` の 4 つに縮小。
- `members` タブ・`personal` と `settings` (組織設定) の分離をやめ、「設定」タブ内のセグメントに統合
  (`Segmented` を使用)。組織設定・役職管理の UI は §1 の廃止に合わせて削除する。
- `AdminPage` (サインアップファネル) はルート `admin` から設定タブ内の owner 専用セグメントに移す。
- メンバー表示が必要な場所はすべてグループ詳細 (GroupView 設定 > メンバー) に集約する。
- ヘッダーの `OrgSwitcher` は削除 (§1)。グループ切替は /home のグループ一覧が担う。

## 8. バックグラウンド処理の組織依存の解消

組織 = グループ化で、組織参加を前提にした仕組みは「ユーザーの所属グループ」基準に変える。

| 仕組み | 現状 | 新 |
|---|---|---|
| メールダイジェスト (`worker/digest.ts` + Cron) | `resolveMembership` で代表 1 組織 | ユーザーの active 所属グループ全部 |
| カレンダー同期 (ICS / `calendar-feed` トークン) | 組織単位のフィード | ユーザーの所属グループ全部 |
| 出欠・通知の対象解決 (`visibleMemberIds`) | owner/Admin は全員、他は共通グループ | owner は全員、他は共通グループ (変更なし。Admin が一般扱いになるだけ) |
| funnel イベント | 組織参加を「承認」段階に数える | グループ参加承認に読み替え |
| 外部操作 API / MCP (`mcp.ts` / `ext.ts`) | `resolveMembership` で組織境界 | group_id ベース (既存どおり) に寄せる |

## 9. 実装工程

各工程で `npm run typecheck && npm test && npm run build` を通して commit する
(標準の境界に従い、本番 D1 への migration と deploy は人の承認後)。

| # | 工程 | 主な対象 | 確認 |
|---|---|---|---|
| 1 | データモデル転換 | migration 0039: `group_members.status` 追加、`organizations.invite_code` DROP、(必要なら) `group_member_levels` の欠損行埋め、役職 → 段階への移行 SQL (Admin=manage / 一般=edit) | 既存ユーザーの実効権限が維持されること |
| 2 | 権限の段階化 | `permissions.ts` / `groups.ts`: `canManageGroup` → manage レベル、`seesAllGroups` → owner のみ、`requireUser` ゲート緩和、`shared/permissions.ts` から役職依存を削除、`requireOrgAdmin` 全撤去 | 未所属ユーザーが /home の API を使える、Admin でも未所属グループは 403 |
| 3 | 認証分割 | `AuthPage` 分解、`/login` `/signup`、registration.ts (`joinInvitedGroup`・コードなし即 active)、OnboardingPage 削除 | コードなしで即 /home・グループ作成可。コードありで pending |
| 4 | グループ参加・承認 | `/groups/join` の pending 化、approve / reject API、`GET /groups/:id` に status、GroupView の承認待ち UI、参加通知、グループ作成時の内部 org 自動作成 | 承認で active、却下で行が消える、manage 以外は承認不可 |
| 5 | 組織 UI・API の削除 | orgs ルートの公開部分 (`/orgs/join`・rotate・activate・me)、OrgSwitcher、MemberSection、`active_org_id` | 組織を示す文言・画面がアプリから消える |
| 6 | is_public 廃止 | migration (DROP COLUMN)、worker / client / docs 一掃 | 未所属は 403 になることを確認 |
| 7 | お知らせ owner 専用 | `news.ts`、permissions から news.* 削除、全ユーザー配信、NewsSection ボタン | owner 以外は news 操作で 403 |
| 8 | /home タブ縮小 | `HomeHub.tsx`、設定タブ統合、AdminPage 移設 | `?tab=members` 等の旧 URL は home 扱いに |
| 9 | バックグラウンド解消 | digest / ICS / funnel を所属グループ基準へ | ダイジェスト・フィードが全所属グループを拾う |
| 10 | ドキュメント整合 | `plan.md`・`README.md`・`AGENTS.md`・`src/shared/docs.ts` + i18n・`SECURITY.md` | docs の記載と実装が一致 |
| 11 | **security-audit の実行** | security-audit スキルでコードベース監査。主対象: 認証分割・参加と承認フロー・権限の段階化・招待コード列挙耐性・組織境界の撤去で漏れたスコープ (`orgScope` の取り残し)。Workers / D1 固有のリスクも含む | 指摘があれば修正して再実行 |

工程 1〜2 (権限モデル) が最大の変更点。`/groups` ルートで先に切り替えて型・テストを直し、
search / agenda / files など `seesAllGroups` を使う他ルートを追って直す (2a / 2b 分割も可)。

## 10. 互換性・リスク

- **役職 → 段階への移行**: 既存の Admin 役職メンバーは所属グループで manage、
  一般役職は edit になるよう `group_member_levels` に移行 SQL で行を足す。
  カスタム役職のきめ細かい権限 (操作ごとの許可) は失われる — 段階 3 種に集約されるため。
- **`groupLevel` 既定の変更** (`manage` → `edit`): 行がないメンバーの実効権限が下がる。
  移行 SQL で既存メンバーに行を足して現状維持する。
- **組織ゲートの撤去**: `requireUser` を緩めた結果、未所属ユーザーが自分の所有データ
  (通知・個人設定) に触れるようになる。グループ配下のデータは `canAccessGroup` が
  引き続き守る。security-audit で `orgScope` の取り残しを重点確認する。
- **招待コードの切替**: 組織コードの共有リンク・表示は一斉に無効化。グループコードの再共有が必要。
- **孤立 pending**: 旧コードで pending のまま残った `organization_members` 行はグループ所属が
  ないため承認待ちに出ない。移行 SQL で洗い出して owner に通知する。
- **is_public 廃止**: 公開していたグループは未所属メンバーから見えなくなる。周知 or 一括所属付与を検討。
- **digest / ICS**: 組織単位からユーザー単位 (全所属グループ) への切替で、
  複数グループに所属するユーザーのメール量が増える可能性。結合は既存の重複除去で吸収。
- **列の DROP**: SQLite 3.35+ の DROP COLUMN を使う (ローカル D1 は `.wrangler` 削除 + `db:migrate` で再作成)。

## 11. 保留事項 (実装開始前に決める)

1. better-auth の `disableSignUp` 有効化の要否 — ログイン画面からの新規作成を厳密に止めるか、
   文案で案内するだけで止めるか (メール列挙のトレードオフ)。
2. グループコード参加の pending をスキップするオプション (グループ設定で「コード参加は
   即 active」にできるか)。承認の手間と入りやすさのトレードオフ。
3. pending の所属がグループ一覧に「承認待ち」として見える範囲 — 本人だけか、
   グループの管理者にも一覧段階で見せるか。
4. 既存の「1 組織に複数グループ」のデータを 1 グループ 1 組織に分割するか、
   内部にそのまま残すか (v1 は残す想定。テナント分離は group_id で保たれる)。
5. グループ作成の濫用対策 — 作成数の上限や owner への通知 (新規グループができた) を入れるか。
