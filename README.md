# Oyster

個々の情報を整理し、集合知として学習・発送につなげる組織用データ管理アプリ。Cloudflare Workers + React + D1。
仕様は [`plan.md`](./plan.md) を参照。
系列 (branchead) の認証方針: [series/AUTH.md](https://github.com/yf-1229/branchead/blob/main/series/AUTH.md)

## ローカル開発

前提: Node.js 20.19 以上、npm。

```bash
cp .dev.vars.example .dev.vars   # BETTER_AUTH_SECRET は openssl rand -hex 32 で置き換える
npm install
npm run db:migrate               # ローカル D1 に migrations/ を適用
npm run dev                      # http://localhost:5173
```

初回は `.dev.vars` の `OWNER_EMAIL` と同じメールアドレスで Google ログインする。
オーナーはすぐに利用できる。それ以外のユーザーは初回ログイン後に「組織を作成」するか
招待コードで参加し、組織の Admin の承認後に利用できる。

Google ログインには OAuth クライアントが必要。Google Cloud Console で OAuth クライアント ID を作成し、
リダイレクト URI を登録して、`GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` を `.dev.vars` に設定する
(一覧は「[外部サービスの登録](#外部サービスの登録)」を参照)。

## コマンド

| コマンド | 用途 |
| --- | --- |
| `npm run dev` | Vite + Workers の開発サーバー |
| `npm run build` | クライアントと Worker をビルド (`dist/`) |
| `npm run typecheck` | TypeScript の型チェック |
| `npm test` | Vitest (純粋なロジックのみ) |
| `npm run db:migrate` | ローカル D1 へ migration 適用 |
| `npm run types` | `wrangler.jsonc` から `worker-configuration.d.ts` を再生成 |
| `npm run deploy` | ビルドして本番デプロイ |

## 構成

- `src/worker/` — Hono API、better-auth、Drizzle + D1
- `src/client/` — React + MUI (SPA)
- `src/shared/` — クライアントと Worker で共有する型・定数
- `migrations/` — D1 の SQL migration (wrangler で適用)
- `test/` — Vitest (DB を使わない純粋関数)

## 登録と承認

1. メールアドレス (OTP) または Google で登録する。メール登録は届いたコードで本人確認する。
2. 初回ログイン後、オンボーディングで「組織を作成」または「招待コードで参加」を選ぶ。
   作成した人は Admin 役職で `active` になる。コード参加は `pending` になり、Admin の承認後に `active`。
3. Admin はメンバータブから承認・停止・役職の割当ができる。停止中は API が 403。
4. マイ設定からメールアドレスの変更と Google 連携の変更ができる。どちらも新しい
   メールアドレスに届く認証コード (OTP) での本人確認が必要。Google 連携は 1 アカウントにつき
   1 つで、新しい Google アカウントを連携すると古い連携は外れる。

`OWNER_EMAIL` のアカウントは初回ログイン時に `owner` / `active` になる。
セッションは 30 日間保持され、利用のたびに延長される。共有端末ではログアウトすること。

## ロールと画面構成

- アカウントのロール: `owner` / `guest`。`owner` 以外は組織の役職で権限が決まる。
  - `owner` は全組織の特権を持ち、監査ログとロールバックも操作できる。メンバー一覧には出ない。
  - Admin 役職は組織の管理者。メンバー承認・停止・役職 CRUD・招待コード再発行・グループ管理ができる。
  - 組織作成時に「Admin」と「一般」の 2 役職ができる。Admin は名前・権限を変更できない。
  - カスタム役職は Admin が自由に作れる。Admin 固定キー (`member.approve` / `member.suspend` /
    `role.manage` / `org.manage` / `group.permission`) は含められない。
  - 組織未参加・承認待ち (Guest) はオンボーディング / 承認待ち画面だけを使える。
  - 共有プレビュー用の `guest` は `/preview` のみ閲覧できる。
- 経路: `/` 概要 (ログアウト時のみ)、`/login` ログイン、`/home` ホーム、`/groups/:id` グループの中身、
  `/preview` プレビュー (ログアウト時のみ)。未ログインで `/home` 等にアクセスすると `/login` にリダイレクトする。
- ログイン後は `/home` をタブで切り替える (ホーム / グループ / Admin は メンバー / マイ設定 / Admin は 組織設定)。
- PC では画面幅を全体まで使う (Container を maxWidth={false} + 左右 padding。md 以上は 32px)。
- 組織設定の Markdown エクスポートはグループ設定側にのみ表示 (ホームの組織設定では非表示)。
- グループの中身は左の縦タブで ボード / 決定事項 / 出欠 / ログ / ファイル / go-with-me
  (+ オーナー: 履歴、Admin / オーナー: メンバー・設定)。
  モバイルでは上部の横スクロールタブになる。
- ボードのタスク・ファイル・決定事項・イベントにはラベルを付けられ、`/api/labels/suggest` で自動候補を出せる
  (`LLM_API_URL` 未設定時はキーワードのフォールバック)。
- 文書 (Markdown) は Notion 風のブロックエディタで編集し、入力はオートセーブされる。

## タスクと通知

- 担当者は複数設定できる (`task_assignees`)。`tasks.assignee_id` は旧列で、
  `migrations/0012_task_assignees.sql` で移行済み。
- 期限は JST の `YYYY-MM-DDTHH:mm`。日付だけの既存値は `T23:59` に補完される。
- 担当に設定されると `task_assigned`、期限が変わると `task_due_changed` が届く。
  期限が今日です (`task_due`) と期限超過 (`task_overdue`) は受信箱を開いたときに遅延生成する。
- お知らせを投稿すると、承認済みのメンバー全員 (guest と投稿者を除く) に
  `news_posted` が届く。
- ブラウザ通知 (Web Push) は任意。通知ドロワーで許可した端末には上記と同じ内容が
  プッシュ配信される (VAPID 鍵の設定方法は「ブラウザ通知 (任意)」を参照)。

## コメント・チェックリスト・検索

- コメントはタスク / 決定事項 / 議事録 / ファイルに付けられる。対象のグループを閲覧できる人だけが
  読めて、投稿には `comment.create`、他人のコメント削除には `comment.delete` が要る
  (`閲覧のみ` のメンバーは投稿不可、`編集可` 以上が投稿可)。
- 本文の `@表示名` はグループメンバーに解決され、`comment_mention` 通知が届く。メンションが無い
  場合も、対象の作成者・担当者には `comment_posted` が届く。通知から対象画面へ直接移動できる。
- リアクションは `👍 ❤️ 🎉 👀 🙏 ✅` の6種。`comment_reactions` に保存し、コメントごとに集計する。
- タスクにはチェックリストを付けられる (`task_checklist_items`)。ボードのカードに `完了/全体` を表示し、
  タスク詳細から追加・完了・削除できる。`task.edit` が必要。
- `⌘K` / `Ctrl+K` またはヘッダーの検索アイコンで横断検索を開く。タスク・決定事項・イベント・議事録・
  ファイル・アンケート・お知らせ・コメントを、閲覧できるグループの範囲で検索する。
  結果は `?tab=` / `?file=` / `?task=` / `?survey=` のディープリンクで各画面へ移動する。
- コメントとチェックリストの変更も `audit_logs` に記録する (履歴からのロールバック対象外)。

## カレンダー・繰り返し・テンプレート・自動化・保存ビュー・ダイジェスト

- 機能ガイドは `/docs` (ログイン前後どちらからも開ける)。内容の正は `src/shared/docs.ts`。
- カレンダー: グループタブの「カレンダー」で月グリッド / タイムラインを切り替える。
  `GET /api/agenda?groupId=&from=&to=` がイベントと期限タスクを返す。
- 繰り返しタスク: `tasks.recurrence` (`none` / `daily` / `weekly` / `monthly`) と
  `recurrence_until`。完了にすると次回を自動作成し、`tasks_recurrence_unique`
  (`recurrence_series_id`, `due_date`) で二重生成を防ぐ。担当とチェックリスト (未完了) を引き継ぐ。
- テンプレート: `templates` にタスク / 決定事項 / 議事録の payload を保存する。
  `GET/POST/PATCH/DELETE /api/templates?groupId=`。各追加フォームの「テンプレート」から適用する。
- 自動化: `automation_rules` の trigger (`task.created` / `task.status_changed`) と
  actions (優先度・ラベル・担当)。適用は `src/worker/automation.ts`。状態変更は行わない (ループ防止)。
  設定タブの「自動化」で管理する (グループ管理者のみ)。
- 保存ビュー: `saved_views` は絞り込み条件。`shared = 1` はグループ共有、`0` は個人用。
  `GET/POST/PATCH/DELETE /api/views?groupId=`。`GET` は自分の個人ビュー + グループの共有ビューを返す。
  共有ビューの変更・削除は作成者かグループ管理者のみ。
- メールダイジェスト: `user.digest_frequency` / `digest_hour` / `digest_weekday` / `digest_last_sent_at`。
  毎時 (0 * * * *) の Cron Trigger で `runDigests` を実行し、各ユーザーの設定した時刻・曜日 (JST) に送る。
  `POST /api/digest/test` で自分宛にテスト送信できる。
  `RESEND_API_KEY` 未設定時は `digest_dev` ログに内容を出す。
- テンプレート・自動化・保存ビューの変更も `audit_logs` に記録する (ロールバック対象外)。

## 権限

操作ごとの権限は 2 段階で決まる。定義の正は `src/shared/permissions.ts`。

- 役職 (Admin): 組織設定 →「役職と権限」で、カスタム役職の操作ごとの上限をオン・オフする。
  `organization_roles.permissions` に保存される。Admin 固定キー
  (`member.approve` / `member.suspend` / `role.manage` / `org.manage` / `group.permission`) は
  カスタム役職に含められない。
- グループ設定 (Admin / オーナー): グループ → 設定 →「メンバーの権限」で、メンバーごとに
  `閲覧のみ` / `編集可` / `管理可` を選ぶ。`group_member_levels` に保存される。
  行がないメンバーは `管理可` として扱う。
- 実効権限 = 役職の権限 ∩ グループ段階。オーナーと Admin は常にすべて、Guest はなし。
  例: 役職でタスク削除が許可されていても、`編集可` のメンバーは削除できない。
- エクスポートは初期値で Admin / オーナーのみ (カスタム役職に許可できる)。
- 組織は `organizations` / `organization_members` / `organization_roles`。v1 は 1 ユーザー 1 組織で、
  コンテンツ側に `org_id` は持たない (アクセス制御のみ組織に寄せる)。
  `migrations/0033_organizations.sql` が既存データを既定組織へ移す。facilitator は Admin 役職、
  member は「一般」役職に変換し、`role_permissions` の差分は「一般」へ畳み込む。
- グループなしのコンテンツは廃止した。`npm run db:migrate` (本番は `npm run db:migrate:remote`) で
  `migrations/0011_permissions.sql` を適用し、既存の行は `g1` に移行する
  (`file_chunks` は親 attachment のグループに合わせる)。以後 `group_id` はアプリ層で必須。

## go-with-me (ファイル内容の検索)

グループのファイル本文から関連する抜粋を集め、Markdown としてコピーする。グループ画面の
「go-with-me」タブで使う。

- 検索は D1 の `LIKE` で候補を絞り、上位 10 チャンク (各 1,000 文字) を Cloudflare Workers AI の
  Clef-flash で並べ替える。Workers AI が失敗し、`LLM_SYSTEMONE_URL` が設定されていれば
  Experiential Labs の `/v1/systemone` を試す (`LLM_API_KEY` は Bearer トークンとして使う)。
  どちらも使えないときはキーワードスコアで表示する。
- 結果は 24 時間 `search_cache` に保存し、ファイルの追加・更新・削除で無効化する。
- `AI` binding は `wrangler.jsonc` の `"ai": { "binding": "AI" }` で定義済み。API キーは不要。
  `wrangler.jsonc` を変えたら `npm run types` で `worker-configuration.d.ts` を再生成する。
- `npm run db:migrate` で `migrations/0010_go_with_me.sql` (`file_chunks` / `search_cache` /
  `attachments.indexed_at` / `user.ai_enabled`) を適用する。本番は `npm run db:migrate:remote`。
- Workers Free 前提。Workers AI の無料枠 (10,000 Neurons/日) を超えると Workers AI はエラーを返し、
  課金は発生しない。その場合はキーワード検索にフォールバックする。
- ユーザーごとに ホーム → マイ設定 →「AIを使う」でオフにできる。オフのときはキーワード検索のみになり、
  コピーする抜粋は手動で選ぶ。
- ラベル一括提案は `labels = '[]'` のファイルだけを対象にする。手動で付けたラベルは上書きせず、
  ラベリングのために AI へ送らない。

## 外部サービスの登録

アプリの外側で事前に登録・設定しておくもの。

### Google Cloud Console (ログインとカレンダー連携で共通)

OAuth クライアントを 1 つ作成し、**次の 4 つのリダイレクト URI** を登録する。

| 用途 | リダイレクト URI |
| --- | --- |
| Google ログイン (ローカル) | `http://localhost:5173/api/auth/callback/google` |
| Google ログイン (本番) | `https://oyster.branchead.com/api/auth/callback/google` |
| Google カレンダー連携 (ローカル) | `http://localhost:5173/api/calendar/callback` |
| Google カレンダー連携 (本番) | `https://oyster.branchead.com/api/calendar/callback` |

- OAuth 同意画面に必要なスコープ:
  - ログイン: `openid` / `email`
  - カレンダー連携: `https://www.googleapis.com/auth/calendar.events` / `https://www.googleapis.com/auth/userinfo.email`
- カレンダー連携は初回に Google の同意画面が出る (`access_type=offline` で更新トークンを取得)。
  同意画面が「テスト」のままなら、利用する Gmail アドレスをテストユーザーに追加しておく。
- 作成した `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` を `.dev.vars` (ローカル) か
  `wrangler secret` (本番) に設定する。未設定のときは Google ログインもカレンダー連携も無効。

### Resend (メール OTP)

- 送信ドメインを認証し、`RESEND_API_KEY` と `EMAIL_FROM` を設定する。
  `RESEND_API_KEY` 未設定時は、コードが dev サーバーのログに出る (`verification_otp_dev`)。

### Cloudflare (デプロイ時に作成)

- D1 (`oclabo`)、R2 バケット (`oclabo-files`)、`TEAM_ROOM` Durable Object。
  `database_id` は `wrangler.jsonc` に反映する。詳細は「本番デプロイ」。

### アプリ内で登録するもの (環境変数は不要)

- OWNER_EMAIL: このメールのアカウントが初回ログイン時に `owner` / `active` になる。
- Tally: 各ユーザーが自分の API キーとフォーム ID を ホーム → 連携 → Tally に保存する。
- Google カレンダー連携: 各ユーザーが ホーム → 連携 → Google カレンダー で「Google と連携」する。

### LLM (任意)

- `LLM_API_URL` / `LLM_API_KEY` (ラベル候補)、`LLM_SYSTEMONE_URL` (go-with-me の第 2 候補)。
  未設定時は Workers AI / キーワード候補にフォールバックする。
- ChatGPT / Claude 連携 (外部 LLM 操作 API) と Tally 連携は `wrangler.jsonc` の `vars` で(`LLM_EXT_ENABLED` / `TALLY_ENABLED`)、
  `"true"` のときだけ有効。現在は封鎖中 (`"false"`)。有効にすると連携タブにカードが現れ、`/api/ext` 系と `/api/tally` 系が開く。
  変更後は `npm run types` で `worker-configuration.d.ts` を再生成。

### ブラウザ通知 (任意)

- `npm run gen:vapid` で VAPID 鍵ペアを生成し、`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`
  を `.dev.vars` (ローカル) か `wrangler secret` (本番) に設定する。両方設定でのみ Web Push が有効。
- `VAPID_SUBJECT` (任意) はプッシュサービスへの連絡先 (`mailto:` から始める)。
  未設定なら `mailto:noreply@<BETTER_AUTH_URL のホスト名>` を使う。
- ユーザーは通知ドロワーの「ブラウザ通知 → 有効にする」で許可を与えると、
  担当・期限・お知らせがブラウザ通知でも届く。
- iOS Safari はホーム画面に追加した Web App でのみ通知を許可できる。

## 本番デプロイ

```bash
npx wrangler login
npx wrangler d1 create oclabo        # 表示された database_id を wrangler.jsonc に反映
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put OWNER_EMAIL
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY  # 旧アカウントのメール確認を残す場合のみ
npx wrangler secret put EMAIL_FROM   # 例: Oyster <noreply@mail.branchead.com>
npx wrangler r2 bucket create oclabo-files
# 任意: LLM
npx wrangler secret put LLM_API_URL
npx wrangler secret put LLM_API_KEY
npx wrangler secret put LLM_SYSTEMONE_URL  # go-with-me の第2候補 (未設定なら Workers AI のみ)
# 任意: ブラウザ通知 (npm run gen:vapid で生成)
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npm run db:migrate:remote
npm run deploy
```

`BETTER_AUTH_URL` は `wrangler.jsonc` の `vars` (既定 `https://oyster.branchead.com`)。
Google Cloud Console のリダイレクト URI は「[外部サービスの登録](#外部サービスの登録)」の一覧を登録する。
Resend で送信ドメインを認証しておくこと。カスタムドメインの紐付けは Cloudflare ダッシュボードで行う。
ドメイン変更前の `oclabo.branchead.com` は、ゾーン `branchead.com` の Redirect Rule
(`http_request_dynamic_redirect`) で `https://oyster.branchead.com` へ 301 する。ホスト名に紐づく設定なので
リポジトリには含まれない。旧ホストはプロキシ必須のダミー AAAA (`100::`) レコードでエッジに向けておく
(このレコードが無いと旧ホストは名前解決できず 301 も返らない)。
TeamRoom Durable Object の migration は `wrangler deploy` 時に適用される。

### 任意の外部連携

- Tally: アカウント単位の連携。各ユーザーがホーム → 連携で API キーとフォーム ID を保存すると、
  「更新」で `https://api.tally.so/forms/{id}/submissions` を取得して自分のスナップショットに保存する。
- Google カレンダー: アカウント単位の連携。ホーム → 連携で「Google と連携」すると、
  担当の期限付きタスク (未完了。期限を 1 時間の時刻イベント) と出欠が出席/未定のイベントを
  自分の Google カレンダーに同期する。タスク・イベント・出欠の変更は自動で反映されるほか、
  「今すぐ同期」で手動更新できる。連携を解除しても Google 側に作成済みの予定は残る。
- LLM ラベリング: `LLM_API_URL` (と必要なら `LLM_API_KEY`) を設定すると、ラベル候補を外部 API から
  取得する。未設定時はキーワード候補にフォールバックする。go-with-me のラベル一括提案は
  Workers AI の Clef-flash を使う。

## 実装状況

M0〜M8 を実装済み。セキュリティ確認は [`SECURITY.md`](./SECURITY.md)。機能ガイドは [`/docs`](./src/shared/docs.ts)。

- M0: メール認証、オーナー承認、Kanban
- M1: 決定事項、audit_logs とロールバック、Durable Object によるリアルタイム同期
- M2: 出欠、メンバー管理、LINE 履歴 (.txt) 取り込み、議事録 (markdown / .md / .txt)
- M3: R2 ファイル共有 (25MB)、Tally スナップショット、アプリ内通知
- M4: LLM ラベル候補 (任意設定)、markdown エクスポート
- M5: go-with-me (ファイル本文の検索、Clef-flash による並べ替え、24h キャッシュ、
  ユーザーごとの AI オフ、手動ラベルの尊重)
- M6: 権限 (ロール別の上限、グループごとのメンバー段階、実効権限 = 全体 ∩ グループ、
  グループ必須化と `g1` への移行)
- M7: コメント (@メンション・絵文字リアクション)、タスクのチェックリスト、横断検索と
  `⌘K` コマンドパレット。競合調査は [`docs/competitor-analysis.md`](./docs/competitor-analysis.md)。
- M8: カレンダー / タイムライン、繰り返しタスク、テンプレート、自動化ルール、保存ビュー、
  メールダイジェスト、アプリ内の機能ガイド (`/docs`) とログイン前後のリンク。

リアルタイム同期は `GET /api/ws` → TeamRoom Durable Object。書き込みは D1 が正で、
再接続時は各画面が全量を再取得する。
