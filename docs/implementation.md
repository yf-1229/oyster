# 実装メモ

機能ごとの実装上の約束 (テーブル名・API・権限キー・フォールバック) をまとめる。
仕様は [`../plan.md`](../plan.md)、振る舞いの保証は [`features.md`](./features.md)、
使い方は [`guide/`](./guide/README.md) が正。ここは開発者が実装を読むときの索引。

## 登録と参加

1. `/signup` と `/login` はどちらもメールアドレスと 6 桁の OTP だけを使う。パスワードとソーシャルログインはない。
2. 新規登録は `guest` / `active` で、個人組織は作らない。グループ 0 件の `/home` から「グループを作成」か「招待コードで参加」で始める。
3. 招待コードで参加すると `group_members.status=pending` になり、グループの `manage` が承認すると `active` になる。
4. マイ設定のメールアドレス変更は、現在のアドレスと新しいアドレスの両方への OTP を必須にする。
5. 旧データのメール未確認アカウントは、状態画面から `email-verification` OTP を送信し、`/email-otp/verify-email` で再確認できる。

v1 では、better-auth の OTP sign-in が登録を兼ねるため、`/login` から未登録アドレスのアカウントが作られる既存仕様を許容する
([`auth-group-redesign-plan.md`](./auth-group-redesign-plan.md) の保留事項)。招待コードを cookie に載せるのは `/signup` だけに限定する。

`OWNER_EMAIL` のアカウントは初回ログイン時に `owner` / `active` になる。
セッションは 30 日間保持され、利用のたびに延長される。共有端末ではログアウトすること。

### 認証の防御

- OTP は 5 分で失効し、誤照合 3 回で無効化する。D1 には平文や無塩 SHA-256 ではなく、`BETTER_AUTH_SECRET` で暗号化して保存する。
- `migrations/0043_auth_rate_limits.sql` の `rateLimit` を better-auth とアプリ前段で共有する。IP + path に加えて、OTP 送信は正規化した宛先 + type で 5 回 / 5 分、ログインとメール確認の照合は宛先で 10 回 / 5 分に制限する。メール変更も、現在のアドレスの照合、新規宛先への送信 5 回 / 5 分、新規宛先の照合 10 回 / 5 分をそれぞれ制限する。キーは用途とユーザー ID で分け、公開ログインや他ユーザーのカウンタと衝突させない。分散 IP でも宛先別のカウンタは共有される。
- 公開する auth route は画面が使うものだけに限定する。password reset や汎用の account API、有効化していない確認メールリンクは公開しない。正規化できないメールアドレスは制限をスキップせず 400 にする。JSON body は 4 KiB までで、Content-Length が無い chunked request も読み取り途中で打ち切る。`get-session` は GET のみ、sign-out は空 body を許しつつ同じ上限を適用する。
- Resend の拒否・例外・本番のメール未設定は 502 とし、送信成功と偽らない。開発用 OTP のログは loopback の http 開発サーバーだけに出す。
- 毎時の scheduled handler で、期限切れの session / verification と、24 時間更新されていない rate-limit 行を削除する。退会時にも未使用の OTP / メール変更 verification を lowercase の identifier で削除し、旧データの大文字小文字があっても旧コードでの再登録を防ぐ。共有 guest は `active` かつメール確認済みのときだけセッションを発行する。
- 401 と認証状態の切り替えでは、前ユーザーの GET cache と画面状態を破棄する。OTP の誤り・期限切れ・ロック・429・送信失敗・通信失敗は別々に表示する。

## ロールと画面構成

- アカウントのロール: `owner` / `guest`。
  - `owner` は運営者。アカウント管理 (承認・停止)、お知らせ、ファネル集計だけを持つ。
    グループの閲覧・管理は一般メンバーと同じく所属と段階次第。監査ログとロールバックは
    対象グループの manage が持つ (`/api/history?groupId=`)。
  - Admin 役職は組織の管理者。メンバー承認・停止・役職 CRUD・招待コード再発行・グループ管理ができる。
  - 組織作成時に「Admin」と「一般」の 2 役職ができる。Admin は名前・権限を変更できない。
  - カスタム役職は Admin が自由に作れる。Admin 固定キー (`member.approve` / `member.suspend` /
    `role.manage` / `org.manage` / `group.permission`) は含められない。
  - 組織未参加・承認待ち (Guest) はオンボーディング / 承認待ち画面だけを使える。
  - 共有プレビュー用の `guest` は `/preview` のみ閲覧できる。
- 経路: `/` 概要 (ログアウト時のみ)、`/login` ログイン、`/home` ホーム、`/groups/:id` グループの中身、
  `/preview` プレビュー (ログアウト時のみ)、`/docs` 機能ガイド、`/pricing` / `/terms` / `/privacy` / `/licenses`。
  未ログインで `/home` 等にアクセスすると `/login` にリダイレクトする。
- ログイン後は `/home` をタブで切り替える (ホーム / グループ / Admin は メンバー / マイ設定 / Admin は 組織設定)。
- PC では画面幅を全体まで使う (Container を maxWidth={false} + 左右 padding。md 以上は 32px)。
- 組織設定の Markdown エクスポートはグループ設定側にのみ表示 (ホームの組織設定では非表示)。
- グループの中身は左の縦タブで ボード / カレンダー / 決定事項 / 出欠 / 議事録 / 要素 (ファイル・アンケート) /
  go-with-me。権限があれば 設定 (グループ設定、manage は メンバーと履歴) が加わる。
  モバイルでは上部の横スクロールタブになり、端の矢印で隠れたタブの存在を示す。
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
  プッシュ配信される (VAPID 鍵の設定方法は [`deploy.md`](./deploy.md) を参照)。

## コメント・チェックリスト・検索

- コメントはタスク / 決定事項 / 議事録 / ファイルに付けられる。対象のグループを閲覧できる人だけが
  読めて、投稿には `comment.create`、他人のコメント削除には `comment.delete` が要る
  (`閲覧のみ` のメンバーは投稿不可、`編集可` 以上が投稿可)。
- 本文の `@表示名` はグループメンバーに解決され、`comment_mention` 通知が届く。メンションが無い
  場合も、対象の作成者・担当者には `comment_posted` が届く。通知から対象画面へ直接移動できる。
- リアクションは `👍 ❤️ 🎉 👀 🙏 ✅` の 6 種。`comment_reactions` に保存し、コメントごとに集計する。
- タスクにはチェックリストを付けられる (`task_checklist_items`)。ボードのカードに `完了/全体` を表示し、
  タスク詳細から追加・完了・削除できる。`task.edit` が必要。
- `⌘K` / `Ctrl+K` またはヘッダーの検索アイコンで横断検索を開く。タスク・決定事項・イベント・議事録・
  ファイル・アンケート・お知らせ・コメントを、閲覧できるグループの範囲で検索する。
  結果は `?tab=` / `?file=` / `?task=` / `?survey=` のディープリンクで各画面へ移動する。
- コメントとチェックリストの変更も `audit_logs` に記録する (履歴からのロールバック対象外)。

## カレンダー・繰り返し・テンプレート・自動化・ダイジェスト

- 機能ガイドは `/docs` (ログイン前後どちらからも開ける)。内容の正は `src/shared/docs.ts`。
- カレンダー: グループタブの「カレンダー」で月グリッド / タイムラインを切り替える。
  `GET /api/agenda?groupId=&from=&to=` がイベントと期限タスクを返す。
- 繰り返しタスク: `tasks.recurrence` (`none` / `daily` / `weekly` / `monthly`) と
  `recurrence_until`。完了にすると次回を自動作成し、`tasks_recurrence_unique`
  (`recurrence_series_id`, `due_date`) で二重生成を防ぐ。担当とチェックリスト (未完了) を引き継ぐ。
- テンプレート: `templates` にタスク / 議事録の payload を保存する。
  `GET/POST/PATCH/DELETE /api/templates?groupId=`。各追加フォームの「テンプレート」から適用する。
- 自動化: `automation_rules` の trigger (`task.created` / `task.status_changed`) と
  actions (優先度・ラベル・担当)。適用は `src/worker/automation.ts`。状態変更は行わない (ループ防止)。
  設定タブの「自動化」で管理する (グループ管理者のみ)。
- メールダイジェスト: `user.digest_frequency` / `digest_hour` / `digest_weekday` / `digest_last_sent_at`。
  毎時 (`0 * * * *`) の Cron Trigger で `runDigests` を実行し、各ユーザーの設定した時刻・曜日 (JST) に送る。
  `POST /api/digest/test` で自分宛にテスト送信できる。
  `RESEND_API_KEY` 未設定時は `digest_dev` ログに内容を出す。
- テンプレート・自動化の変更も `audit_logs` に記録する (ロールバック対象外)。

## 権限

操作ごとの権限は 2 段階で決まる。定義の正は `src/shared/permissions.ts`。

- 役職 (Admin): 組織設定 →「役職と権限」で、カスタム役職の操作ごとの上限をオン・オフする。
  `organization_roles.permissions` に保存される。Admin 固定キー
  (`member.approve` / `member.suspend` / `role.manage` / `org.manage` / `group.permission`) は
  カスタム役職に含められない。
- グループ設定 (グループの manage): グループ → 設定 →「メンバーの権限」で、メンバーごとに
  `閲覧のみ` / `編集可` / `管理可` を選ぶ。`group_member_levels` に保存される。
  行がないメンバーは `編集可` として扱う。
- 実効権限 = グループ段階だけ (`src/shared/permissions.ts` が正)。owner も例外なし。
  例: `編集可` のメンバーは削除できない。
- エクスポートは `export.run` を持つ `管理可` のみ。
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

## UI — Liquid Glass

画面の質感は [Liquid Glass UI](https://liquidglass.onemorethink.dev) のコンポーネントで作る。
npm 配布は無いので `src/client/liquid-glass/` に**丸ごとコピー**してある。上流の更新は
レジストリ (`https://liquidglass.onemorethink.dev/r/liquid-glass.json`) を取り直して差し替える。

- 見た目の値 (シェーダ定数・スプリング) は上流が正。**エンジンのファイルは編集しない**。
  変えるのは props と `className` だけ。
- コピーしたファイルのうち型エラーが出る 16 本の先頭にだけ `// @ts-nocheck` を足してある。
  理由はこのリポジトリの `noUncheckedIndexedAccess` だけで、上流はその前提で書かれていない。
  型を外しているので、glass の props を変えたときは画面側の型検査に頼りすぎないこと。
- 依存: `tailwindcss` と `@tailwindcss/vite` (v4)、`@ui-sdk/core` / `@ui-sdk/react`
  (0.1.0-beta.13・キーボード / ARIA / pending の挙動の提供元)。
- Tailwind は `src/client/glass.css` で theme / utilities / **preflight (base レイヤー)** を読む。
  MUI の emotion はレイヤー外なので常に preflight に勝つ。だから MUI の見た目は変わらず、
  glass 側の `<button>` は UA 既定の枠線が消える。preflight をレイヤー無しで読むと MUI が壊れる。
- `dark:` は MUI の `colorSchemeSelector: "class"` に合わせて `html.dark` を見る。
- `index.html` の `.oc-wallpaper` (壁紙) は必須。単色の上ではガラスは何も屈折できず、
  ただの白い板になる。色は `glass.css` の `--oc-wallpaper`。
- ガラスが使えないとき (WebGL2 なし・reduced motion・最初のフレーム前) は各コンポーネントが
  CSS のフォールバック見た目に落ちる。真っ白な箱にはならない。
- `theme.ts` の MUI 側の見た目は、そのフォールバックと同じ「白の半透明 + 背景のぼかし + 細い縁」
  に揃えてある。まだ glass コンポーネントへ置き換えていない画面も、置き換え済みの画面と同じ
  質感で動く。色は branchead の系列トークンのままで、色を持つのは破壊的操作の赤だけ
  (`test/design-tokens.test.ts` が許可色を検査している)。

### 形の決まり

- 角丸は3段階スケールに統一する。面 (カード・一覧の行・パネル・ダイアログ・複数行入力) は
  `surface` 8px、操作要素 (ボタン・チップ・タブ・入力・バッジ) は `control` 6px、小要素
  (チップ内の小片・小ラベル) は `small` 4px。値は `theme.ts` の `radiusTokens` か
  `glass.css` の `--oc-radius-*` で書く。`theme.shape.borderRadius` は土台の 8px で、上書きしていない
  MUI 部品 (Paper/Popover など) はそこに落ちる。
- 例外は円形が意味を持つものだけ: 優先度ドット・ローディングの明滅ドット・ステータスドットは
  `"999px"` / `"50%"`、プログレスバーと見出しのアクセントバーは丸端の `"999px"` のまま。
- 角丸は **px 文字列**で書く。数値を書くと `theme.shape.borderRadius` (8) の乗算になり、
  8px のつもりの面が 64px のカプセルになる。
- モバイルのダイアログは縁を 8px だけ残して画面いっぱいに使う (幅 390px で左右 32px を空けると
  本文欄が 260px まで狭まり、エディタのリボンやブロックが入らない)。
- 指で押す要素は 44px 以上にする (WCAG 2.5.5)。`theme.ts` の `pointer: coarse` が
  Button / Tab / IconButton / Checkbox を 44px へ広げ、セグメント (GlassTabs) は
  `glass.css` の `.oc-quiet-labels [role="radio"]` が担う。`sx` の `height` はテーマの
  coarse ルールに勝つので、高さを決め打ちする場所は `theme.ts` の `controlHeight`
  (`{ xs: 44, md: 38 }`) を通す。

### 入力の保護

- ダイアログは書きかけがあるまま背景タップ・Esc で閉じない。`useDirtyClose(dirty, onClose)`
  が「入力を破棄しますか」を挟み、何も書いていなければそのまま閉じる
  (議事録・決定事項・タスク。キャンセルと閉じるボタンも同じ経路を通す)。
- 削除・ピン留めなどの mutation は `try/catch` で `describeError` を通し、失敗を同じ面の
  Alert に出す。確認文には対象名と「削除しても、履歴から戻せます (管理メンバー)」を添える。
- コピー・承認・再発行の結果は、押した場所の隣 (帯の中・ボタンの下) に出す。ページ最上部の
  Alert は読み込み失敗の場所なので、混ぜない。

### 罫線

「ガラスは面、罫線は構造」。面のぼかしと影は残し、線は強弱と種類で 3 つの情報を運ぶ。
濃さの正本は `glass.css` の `--oc-border-strong` / `--oc-border-line` / `--oc-border-faint`
(light / dark それぞれ)。`theme.ts` の `borderTokens` と `headingRule` を経由して使う。

| 線 | 意味 | 用途 |
| --- | --- | --- |
| 太罫 (`strong` 1.5px solid) | 構造の骨格 | カード・表・セクションの外枠 |
| 細罫 (`line` 1px solid) | 内部の区切り | 表の行、見出しの下 |
| 淡罫 (`faint` 1px solid) | 気配だけ | 入れ子の面、まだ何も無い場所 |
| 点罫 (`limit` dashed) | 機能的な限界 = 先に進めない | 閲覧専用の面、権限外の操作 |
| 破罫 (`draft` dotted) | 仮の状態 | 承認待ち (pending)、下書き |

- 面 (`glassSurface`) の縁は太罫。屈折の上に載るので、1px では輪郭が読めない。
- ページ見出しとセクションタイトルの下には必ず細罫を 1 本引く (`headingRule`)。
  技術文書の節扉と同じで、見出しと本文の境目を線に任せる。
- 表は見出しの下が太罫、行間が細罫 (`MuiTableHead` / `MuiTableCell` / `borderCollapse: collapse`)。
  格子は丸い面の内側に `overflow: "hidden"` で収め、外側に直角の線を出さない。
- 一覧の行は 1 行ずつ `glassSurface` の丸い面にして `gap` で離すのを既定にする。
  罫線で行を切るのは表と、行の高さを揃えたい密度の高い一覧だけ。
- 区切りは `borderTokens` を `sx` で引く。`<Divider>` は使わない (`MuiDivider` の既定の
  見た目には頼らない)。

置き換え済み: アプリのヘッダー (浮いているガラスのバー)、`VerticalNav` (GlassTabs の縦置き)、
`Segmented` (GlassTabs)、ホームの統計タイルと一覧の面、ログイン / 新規登録の枠。
未置き換えの画面は MUI のまま (テーマでガラスの質感になる)。ボードやカレンダーの
行・面を個別に glass へ寄せる作業は残っている。

## マイルストーン

M0〜M8 を実装済み。セキュリティ確認は [`../SECURITY.md`](../SECURITY.md)。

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
  `⌘K` コマンドパレット。競合調査は [`competitor-analysis.md`](./competitor-analysis.md)。
- M8: カレンダー / タイムライン、繰り返しタスク、テンプレート、自動化ルール、
  メールダイジェスト、アプリ内の機能ガイド (`/docs`) とログイン前後のリンク。

リアルタイム同期は `GET /api/ws` → TeamRoom Durable Object。書き込みは D1 が正で、
再接続時は各画面が全量を再取得する。
