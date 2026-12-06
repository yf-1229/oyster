# デプロイと外部サービスの登録

本番環境 (`https://oyster.branchead.com`) を動かすために、アプリの外側で用意するもの。
ローカル開発だけを試す場合は「[外部サービスの登録](#外部サービスの登録)」の Google Cloud Console だけで足りる
(`RESEND_API_KEY` が未設定なら OTP は dev サーバーのログに出る)。

開発手順は [`../README.md`](../README.md) を参照。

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

### Resend (メール OTP・ダイジェスト)

- 送信ドメインを認証し、`RESEND_API_KEY` と `EMAIL_FROM` を設定する。
  `RESEND_API_KEY` 未設定時は、コードが dev サーバーのログに出る (`verification_otp_dev`)。
- メールダイジェストも同じ `RESEND_API_KEY` を使う。未設定時は `digest_dev` ログに内容を出す。

### Cloudflare (デプロイ時に作成)

- D1 (`oclabo`)、R2 バケット (`oclabo-files`)、`TEAM_ROOM` Durable Object。
  `database_id` は `wrangler.jsonc` に反映する。詳細は「[本番デプロイ](#本番デプロイ)」。

### アプリ内で登録するもの (環境変数は不要)

- `OWNER_EMAIL`: このメールのアカウントが初回ログイン時に `owner` / `active` になる。
- Tally: 各ユーザーが自分の API キーとフォーム ID を ホーム → 連携 → Tally に保存する。
- Google カレンダー連携: 各ユーザーが ホーム → 連携 → Google カレンダー で「Google と連携」する。

### LLM (任意)

- `LLM_API_URL` / `LLM_API_KEY` (ラベル候補)、`LLM_SYSTEMONE_URL` (go-with-me の第 2 候補)。
  未設定時は Workers AI / キーワード候補にフォールバックする。
- ChatGPT / Claude 連携 (外部 LLM 操作 API) と Tally 連携は `wrangler.jsonc` の `vars`
  (`LLM_EXT_ENABLED` / `TALLY_ENABLED`) が `"true"` のときだけ有効。現在は封鎖中 (`"false"`)。
  有効にすると連携タブにカードが現れ、`/api/ext` 系と `/api/tally` 系が開く。
  変更後は `npm run types` で `worker-configuration.d.ts` を再生成する。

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

## 任意の外部連携

- Tally: アカウント単位の連携。各ユーザーがホーム → 連携で API キーとフォーム ID を保存すると、
  「更新」で `https://api.tally.so/forms/{id}/submissions` を取得して自分のスナップショットに保存する。
- Google カレンダー: アカウント単位の連携。ホーム → 連携で「Google と連携」すると、
  担当の期限付きタスク (未完了。期限を 1 時間の時刻イベント) と出欠が出席/未定のイベントを
  自分の Google カレンダーに同期する。タスク・イベント・出欠の変更は自動で反映されるほか、
  「今すぐ同期」で手動更新できる。連携を解除しても Google 側に作成済みの予定は残る。
- LLM ラベリング: `LLM_API_URL` (と必要なら `LLM_API_KEY`) を設定すると、ラベル候補を外部 API から
  取得する。未設定時はキーワード候補にフォールバックする。go-with-me のラベル一括提案は
  Workers AI の Clef-flash を使う。
