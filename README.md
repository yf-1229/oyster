# Oyster

**小さいチームのためのデータ管理アプリ。** 決定事項・タスク・出欠・議事録・ファイル・アンケートを
グループごとに 1 か所へ集め、すべての変更を履歴に残して巻き戻せる。

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![React](https://img.shields.io/badge/React_19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![D1](https://img.shields.io/badge/Cloudflare_D1-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/d1/)

公開: <https://oyster.branchead.com>

- 対象: サークル、部活、ゼミ、勉強会、PTA、町内会、家族、小さな会社 (3〜10 人程度)
- UI は日本語。PC とスマホの両方で使う。オフライン対応はしない
- 認証はパスワードなし。メールのワンタイムコード (OTP) だけでログインする
- 書き込みは D1 を正とし、TeamRoom Durable Object が WebSocket で全クライアントへ変更を配る

## 主な機能

| 領域 | できること |
| --- | --- |
| ボード | タスクの Kanban。担当は複数、期限は JST、優先度・ラベル・チェックリスト・依存関係・繰り返し。テンプレート、自動化ルール |
| 決定事項・議事録 | 決定事項の記録と議事録の共同編集 (Notion 風ブロックエディタ、オートセーブ)。LINE 履歴の取り込みと Markdown エクスポート |
| 出欠・カレンダー | イベントごとの出欠、月グリッド / タイムライン |
| 要素 (ファイル・アンケート) | R2 に 25MB までのファイル共有。CSV / TSV アンケートの取り込みと集計・分析 |
| コメント・通知 | タスク / 決定事項 / 議事録 / ファイルへのコメント (`@メンション`・絵文字リアクション)、アプリ内通知、Web Push、メールダイジェスト |
| 検索・AI | `⌘K` の横断検索 (タスク・決定事項・議事録・ファイル・アンケート・お知らせ・コメント)、go-with-me によるファイル本文の要約とラベル候補 |
| 履歴 | すべての変更を `audit_logs` に記録し、グループの管理メンバーが任意の操作をロールバックできる |
| 権限・招待 | グループごとの段階 (`閲覧のみ` / `編集可` / `管理可`) だけで決まる。10 桁のグループ招待コード (`?invite=` のリンクでも可) で参加し、グループの管理者の承認で利用開始 |
| 公開ページ | 概要、機能ガイド (`/docs`)、料金、利用規約、プライバシー、ライセンス |

## 技術スタック

| 領域 | 採用 |
| --- | --- |
| 実行基盤 | Cloudflare Workers + Static Assets |
| フロント | React + Vite + TypeScript (SPA)、MUI |
| API | Hono |
| DB | Cloudflare D1 + Drizzle ORM (`migrations/` を wrangler で適用) |
| リアルタイム | Durable Object 1 個 (`TeamRoom`) + WebSocket |
| ファイル | R2 |
| 認証 | better-auth + Resend (メール OTP) |
| LLM | Cloudflare Workers AI (Clef-flash)。任意で外部 LLM にフォールバック |
| テスト | Vitest (`node:sqlite` で migrations を適用する結合テストを含む) |

## クイックスタート

前提: Node.js 20.19 以上、npm。

```bash
cp .dev.vars.example .dev.vars   # BETTER_AUTH_SECRET は openssl rand -hex 32 で置き換える
npm install
npm run db:migrate               # ローカル D1 に migrations/ を適用
npm run dev                      # http://localhost:5173
```

初回は `.dev.vars` の `OWNER_EMAIL` と同じメールアドレスでログインする。オーナーはすぐに利用できる。
オーナーは運営用アカウントで、アカウント管理・お知らせ・ファネル集計だけができる。グループは
自分が参加したものしか見えず、グループ内の権限も一般メンバーと同じ段階制に従う。
それ以外のユーザーは `/signup` で登録すると、グループ 0 件の状態から始まる。グループを作るか、
共有されたグループの招待コードで参加する (参加はグループの管理者の承認後に有効になる)。

`RESEND_API_KEY` が未設定なら、OTP は dev サーバーのログに出る (`verification_otp_dev`)。

## 環境変数

`.dev.vars` (ローカル) と `wrangler secret` (本番) に設定する。

| 名前 | 必須 | 用途 |
| --- | --- | --- |
| `BETTER_AUTH_URL` | ✓ | アプリの URL。ローカルは `http://localhost:5173` |
| `BETTER_AUTH_SECRET` | ✓ | セッション署名鍵 (`openssl rand -hex 32`) |
| `OWNER_EMAIL` | ✓ | このアカウントだけが `owner` / `active` で作られる |
| `RESEND_API_KEY` | | メール OTP とダイジェスト。未設定なら dev ログに出す |
| `EMAIL_FROM` | | 送信元 (例: `Oyster <noreply@mail.branchead.com>`) |
| `LLM_API_URL` / `LLM_API_KEY` | | ラベル候補の外部 API。未設定ならキーワード候補 |
| `LLM_SYSTEMONE_URL` | | go-with-me の第 2 候補。未設定なら Workers AI のみ |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | | ブラウザ通知 (`npm run gen:vapid` で生成) |

`LLM_EXT_ENABLED` / `TALLY_ENABLED` は `wrangler.jsonc` の `vars` で管理する (現在は封鎖中)。
`wrangler.jsonc` を変えたら `npm run types` で `worker-configuration.d.ts` を再生成する。

### コスト上限

濫用・外部コストを抑えるため、AI リクエスト・OTP メール・アップロード容量・
グループ作成数・ダイジェストのテスト送信に上限を設けている。すべて環境変数で
変えられ、`wrangler.jsonc` の `vars` が既定値 (本番はそれを変えてデプロイ、
ローカルは `.dev.vars` で上書き)。

| 設定 | 既定値 | 意味 | 超過時の挙動 |
| --- | --- | --- | --- |
| `COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY` | 100 | AI リクエスト数 (24時間・ユーザーごと) | キーワード候補など AI を使わないフォールバックに切替 |
| `COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY` | 1000 | AI リクエスト数 (24時間・全体) | 同上 |
| `COST_LIMIT_OTP_EMAILS_GLOBAL_PER_DAY` | 300 | OTP メール送信数 (24時間・全体) | 429 `rate_limited` |
| `COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY` | 262144000 (250MB) | アップロード容量 (24時間・ユーザーごと) | 429 `upload_quota_exceeded` |
| `COST_LIMIT_GROUPS_PER_USER` | 20 | 作成できるグループ数 (現在の manage 所属数) | 429 `group_limit_reached` |
| `COST_LIMIT_DIGEST_TEST_EMAILS_PER_USER_PER_DAY` | 5 | ダイジェストのテスト送信数 (24時間・ユーザーごと) | 429 `rate_limited` |

- 不正な値 (未設定・非数値・負数・小数) は既定値に落ち、上限が無効化されることはない。
- `0` は「全て止める」キルスイッチとして有効。
- 極端に大きい値は 1,000,000,000 でクランプする。
- 窓は 24 時間固定 (グループ数のみ現在の manage 所属数で判定)。
- これとは別に、既存の IP 単位レート制限とファイル単体 25MB の上限は引き続き適用される。

## デプロイ

D1 / R2 / Durable Object の作成、Resend の登録、`wrangler secret` の一覧、
旧ドメインの 301 まで含めた手順は [docs/deploy.md](docs/deploy.md) にまとめてある。

```bash
npm run db:migrate:remote   # 本番 D1 へ migration を適用
npm run deploy              # build + wrangler deploy
```

TeamRoom Durable Object の migration は `wrangler deploy` 時に適用される。

## 開発

| コマンド | 用途 |
| --- | --- |
| `npm run dev` | Vite + Workers の開発サーバー |
| `npm run build` | クライアントと Worker をビルド (`dist/`) |
| `npm run typecheck` | TypeScript の型チェック |
| `npm test` | Vitest |
| `npm run db:migrate` / `db:migrate:remote` | D1 へ migration を適用 (ローカル / 本番) |
| `npm run types` | `wrangler.jsonc` から `worker-configuration.d.ts` を再生成 |
| `npm run db:test-user` | ローカル D1 にテストユーザーを作る |
| `npm run gen:vapid` | Web Push の VAPID 鍵ペアを生成 |

検証は `npm run typecheck && npm test && npm run build`。API の確認は `npm run dev` を起動して
`curl localhost:5173/api/health`。

```
src/worker/   Hono の入口 (index.ts)、better-auth、middleware、routes、Drizzle スキーマ
src/client/   React + MUI (SPA)
src/shared/   クライアントと Worker で共有する型・定数・権限定義
migrations/   D1 の SQL migration (wrangler で適用)
test/         Vitest。node:sqlite で migrations を適用する結合テスト (test/d1.ts) と純粋関数
```

- パッケージ管理は npm。ローカル D1 の実体は `.wrangler/state/v3/d1` で、リセットは `.wrangler` を
  削除して `npm run db:migrate`。
- `compatibility_date` を上げると workerd が未対応で dev が起動しない (現在は `2026-11-03`)。
- 権限の定義は `src/shared/permissions.ts` が正。mutation を追加したら `can()` を呼ぶ。
- mutation 後は `recordAudit` + `broadcast` を呼ぶ。新しい entity を足すときは `audit.ts` の
  `restore` / `currentRow` と `src/shared/domain.ts` の型も更新する。
- better-auth のテーブル名は単数 (`user` / `session` / `account` / `verification`)。スキーマ変更は
  `src/worker/db/schema.ts` と `migrations/` を同時に更新する。

## ドキュメント

| 文書 | 内容 |
| --- | --- |
| [plan.md](plan.md) | 仕様 (データモデル、権限、マイルストーン) |
| [docs/features.md](docs/features.md) | 各機能の振る舞いの保証 (境界の値、JST、URL 検証など) |
| [docs/guide/](docs/guide/README.md) | 使い方ガイド (操作手順) |
| [docs/deploy.md](docs/deploy.md) | デプロイと外部サービスの登録 |
| [docs/implementation.md](docs/implementation.md) | 実装メモ (テーブル・API・権限キー・フォールバック) |
| [SECURITY.md](SECURITY.md) | セキュリティ確認と残存リスク |
| [docs/competitor-analysis.md](docs/competitor-analysis.md) | 競合調査と優先度 |
| [series/AUTH.md](https://github.com/yf-1229/branchead/blob/main/series/AUTH.md) | 系列 (branchead) の認証方針 |
| `/docs` | アプリ内の機能ガイド (内容の正は `src/shared/docs.ts`) |

## ライセンス

非公開プロジェクト (`package.json` の `private: true`)。ライセンスは定めていない。
