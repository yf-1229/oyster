# AGENTS.md

## 概要
Cloudflare Workers + React (Vite) + D1 の単一アプリ。仕様は `plan.md`、開発手順は `README.md`、
デプロイと外部サービスの登録は `docs/deploy.md`、機能ごとの実装メモは `docs/implementation.md` が正。

## コマンド
- `npm run dev` — Vite + Workers の開発サーバー (http://localhost:5173)
- `npm run typecheck` / `npm test` / `npm run build`
- `npm run db:migrate` — ローカル D1 に `migrations/` を適用
- `npm run types` — `wrangler.jsonc` 変更後に `worker-configuration.d.ts` を再生成
- 作業ごとに git commit
- デプロイは明示的に頼まれるまで実行しない (`wrangler login` と本番 D1 が必要)

## 落とし穴
- パッケージ管理は npm。pnpm は環境に無い。
- `compatibility_date` を上げると workerd が未対応で dev が起動しない。現在は `2026-11-03`。
- ローカル D1 の実体は `.wrangler/state/v3/d1`。リセットは `.wrangler` 削除後に `npm run db:migrate`。
- better-auth のテーブル名は単数 (`user` / `session` / `account` / `verification`)。スキーマ変更時は `src/worker/db/schema.ts` と `migrations/` を同時に更新する。
- 認証レート制限は `migrations/0043_auth_rate_limits.sql` の D1 `rateLimit` を使う (better-auth は `storage: "database"`、アプリ前段も宛先別に制限)。isolate 内メモリへ戻さない。OTP は暗号化保存、5 分・誤照合 3 回。詳細は `docs/implementation.md`「認証の防御」。
- 認証はメール OTP (ワンタイムコード) のみ。パスワードもソーシャルログインも廃止。取得はメールのみ（名前はメールのローカル部）。ログインは `/login`、新規登録は `/signup` に分かれ、招待コードを cookie (`oclabo_group_invite`) に載せるのは `/signup` だけ。`emailVerified` かつ `user.status=active` なら誰でもアプリ API を使える (グループ未所属でも可)。
- 担当者・メンション候補は `GET /api/members`。`groupId` でそのグループ、省略で参加中グループの和集合
  (`MemberSummary`)。ボード / 予定 / 自動化の候補はここから取る。
- 表示言語の切り替えはマイ設定 (`PATCH /api/me` の `locale`) だけ。ヘッダーやログイン画面には置かない。
  英語対応は公開ページだけで、ログイン後の画面は日本語のまま。
- セッションは 30 日保持（利用で延長）。パスワードログインは廃止済み。`migrations/0014_remove_credential_accounts.sql` で credential アカウント行を削除。
- `RESEND_API_KEY` は OTP 送信用。未設定時はコードが dev サーバーのログに出る (`verification_otp_dev`)。
- 新規登録は `guest`/`active`。個人組織は作らず、グループ 0 件の /home から「グループを作成」か「招待コードで参加」で始める。コード参加は `group_members.status=pending` になり、グループの manage が承認すると `active`。
- `OWNER_EMAIL` のアカウントだけ作成時に `owner`/`active`。未設定だとオーナーが作れない。
- UI の質感は Liquid Glass (`src/client/liquid-glass/` に上流の verbatim コピー)。ファイルは編集せず、
  props と `className` で調整する。Tailwind v4 は `src/client/glass.css` で読み、preflight は必ず
  base レイヤーに入れる (MUI の emotion はレイヤー外なので MUI を壊さない)。壁紙 `.oc-wallpaper` は必須。
  角丸は面 `8px` / 操作要素 `6px` / 小要素 `4px` の3段階で、`theme.ts` の `radiusTokens`
  (surface / control / small) か `glass.css` の `--oc-radius-*` で指定する (数値は theme.shape.borderRadius の乗算)。
  例外は円形が意味を持つもの (優先度ドット、ローディングの明滅ドット、プログレスバーとアクセントバーの丸端) で `"999px"` / `"50%"` のまま。
  罫線は `glass.css` の `--oc-border-strong/line/faint` が正で、`theme.ts` の `borderTokens` (太罫 /
  細罫 / 淡罫 / 点罫 / 破罫) と `headingRule` を経由して使う。詳細は `docs/implementation.md`「UI — Liquid Glass」。
- `.dev.vars` は gitignore。`BETTER_AUTH_URL` は `.dev.vars` が `wrangler.jsonc` の `vars` を上書きする。
- 権限は `src/shared/permissions.ts` が正。mutation を追加したら `can()` を呼ぶ。`group_id` はアプリ層で必須。`user.role` は owner/guest の 2 値で、実効権限は全員 (owner を含む) グループの段階 (`group_member_levels` の view / edit / manage、未設定は edit) だけ。owner は運営者で、グループの閲覧・管理は所属と段階次第 (未所属のグループは一切見えない)。メンバー管理・承認・招待コードはグループの manage だけ (`canManageGroup`)。お知らせ・アカウント承認・ファネルは owner 専用 (`news.*` は権限キーに無い)。
- タスクの担当者は `task_assignees`。`tasks.assignee_id` は旧列。期限は JST の `YYYY-MM-DDTHH:mm`。
- グループはそのままワークスペース (テナント)。参加はグループの招待コード (`groups.invite_code`) だけで行い、
  `POST /api/groups/join` は pending、`POST /api/groups/:id/members/:userId/approve|reject` で承認・却下、
  `POST /api/groups/:id/leave` で脱退 (担当も外れる)。コードの表示・再発行と承認はグループの manage。
  `organizations` は内部のテナント境界としてだけ残し、グループ作成時に 1 グループ 1 組織で自動作成する。

## 構造
- `src/worker/` — Hono の入口 (`index.ts`)、better-auth、middleware、routes、Drizzle スキーマ
- `src/client/` — React + MUI (SPA) + Liquid Glass (WebGL2)。API は `/api/*` のみ
- `src/shared/` — クライアントと Worker で共有する型・定数
- `test/` — Vitest。node:sqlite で migrations を適用する結合テスト (`test/d1.ts`) と純粋関数。

## 検証
`npm run typecheck && npm test && npm run build`。
API の確認は `npm run dev` を起動して `curl localhost:5173/api/health`。

## 現状
M0〜M8 実装済み。決定事項、audit_logs/ロールバック、TeamRoom Durable Object による
リアルタイム同期、出欠、LINE 履歴・議事録、R2 ファイル、Tally、通知、LLM ラベル候補、
markdown エクスポート、go-with-me、グループ段階 (view / edit / manage) の権限、グループ中心の
マルチテナント化 (`group_members.status` + `groups.invite_code`、`organizations` は内部のみ)、
お知らせのオーナー専用配信、/home の 4 タブ (ホーム / グループ / 設定 / 連携)。
M8 でカレンダー / タイムライン、繰り返しタスク、テンプレート、自動化、
メールダイジェスト、アプリ内 `/docs` を追加。セキュリティ確認は `SECURITY.md`。

- `TEAM_ROOM` (DO) と `FILES` (R2) は `wrangler.jsonc` で定義。ローカルでも動く。
- mutation 後は `recordAudit` + `broadcast` を呼ぶ。新規 entity を追加するときは
  `audit.ts` の `restore`/`currentRow`、`audit-scope.ts` のグループ解決、
  `src/shared/domain.ts` の型も更新する。監査ログの閲覧・ロールバックは対象グループの
  manage だけ (`/api/history?groupId=`。owner は user/apiToken 系のみ)。
- 通知は `/api/notifications` を開いたときに期限分を遅延生成する。ブラウザ通知
  (Web Push) は `VAPID_*` 両設定で有効 (詳細は README)。
- アップロード上限は files 25MB (`MAX_FILE_BYTES`)、CSV / Tally 取り込み 5MB (`MAX_IMPORT_BYTES` / `MAX_SURVEY_BYTES`)。
  `MAX_MINUTE_BYTES` (1MB) は定義だけで未使用。LINE 履歴の取り込み画面ももう無い。
- コメント (`comments` / `comment_reactions`) は task / decision / minute / attachment に付く。
  投稿は `comment.create`、他人の削除は `comment.delete`。`@表示名` はサーバーでメンバーに解決する。
- タスクのチェックリストは `task_checklist_items`。一覧の `Task.checklist` は `{total, done}`。
- 横断検索は `GET /api/search?q=` と `⌘K` パレット。対象は閲覧できるグループに限る。
- 繰り返しタスクは `tasks.recurrence` / `recurrence_until`。完了時に `spawnNextOccurrence` が次回を作り、
  `(recurrence_series_id, due_date)` の一意制約で二重生成を防ぐ。
- テンプレート (`templates`)・自動化 (`automation_rules`) は `/api/templates`・`/api/automations`。
  自動化の適用は `src/worker/automation.ts`。
- メールダイジェストは `src/worker/digest.ts` と Cron Trigger (`0 0 * * *`)。`/api/digest/test` で確認できる。
- 機能ガイドは `src/shared/docs.ts` が正。`/docs` はログイン前後どちらからも開ける (公開ナビ + アプリのヘッダー)。
- 競合調査と優先度は `docs/competitor-analysis.md`。

## ループエンジニアリング
反復作業（観察 → 計画 → 実行 → 検証 → 修正）を自律ループにするときの契約。
一度きりの判断や原因調査はループにせず、通常のセッションで行う。

現時点で常設のループはない。棚卸しの結論を残しておく。

| 繰り返される作業 | ループ化 |
| --- | --- |
| 変更ごとの型・テスト・ビルド確認 | しない — `npm run typecheck && npm test && npm run build` を1回実行すれば足りる |
| mutation 追加時の `recordAudit` / `broadcast` / 型更新の漏れ確認 | しない — レビュー観点であり、繰り返しの頻度がまだ根拠になっていない。繰り返すようなら契約を書いてから |
| デプロイ | しない — 明示的に頼まれたときだけ人が実行する |

ループを始める前に次の表を埋める。空欄があれば開始しない。記入済みの契約は
`docs/loops/<name>.md` に置き、末尾に前回実行の状態を残して次の実行が読み直す。

| 要素 | 記入 |
| --- | --- |
| **Trigger** 起動条件 | |
| **Scope** 対象範囲・ブランチ | |
| **Permission** 自動実行できる操作 / 人の承認が必要な操作 | |
| **Verification gate** 期待する成果と確認方法 | |
| **Budget** 最大時間・反復回数・ツール呼び出し数 | |
| **Stop / Escalation** 停止条件と人へ戻す条件 | |
| **Reporting** 結果・ログ・報告先 | |

標準の境界: 自動 = 読み取り、`src/` `test/` `migrations/` `docs/` の編集、
`typecheck` / `test` / `build`、ローカル D1 への `db:migrate`。人の承認 =
本番 D1 への migration、`wrangler deploy`、secret 変更、依存追加、push。

標準の停止: 検証が通った / 予算上限に達した / 同じ失敗が3回連続した /
本番や外部サービスのエラー / 対象範囲が曖昧。後半3つは追加操作を止めて報告する。
検証条件を緩めて完了扱いにしない。
