# デプロイと外部サービスの登録

本番環境 (`https://oyster.branchead.com`) を動かすために、アプリの外側で用意するもの。
ローカル開発だけを試す場合は外部サービスの登録は不要
(`RESEND_API_KEY` が未設定なら OTP は dev サーバーのログに出る)。

開発手順は [`../README.md`](../README.md) を参照。

## 外部サービスの登録

アプリの外側で事前に登録・設定しておくもの。

### Resend (メール OTP・ダイジェスト)

- 送信ドメインを認証し、`RESEND_API_KEY` と `EMAIL_FROM` を設定する。
  `RESEND_API_KEY` 未設定時は、コードが dev サーバーのログに出る (`verification_otp_dev`)。
- メールダイジェストも同じ `RESEND_API_KEY` を使う。未設定時は `digest_dev` ログに内容を出す。

#### 送信ドメインの DNS 設定 (Resend ドメイン認証)

`EMAIL_FROM` のドメイン (例: `mail.branchead.com`) に対して、Resend ダッシュボードが発行する
以下の DNS レコードを追加する。**DMARC が無いと Google / Yahoo / Microsoft 宛ての送信が拒否される**。

| レコード | 種類 | 名前 (例) | 値 |
| --- | --- | --- | --- |
| SPF | TXT | `send.mail.branchead.com` | Resend が発行する値 |
| DKIM | TXT | `resend._domainkey.mail.branchead.com` | Resend が発行する値 |
| MX | MX | `send.mail.branchead.com` | Resend が発行する値 (bounce 受信) |
| DMARC | TXT | `_dmarc.mail.branchead.com` | `v=DMARC1; p=none; rua=mailto:dmarc@branchead.com` |

DMARC は最初 `p=none` (モニタリングのみ) で始め、問題なければ `p=quarantine` → `p=reject` と
段階的に強化する。親ドメイン (`_dmarc.branchead.com`) に置くと全サブドメインに継承される。

DNS 反映後 (数分〜48時間)、Resend ダッシュボードで「Verify」を実行し、
SPF / DKIM / DMARC の全てが緑になることを確認する。

### Cloudflare (デプロイ時に作成)

- D1 (`oclabo`)、R2 バケット (`oclabo-files`)、`TEAM_ROOM` Durable Object。
  `database_id` は `wrangler.jsonc` に反映する。詳細は「[本番デプロイ](#本番デプロイ)」。

### アプリ内で登録するもの (環境変数は不要)

- `OWNER_EMAIL`: このメールのアカウントが初回ログイン時に `owner` / `active` になる。
- Tally: 各ユーザーが自分の API キーとフォーム ID を ホーム → 連携 → Tally に保存する。

### LLM (任意)

- `LLM_API_URL` / `LLM_API_KEY` (ラベル候補)、`LLM_SYSTEMONE_URL` (go-with-me の第 2 候補)。
  未設定時は Workers AI / キーワード候補にフォールバックする。
- ChatGPT / Claude 連携 (外部 LLM 操作 API) と Tally 連携は `wrangler.jsonc` の `vars`
  (`LLM_EXT_ENABLED` / `TALLY_ENABLED`) が `"true"` のときだけ有効。現在は封鎖中 (`"false"`)。
  有効にすると連携タブにカードが現れ、`/api/ext` 系と `/api/tally` 系が開く。
  変更後は `npm run types` で `worker-configuration.d.ts` を再生成する。

### コスト上限 (任意)

濫用・外部コストの上限。`wrangler.jsonc` の `vars` が既定値で、本番はそこを変えて
`npm run deploy`、ローカルは `.dev.vars` で上書きする。詳細は README の「コスト上限」節。

| 設定 | 既定値 | 超過時の挙動 |
| --- | --- | --- |
| `COST_LIMIT_AI_REQUESTS_PER_USER_PER_DAY` | 100 | AI を使わないキーワード候補にフォールバック |
| `COST_LIMIT_AI_REQUESTS_GLOBAL_PER_DAY` | 1000 | 同上 |
| `COST_LIMIT_OTP_EMAILS_GLOBAL_PER_DAY` | 300 | 429 `rate_limited` |
| `COST_LIMIT_UPLOAD_BYTES_PER_USER_PER_DAY` | 262144000 (250MB) | 429 `upload_quota_exceeded` |
| `COST_LIMIT_GROUPS_PER_USER` | 20 | 429 `group_limit_reached` |
| `COST_LIMIT_DIGEST_TEST_EMAILS_PER_USER_PER_DAY` | 5 | 429 `rate_limited` |

不正な値 (未設定・非数値・負数・小数) は既定値に落ちて上限は無効化されない。
`0` は「全て止める」キルスイッチ。極端に大きい値は 1,000,000,000 でクランプ。
窓は 24 時間固定 (グループ数のみ現在の manage 所属数)。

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
Resend で送信ドメインを認証しておくこと。カスタムドメインの紐付けは Cloudflare ダッシュボードで行う。
ドメイン変更前の `oclabo.branchead.com` は、ゾーン `branchead.com` の Redirect Rule
(`http_request_dynamic_redirect`) で `https://oyster.branchead.com` へ 301 する。ホスト名に紐づく設定なので
リポジトリには含まれない。旧ホストはプロキシ必須のダミー AAAA (`100::`) レコードでエッジに向けておく
(このレコードが無いと旧ホストは名前解決できず 301 も返らない)。
TeamRoom Durable Object の migration は `wrangler deploy` 時に適用される。

## 任意の外部連携

- Tally: アカウント単位の連携。各ユーザーがホーム → 連携で API キーとフォーム ID を保存すると、
  「更新」で `https://api.tally.so/forms/{id}/submissions` を取得して自分のスナップショットに保存する。
- LLM ラベリング: `LLM_API_URL` (と必要なら `LLM_API_KEY`) を設定すると、ラベル候補を外部 API から
  取得する。未設定時はキーワード候補にフォールバックする。go-with-me のラベル一括提案は
  Workers AI の Clef-flash を使う。
