# oclabo - チーム用データ包括管理システム

## 概要
チームの決定事項・タスク・出欠・共有ファイル・議事録を一か所で管理する社内 Web アプリ。すべての変更は履歴に残り、グループの管理メンバーが任意の操作をロールバックできる。リアルタイム同期。

## 前提 (仮定)
- 1チーム 10人、オーナー1人。UI は日本語のみ。
- PC とスマホの両方で利用。オフライン対応はしない。
- 同時接続は最大15程度。
- パッケージ管理は npm (pnpm は未導入)。

## 技術構成 (仮決定)
| 領域 | 採用 | 理由 |
|---|---|---|
| 実行基盤 | Cloudflare Workers + Static Assets | 指定済み。`oyster.branchead.com` |
| フロント | React + Vite + TypeScript | SPA で十分。SSR 不要 |
| UI | MUI を M3 トークンでテーマ調整 | Material 3 指定。自作より速い |
| API | Hono | Workers ネイティブ |
| DB | Cloudflare D1 + Drizzle ORM | Workers から低遅延。migration は wrangler で適用 |
| リアルタイム | Durable Object 1個 (TeamRoom) + WebSocket | 書き込みを直列化し、変更を broadcast |
| ファイル | R2 + 署名付き URL | 本体は D1 に入れない |
| 認証 | better-auth (D1) + Resend メール認証 | メール確認とオーナー承認を自前で作らない |
| メール送信 | Resend | Workers から HTTP で送れる |
| LLM | Cloudflare Workers AI (Clef-flash) + Experiential Labs フォールバック | 本文検索とラベリング。secret はサーバ側のみ |
| テスト | Vitest + Playwright (主要導線のみ) | 過剰に厚くしない |
| パッケージ管理 | npm | 単一アプリ。pnpm は環境に無い |

不採用: Next.js on Workers (SSR 不要)、外部 BaaS (Cloudflare 完結を優先)。

## 認証と権限
- ログイン (`/login`) と新規登録 (`/signup`) を分ける。どちらもメール OTP (ワンタイムコード) か Google。
  招待コードを cookie に載せるのは `/signup` だけ。
- 登録した人は誰でも「ただの 1 ユーザー」として `/home` に入れる (`guest` / `active`)。個人組織は作らない。
- `OWNER_EMAIL` のメールは作成時に `owner`。owner は運営者として、アカウント管理 (承認・停止)、
  お知らせ、ファネル集計だけを持つ。グループの閲覧・管理は一般メンバーと同じく所属と段階次第。
- グループ (= ワークスペース / テナント) が単位。`organizations` は内部のテナント境界としてだけ残し、
  グループ作成時に 1 グループ 1 組織を自動作成する。UI / API に組織は出さない。
- 参加はグループの招待コード (`groups.invite_code`) だけ。参加は `group_members.status=pending` で入り、
  グループの manage が承認すると `active`、却下すると行を消す。参加リクエストの通知は manage にだけ飛ぶ。
- 実効権限は段階だけで決める。定義の正は `src/shared/permissions.ts`。
  `manage` = 全操作 + メンバー管理、`edit` = 標準操作、`view` = 閲覧のみ。
  owner を含め全員、所属グループの段階に従う。未所属はなし。
- グループの「全員に公開」は廃止。未所属のグループは一覧にも出ない。
- お知らせは owner だけが投稿・編集・削除でき、全ユーザーに配信する。
- `user.status=suspended` は即座に API 403。再有効化は owner のみ。
- セッションは httpOnly cookie。全 API で認証・`emailVerified`・`status=active` をチェックする。

## データモデル (D1)
- `users` (id, email, name, role, status, email_verified, ai_enabled, created_at)
- `tasks` (id, title, description, status[todo|doing|done], priority[high|medium|low], due_date[YYYY-MM-DDTHH:mm (JST)], position, created_by, created_at, updated_at, deleted_at)
- `task_assignees` (task_id, user_id) — タスクの担当者 (複数)。`tasks.assignee_id` は旧列で 0012 で移行済み
- `decisions` (id, title, body, decided_at, pinned, created_by)
- `events` (id, title, starts_at, ends_at, location, description)
- `attendance` (event_id, user_id, status[yes|no|maybe], comment)
- `messages` (id, conversation_id, sender_name, body, sent_at, source_file_key, imported_by)
- `minutes` (id, title, held_at, event_id, body_markdown, source_file_key, created_by)
- `attachments` (id, r2_key, filename, content_type, size, labels, indexed_at, uploaded_by)
- `file_chunks` (id, file_id, group_id, chunk_index, text, char_count, kind, created_at)
- `search_cache` (key, group_id, payload, created_at)
- `tally_connections` (user_id, api_key, form_id) — アカウントごとの Tally 連携
- `tally_snapshots` (id, user_id, form_id, fetched_at, payload)
- `notifications` (id, user_id, type[task_assigned|task_due|task_due_changed|task_overdue|news_posted|comment_mention|comment_posted], payload, read_at)
- `comments` (id, target_type[task|decision|minute|attachment], target_id, group_id, body, mentions, created_by, created_at, updated_at, deleted_at)
- `comment_reactions` (comment_id, user_id, emoji) — 絵文字リアクション
- `task_checklist_items` (id, task_id, text, done, position, created_at) — タスクのチェックリスト
- `group_members` (group_id, user_id, status[pending|active]) — グループ所属と参加状態
- `group_member_levels` (group_id, user_id, level[view|edit|manage]) — グループ内の段階 (未設定は edit)
- `groups.invite_code` — グループの招待コード (参加は承認制)
- `audit_logs` (id, actor_id, action, entity_type, entity_id, before, after, created_at)
- `sessions` / `accounts` (better-auth)

論理削除は `deleted_at`。参照は常に `deleted_at IS NULL`。
`tasks` / `decisions` / `events` / `attachments` / `messages` / `minutes` / `file_chunks` の
`group_id` はアプリ層で必須 (グループなしのコンテンツは持たない)。DB 列は nullable のままで、
migration は既存行を `g1` に埋める (`file_chunks` は親 attachment のグループに合わせる)。

## リアルタイム同期
- `GET /api/ws` → TeamRoom DO に接続。
- mutation は DO 経由で直列化してから D1 に書き込み、`{entity, id, action}` を broadcast。
- クライアントは該当データのみ再取得 (楽観更新はしない)。
- 再接続時は全量再取得。件数が小さいため差分同期は作らない。
- D1 が正。DO は状態を持たず、順序保証と配信だけを担う。

## ロールバック (「Git 機能」)
- 全 mutation が `audit_logs` に before/after を記録する。
- ロールバック = 逆操作を**新しい mutation** として適用する。履歴は消さない。
- create の取り消し = 論理削除、delete の取り消し = 復元、update = before を再適用。
- 対象: task / decision / event / attendance / attachment メタデータ。ファイル本体と認証は対象外。
- 監査ログとロールバックはグループごと: 対象グループの manage だけが閲覧・実行できる。
  owner (運営) はアカウント管理操作 (user / apiToken) のログだけを見られる。
- UI はグループ設定の「履歴」タブ (`/api/history?groupId=`)。

## 画面
- `/login`、メール確認待ち、承認待ち、停止の各画面
- `/members` (オーナー専用): 承認待ち・停止中アカウントの承認・停止 (稼働中のユーザー情報は出さない)
- `/` Kanban (予定 / 進行中 / 完了)
- `/decisions`, `/events`, `/members`, `/files`, `/history`, `/settings`
- `/logs` 議事録 (Notion リンク) の一覧
- 全ページ右上に「決定事項」固定ボタン → 最新5件のドロワー
- 全画面共通: ヘッダーの検索アイコン / `⌘K` (`Ctrl+K`) で横断検索パレット

## 機能と受け入れ条件
1. **Kanban**: カードに期限 (JST の日時)・優先度・担当 (複数)。ドラッグ&ドロップで移動し、他ユーザーへ1秒以内に反映。フィルタは担当・優先度・期限切れ。追加/編集/削除は手動。
2. **決定事項**: 一覧・詳細・ピン留め。全ページから最新5件を開ける。
3. **出欠**: イベント作成、メンバーが yes/no/maybe で回答、集計表示。
4. **議事録**: Notion で作成した議事録のリンクを登録する。タイトル・開催日・イベント紐付け・概要 (任意) を入力し、一覧から Notion へ外部ジャンプできる。キーワード・期間で絞り込める。
5. **ファイル**: アップロード (上限 25MB)、一覧、ラベル付け。
6. **Tally**: 手動更新ボタンで取得、最終取得日時を表示、結果をスナップショット保存。
7. **通知**: アプリ内通知のみ。タスクの担当・期限変更、期限超過、お知らせ投稿が対象。
8. **LLM ラベリング**: アップロード時に Workers AI (Clef-flash) でラベル候補を生成し、人間が確定。失敗時はキーワード候補。
9. **Markdown エクスポート**: チェックボックスで対象を選び、時系列の markdown を出力。
10. **go-with-me**: グループのファイル本文を検索し、関連する抜粋を Markdown でコピーする。D1 の LIKE で候補を絞り、Clef-flash で上位 10 チャンクを並べ替える。24 時間キャッシュし、ユーザーごとに AI をオフできる。手動ラベル付きファイルはラベリングに送らない。
11. **権限**: グループの段階 (`閲覧のみ` / `編集可` / `管理可`) だけで決める。mutation は `can()` で判定し拒否は 403。グループの manage がメンバーと参加の承認を扱う (owner は運営者でグループ管理には関与しない)。お知らせは owner のみ。グループなしのコンテンツは廃止し、既存は `g1` に移行する。
12. **コメント**: タスク・決定事項・議事録・ファイルにコメントを付けられる。対象グループを閲覧できる人だけが読め、投稿は `comment.create`、他人の削除は `comment.delete`。本文の `@表示名` はグループメンバーに解決して通知し、`👍 ❤️ 🎉 👀 🙏 ✅` のリアクションを集計する。投稿・メンション・対象の作成者/担当者への通知は既存の `notify` と Web Push を使う。
13. **チェックリスト**: タスクに項目を追加し、完了/未完了を切り替える。一覧 API は `{total, done}` を返し、ボードのカードに進捗を表示する。編集は `task.edit`。
14. **横断検索**: `GET /api/search?q=` でタスク・決定事項・イベント・議事録・ファイル・アンケート・お知らせ・コメントを検索する。全員、承認済みで所属しているグループに限定する。`⌘K` / `Ctrl+K` のコマンドパレットから開き、`?tab=` / `?file=` / `?task=` / `?survey=` のディープリンクで遷移する。

15. **カレンダー / 繰り返し / テンプレート / 自動化 / 保存ビュー / ダイジェスト**: `GET /api/agenda` でイベントと期限タスクを月範囲で返す。タスクの完了時に次回を作り、テンプレート・自動化ルール・個人保存ビューを CRUD する。毎日 9 時 (JST) の Cron Trigger で `runDigests` を実行し、`POST /api/digest/test` でテスト送信できる。機能ガイドは `/docs` (内容は `src/shared/docs.ts`)。

## マイルストーン
- **M0 足場** (実装済み): Workers + React + D1、better-auth、Resend メール認証、オーナー承認、Kanban の CRUD。完了条件: 登録 → メール確認 → 承認 → タスク操作が通る。
- **M1 中核** (実装済み): Kanban + 決定事項 + audit_logs + リアルタイム同期。完了条件: 2ブラウザ間で1秒以内に反映、履歴から1操作を戻せる。
- **M2 チーム運営** (実装済み): 出欠 + メンバー管理 + 議事録の共有。
- **M3 情報集約** (実装済み): ファイル + Tally + 通知。
- **M4 自動化** (実装済み): LLM ラベリング + markdown エクスポート。
- **M5 go-with-me** (実装済み): ファイル本文の検索 + Clef-flash + D1 LIKE + 24h キャッシュ + ユーザーごとの AI オフ + 手動ラベルの尊重。カスタムラベルモデル (手動ラベル頻度の候補ミックス) は Phase 2 で未実装。
  - #25 の実測 (2026-11-26、本番 D1、`attachments` 3 件): 候補付き 1 件、そのまま採用 1/1、修正 0/1、ゼロ候補 2/3。候補付きが 1 件では採択率の低さを示せないため頻度ミックスは見送り。候補付き 30 件以上が溜まるか、「試行したがゼロ候補」を記録する列が入るまで再判定しない。集計クエリと内訳は Issue #25 を参照。
- **M6 権限** (実装済み): `group_member_levels` + `src/shared/permissions.ts` の解決器、API / 画面の `can()` 判定、グループ必須化と `g1` への移行。
- **M7 コラボレーション** (実装済み): コメント (@メンション・リアクション)、タスクのチェックリスト、横断検索と `⌘K` コマンドパレット。競合調査と優先度は `docs/competitor-analysis.md`。
- **M8 時間軸と自動化** (実装済み): カレンダー / タイムライン、繰り返しタスク、テンプレート、自動化ルール、保存ビュー、メールダイジェスト、アプリ内 `/docs`。

## 非目標 (初期)
- ネイティブアプリ、多言語、チーム外への公開
- docx / PDF からの本文抽出 (初期は markdown / txt のみ)

## 未決事項 (要回答)
2. 通知手段: アプリ内のみで足りるか、メール/LINE も要るか。
3. 添付ファイルの上限サイズと保存期間。
4. Tally の対象フォームと API キーの管理方法。
5. Experiential Labs (Jev) API の仕様・認証方式 (未確認)。
6. 実際のメンバー数と同時利用のピーク。

## リスク
- Experiential Labs / Tally の API 仕様が未確認。M3〜M5 の見積もりは実 API 確認後に確定する。
- D1 の同時書き込みは DO 直列化で緩和するが、DO 単一インスタンスが性能上限になる。規模拡大時に分割を検討。


# TODO-01
- メール認証も選べるようにして
- guest@example.com でログインするとパスワード無しでプレビューページ(/preview)へ。このアドレスはguestロールで、他のページはすべて表示不可。未承認のguestは待機画面のみ。
- UIはすべてhttps://developer.apple.com/design/human-interface-guidelines/ 準拠で。
- リンク追加ダイアログ自体のデザイン刷新
- タスク追加・編集画面をTodoistライクに
- 文章編集画面はNotionライクで、マークダウン記法のブロック追加ボタンを作ってパワフルな編集システムにして。もちろんUndoRedoも。
- 文章はオートセーブで。
- 上部にあるタブ(ボード、決定事項、・・・)を左に移動。普段はアイコンのみでの表示で。モバイルは使いやすくして
- 画面右端の決定事項ボタンの削除
- すべてのボード要素へラベル機能を追加(Jevか機械学習で自動ラベリングもしたい)
- 階層で、/:紹介や使い方を書いたホーム、/login：ログイン、/home: 全体へのお知らせなど、/groups/(n):チームn番の中身を表示。
- 一般メンバーは、/groupsのうち割り当てられたものしかアクセス不可。ファシリテーターはすべて可能。

# TODO-02

1. アカウント削除（マイ設定）
サーバー
- DELETE /api/me を追加（requireUser）。本文の email がログイン中のメールと一致しなければ 400。
- オーナーは 400 cannot_delete_owner（譲渡機能がないため）。
- ユーザー行は残して匿名化:
- name → 「退会したユーザー」
- email → deleted-<id>@deleted.invalid（到達不能・一意）
- image → null、status → suspended、aiEnabled → false
- session と account を削除してログイン手段を消す。通知とグループ所属も削除。
- タスクの assigneeId は null に。出欠・タスク・ファイル・議事録・決定などのコンテンツは残す。
- 履歴に user / delete を記録。ロールバックは不可（サーバーで拒否、履歴画面で「戻す」を出さない）。
- /api/admin/users から退会済み（@deleted.invalid）を除外。
UI（マイ設定）
- 危険区域カードに「アカウントを削除」ボタン。
- 確認ダイアログで自分のメールアドレスを入力させ、一致するまで削除ボタンを無効化。
- 削除後は window.location.assign("/") でリロード（セッションはサーバー側で消える）。
- オーナーにはボタンを出さず「オーナーは削除できません」と表示。
2. ニックネーム変更（マイ設定）
- meSettingsInput を { aiEnabled?, name? }（少なくとも1つ必須）に変更。
- PATCH /api/me で name を trim・1〜50文字で更新。aiEnabled と同時でも可。
- マイ設定にプロフィールカード（テキスト欄＋保存）。保存後 onUserChanged で即反映。
3. 管理画面の ID 表示
- MemberSection の各行、メールの下に member.id を等幅・小さめで表示。
4. ボードの絞り込み削除
- Board.tsx の担当/優先度/ラベル/期限切れのみの Stack を削除。
- 関連する assignee / priority / label / overdueOnly / allLabels / visible も削除し、列には tasks をそのまま渡す。
- 不要になる Checkbox / FormControlLabel の import を削除。サーバー変更なし。
触るファイル
- src/worker/index.ts（DELETE /api/me、PATCH 拡張）
- src/worker/validation.ts
- src/worker/routes/admin.ts
- src/worker/routes/history.ts
- src/shared/domain.ts（監査種別に user、退会メール接尾辞）
- src/client/PersonalSettingsPage.tsx
- src/client/sections/MemberSection.tsx
- src/client/Board.tsx
- src/client/HistoryPage.tsx
- test/validation.test.ts
マイグレーションは不要です。確認は npm run typecheck && npm test && npm run build。
追加で、メンバーをidで検索も含めて

# TODO03
同時編集
Tallyはアカウントごとに連携
Googleカレンダと連携して、自分がアサインされている期限付きタスクと出席予定のイベントを表示

# TODO-04
LLMと連携して操作 (外部 LLM からアプリを操作する API)
- アプリ内で LLM は動かさない。ChatGPT (Custom GPT の Actions など) が個人 API トークンで /api/ext/* を呼んで操作する。
- 操作対象はタスク作成・更新、イベント作成・更新、自分の出欠登録。読み取り (me / members / tasks / events) も LLM の文脈解決用に提供。
- トークンはマイ設定で発行/失効。形式は oclabo_ + 43 桁、DB には SHA-256 ハッシュのみ保存、発行時に一度だけ表示。
- 権限チェック (can())・監査 (audit_logs)・同期 (broadcast)・通知は内部 API と同じ service 関数を共用。
- OpenAPI スキーマを GET /api/ext/openapi.json で配布 (Bearer 認証の定義入り)。GPTs Actions の API Key 認証で使う。
- verifyOrigin は対象外 (Bearer トークンのみでクッキーを使わないため CSRF 対象外)。担当者は members API で ID 解決。出欠は本人分のみ。
- 退会時はトークンを削除。発行は 1 ユーザー 10 個まで。API の仕様変更は src/worker/openapi.ts に反映する。
- TODO-04 追加 (アプリとして連携): ChatGPT と Claude に絞った「連携」タブ (/home?tab=integrations)。
- ワンクリック接続: 「連携する」ボタンでサービス専用トークンを発行し、必要な URL・トークンをクリップボードへコピー、各サービスの設定画面 (ChatGPT は設定のプラグイン / Developer mode、Claude は設定のコネクタ) を自動で開く。開いた画面への貼り付けだけで連携完了。カードには接続状態 (最終利用) と解除を表示。
- ChatGPT も Claude と同じ MCP カスタムコネクタ方式 (ブラウザ版・有料プラン、Developer mode + 認証なし) で接続する。
  従来の GPT エディタの Actions (OpenAPI スキーマ + API Key) は、Setup ダイアログに代替手段として案内のみ。
- 3 連携 (ChatGPT / Claude = LLM_EXT、Tally) は機能フラグで封鎖: vars の `LLM_EXT_ENABLED` / `TALLY_ENABLED` が
  "true"/"1" のときだけ有効 (未設定・"false" は無効)。無効時は連携タブの該当カード・アンケートの Tally 取り込みを非表示にし、
  /api/ext (スキーマ配布込み)・/api/me/api-tokens・/api/tally・/api/surveys/from-tally は 404。
  クライアントは /api/health の features オブジェクトで有効判定する。
- Claude 向けに MCP サーバー (POST /api/ext/mcp, Streamable HTTP・ステートレス・JSON-RPC) を実装。ツールは REST と同一の service 関数 (権限・監査・同期込み)。ヘッダーを設定できない MCP クライアント向けに ?token= のフォールバックも許可 (可能なら Bearer ヘッダー)。
- 汎用トークン管理カード (マイ設定) は連携タブに統合して削除。
- 連携タブはマーケットプレイス風のプラグイン一覧: ChatGPT / Claude / Google カレンダー / Tally を
  統一カード (アイコン・状態チップ・説明・操作ボタン) で提示。Google カレンダーと Tally の設定は
  マイ設定から連携タブへ移動 (plan TODO03 の両連携もここで設定)。Tally の設定は「設定」ダイアログで
  API キーとフォーム ID を入力、自由回答のプレビューも表示。
