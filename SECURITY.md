# セキュリティインスペクト (2026-11-06)

対象: `src/worker` (Hono + better-auth + Drizzle/D1 + R2 + Durable Object)、`src/client`、
`migrations/`、`wrangler.jsonc`、`public/_headers`。
方法: コードレビュー、ローカル開発サーバーに対する実 API テスト、Sentry の未解決 issue 確認。
Sentry (`is:unresolved`, 直近 30 日) は **0 件** だった。

## 修正した問題

| # | 重大度 | 問題 | 対応 | 確認 |
|---|---|---|---|---|
| 1 | 高 | `requireUser` が `status=active` のみを見ており、メール未確認でも API を使えた | `emailVerified` も必須にした | 未確認セッションは 403 |
| 2 | 高 | 状態変更 API に CSRF 対策がなかった | `verifyOrigin` で `Origin` をリクエスト host / `BETTER_AUTH_URL` と照合。better-auth の cookie は `HttpOnly; SameSite=Lax` | `Origin: https://evil.example` の POST が 403 |
| 3 | 高 | WebSocket が認証済みでも Origin 未検証だった | `/api/ws` でセッション + Origin を検証 | 101 は同一 Origin + cookie のみ |
| 4 | 中 | アップロードが formData 展開後にサイズ判定され、巨大 body でメモリを消費しうる | `content-length` の事前判定 + 25MB / 5MB / 1MB の上限 | 上限超過は 413 |
| 5 | 中 | 添付ファイルをそのまま返すと HTML/SVG が同一 Origin で実行されうる | 常に `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、API は `no-store` | ダウンロードヘッダーを実測 |
| 6 | 中 | 外部 API の手動更新を任意メンバーが叩けた | Tally 更新は owner のみ。取得 payload は 5MB に制限 | メンバーは 403 |
| 7 | 中 | 認証の総当たり対策が既定値のみ | better-auth の rate limit を有効化し、sign-in 10/分、sign-up・確認メール再送 5/5分に制限 | 設定をコードで確認 |
| 8 | 低 | API にクリックジャッキング・MIME sniffing 対策がなかった | `X-Frame-Options: DENY`、CSP、Permissions-Policy 等を API と静的配信の両方に追加 | `public/_headers` が `dist/client` に出力 |
| 9 | 低 | 添付メタデータのロールバックで labels が二重 JSON エンコードされうる | 文字列はそのまま復元するよう修正 | ラベル更新 → ロールバックで `[]` に戻ることを実測 |
| 10 | 低 | LINE 取り込みの途中失敗で半端なデータが残る | 失敗時に同一 hash の messages と R2 オブジェクトを削除 | コードレビュー |
| 11 | 中 | 議事録の `eventId` に存在しない ID を指定すると外部キー違反が 500 になっていた | 保存前にイベントの存在 (未削除) を検証し `400 invalid_event` | 不正 ID は 400、実在 ID は 201 |
| 12 | 低 | 日付を `YYYY-MM-DD` の形式だけで検証し、`2026-99-99` や `25:00` を受け付けていた | 暦・時刻として妥当か検証 | 不正日時は 400、正常値は 201 |
| 13 | 中 | 共有リンクの URL 検証が `localhost.` / `[::ffff:127.0.0.1]` / CGNAT を通過し、Web Push の購読エンドポイントは任意の URL を保存できた (Worker からの SSRF) | 末尾ドット・全角句点を正規化し、IPv4 埋め込み IPv6 と予約レンジを判定。Push は https のみ + 送信時も再検証し `redirect: "manual"` | 各表記が 400 `invalid_url` / `invalid_body` |
| 14 | 高 | 共同編集の Durable Object が、文書の所属グループを見られるか確認せずに本文を送っていた (別組織の添付 ID を知っていれば閲覧できた) | 接続時に `canAccessGroup` を必須にし、閲覧不可なら本文を送らず `forbidden`。編集可否 (`file.edit`) は別途判定 | 別組織のユーザーで接続 → `forbidden` で init 無し、同一組織は init ありを実測 |

## もともと満たしていた項目

- すべての業務 API は `requireUser` 配下。owner 専用 (`/api/admin/*`, `/api/history/*`, Tally 更新) は
  `requireOwner` を併用。
- 入力はすべて zod の `.strict()` で検証し、`createdBy` や `position` などの上書きを拒否。
- SQL は Drizzle のパラメータバインドのみ。`q` は LIKE のワイルドカード以外に影響しない。
- 通知・出欠は本人の行だけを更新。他人の通知既読や出欠は変更できない。
- 監査ログは owner のみ閲覧。ロールバックは「新しい mutation」として記録し、履歴を消さない。
- 秘密情報は Worker の secret / `.dev.vars` のみ。go-with-me のファイル本文は Cloudflare Workers AI (Clef-flash, Zero data retention) 内でのみ処理する。Experiential Labs を設定した場合だけ `/v1/systemone` に本文を送る。既存の `LLM_API_URL` を使うボード要素のラベル提案は、設定時にテキストを送る。手動ラベル付きファイルはラベリングのために AI に送らない。
- React は本文をエスケープして描画し、`dangerouslySetInnerHTML` を使っていない。
- 500 は汎用 JSON を返し、スタックはサーバーログのみ。

## 残存リスク (受容または運用で対応)

1. **チーム内の信頼モデル**: active なメンバーはタスク・決定事項・イベント・ファイルを相互に編集・削除できる。
   プランが owner 限定としているのはメンバー管理・設定・ロールバックのみ。監査ログで追跡可能。
   必要なら「作成者または owner のみ削除」に絞る。
2. **認証レート制限は `migrations/0043_auth_rate_limits.sql` で D1 共有化済み** (詳細は末尾の
   「認証基盤の強化 (2026-12-21)」)。GUEST / UPLOAD / join は DO ベースの制限を使う。クライアント IP は
   `advanced.ipAddress.ipAddressHeaders = ["cf-connecting-ip", "x-forwarded-for"]` で解決する
   (未設定だと全ユーザーが 1 バケットを共有し、OTP 送信 5 回/5 分を奪い合って実質ログイン不能になる)。
3. **mutation と監査ログは同一トランザクションではない**。D1 の障害時に片方だけ残る可能性がある。
   重要度が上がったら `db.batch` で原子化する。
4. **LINE 取り込みの重複判定は check-then-insert**。同時アップロードで競合しうる。
   必要なら hash を主キーにした `imports` テーブルを追加する。
5. **パスワード再設定・MFA は未実装**。プランの範囲外。アカウント削除は `DELETE /api/me` で
   メールアドレス再入力を必須にし、`@deleted.invalid` の到達不能アドレスへ匿名化する (owner は 400
   `cannot_delete_owner`)。作成したタスクなどのコンテンツは残す。
6. **Tally / Experiential Labs の API 仕様は未確認**。環境変数で差し替え可能にし、失敗時は機能を落とす。
7. 依存パッケージの脆弱性スキャン (`npm audit`) はこの環境では未実行。デプロイ前に実行すること。

## 運用チェックリスト

- 本番では `BETTER_AUTH_SECRET` を 32 バイト以上の乱数にする。
- `OWNER_EMAIL` を実在のオーナーに設定し、メール確認を完了させる。
- `LLM_API_URL` / `LLM_API_KEY` / `LLM_SYSTEMONE_URL` は secret で渡す。Tally の API キーは
  アカウントごとに D1 (`tally_connections`) へ保存され、レスポンスには返さない。
- Resend の送信ドメインを認証する。
- Cloudflare の WAF / Rate limiting を `/api/auth/*` に追加する。
- `.dev.vars` と `.wrangler/` を配布物に含めない (`.gitignore` 済み)。

## 実 API 検証 (2026-11-06, ローカル)

コード修正後のローカル dev サーバーで以下を実測した。

- 登録 → メール確認 → オーナー承認 → 停止 → 再有効化が通る。
- 未確認は 403 `email_unverified`、承認待ちは 403 `pending`、停止中は 403 `suspended`。
- 別 Origin からの POST は 403、同一 Origin は 200。WebSocket は同一 Origin のみ 101。
- アップロード上限超過 (25MB / 5MB / 1MB) は 413。
- ダウンロードは `attachment` + `nosniff`。HTML を上げても同一 Origin で実行されない。
- 存在しない `eventId` の議事録は 400、不正日時は 400。
- メンバーは Tally 更新・履歴・管理 API で 403。オーナーは自分を停止できない (400)。
- 通知: 期限超過と担当変更を生成し、本人のみ既読にできる。read-all も本人のみ。
- ロールバック: task create の取り消しと復元、attachment labels の復元を実測。
- 既存の LLM ラベリング (`/api/labels/suggest`) はモックで確認。ファイルアップロードは filename と MIME、掲示板要素はテキストを送信する。返却値は trim・型検証・10 件上限。
- sign-in の 11 回目で 429 (better-auth rate limit)。
- Sentry `is:unresolved` (30 日) は 0 件。
- `npm run typecheck` / `npm test` (17 件) / `npm run build` はすべて成功。

## セキュリティレビュー第二回 (2026-11-09)

レビューで見つかった問題を以下の通り修正した。`npm audit` は依存関係含め 0 件。

| # | 重大度 | 問題 | 対応 |
|---|---|---|---|
| 1 | 中 | OTP 照合が既定のレート制限 (120/分) だけだった | better-auth の `allowedAttempts: 3` (誤照合 3 回で OTP を無効化) を明示し、`/sign-in/email-otp` に `10/5分` の customRule を追加 |
| 2 | 中 | `/api/labels/suggest` とアップロード時のラベル候補がユーザーの `aiEnabled=false` を無視して外部 LLM に本文/ファイル名を送っていた | 呼び出し元の `aiEnabled` を渡し、オプトアウト時はキーワード処理のみ (外部送信なし) |
| 3 | 低 | owner 承認・停止・ロール変更・権限マトリクス・グループ/メンバー操作が監査ログに残らなかった | `AUDIT_LOG_ENTITY_TYPES` (`group` / `groupMember` / `permission`) を追加して記録。ロールバックは不可能なまま |
| 4 | 低 | PDF テキスト抽出が cMap を `unpkg.com` から都度取得 (サプライチェーン・可用性) | cMap (pdfjs-dist 6.4.299 同梱、169 ファイル / 1.7MB) を `public/cmaps` に内蔵し、`cMapUrl` を自 URL に変更 |
| 5 | 低 | `EMAIL_FROM` 未設定時に `onboarding@resend.dev` から送信し、送信失敗も握り潰していた | 未設定時は `otp_email_from_missing` をエラーログに出力。送信失敗は `otp_email_send_failed` で記録し握り潰さない |
| 6 | 情報 | 未使用の重複 R2 バインディング `oclabo_files` が `wrangler.jsonc` にあった | 削除し `npm run types` を再生成 |

### 実測 (2026-11-09, ローカル)

- OTP 誤照合: 4 回目で 403 (TOO_MANY_ATTEMPTS)、同一 IP の 11 回目で 429。
- `aiEnabled` ゲート: モック LLM を `LLM_API_URL` に設定し、`/api/labels/suggest` とファイルアップロードで、
  `aiEnabled=true` は LLM に本文/ファイル名が送信されること、`aiEnabled=false` は送信 0 件かつ
  キーワードフォールバック (`会議`) が返ることを確認。
- 監査: 承認 (`approve`)・停止 (`suspend`)・グループ作成 (`create` / `group`) が `/api/history` に記録され、
  `entityType=group` でフィルタできることを確認。`group` のロールバックは `unsupported_entity` (400) を拒否。
- cMap: `/cmaps/78-EUC-H.bcmap` が 200 で配信されることを確認 (dev と build 出力の両方)。
  CJK PDF の抽出を通した cMap ループバックの実測は未実施 (cMap 取得失敗時は従来どおり本文なしで保存される)。
- `npm run typecheck` / `npm test` (135 件) / `npm run build` はすべて成功。

### 当時の残存リスク (2026-11-09。2026-12-21 の認証基盤の強化で解消)

- 【解消済み】当時の better-auth のレート制限はアイソレート単位のメモリだった。現在は migration 0043 の D1 storage と宛先別カウンタを使う。
- 【解消済み】当時は `sendOtpEmail` の失敗をクライアントが成功と同一に受け取れた。現在は `handleAuthRequest` が 502 を返す。
- 公開グループ (`isPublic`) の所属者データ・アンケート CSV は全アクティブメンバーが取得できる仕様のまま。
  回答者の生データを扱うなら要件レビューを推奨。

## マルチテナント化のレビュー (2026-11-21)

組織 (`organizations`) 単位でデータを分離し、権限を組織の役職に移した。実測はローカル dev サーバー。

| # | 重大度 | 問題 | 対応 |
|---|---|---|---|
| 1 | 高 | 招待コードで参加した人の役職が Admin になっていた (「一般」役職の取得が position 順の先頭 = Admin を返していた) | `generalRoleOf` を `is_admin = 0` で絞る。参加時は「一般」で `pending` |
| 2 | 中 | `/api/orgs/me` が参加待ちのメンバーにも招待コードを返していた | 招待コードは `status=active` かつ Admin のときだけ返す |
| 3 | 中 | `POST /api/groups/:id/members` が他組織のユーザーを追加できた (直接アクセスは `groupInOrg` で塞がれていたが、行と監査が残る) | 追加先は同じ組織の active メンバーに限定 |
| 4 | 中 | `group_member_levels` に行が無いメンバーの段階が「管理可」で、画面表示 (編集可) と食い違っていた | 既定を `edit` に統一 |
| 5 | 低 | 新規登録ユーザーの既定 role が `member` (廃止した値) だった | `guest` に変更 (作成フックでも `guest`/`pending`) |
| 6 | 低 | 新規インストールで 0011 が作る空の `g1` が組織に属さず残った | 0027 でユーザーが 1 人もいない場合に片付ける |
| 7 | 低 | 組織の「全体」グループに誰も入っておらず、承認直後のメンバーにグループが 1 つも見えなかった | 「全体」を `is_public = 1` で作成し、既存の `g1` も公開に寄せる |
| 8 | 中 | `/api/me` の preview 判定が「guest かつ active かつ組織なし」で、組織を退出した一般ユーザーがデモ画面に飛ばされていた | 共有ゲストのメール (`GUEST_EMAIL`) と一致するときだけ preview。共有ゲストは組織の作成・参加も 403 `preview_guest` |
| 9 | 低 | 組織の最後の Admin が退出できると、管理できない組織が残る | `DELETE /api/orgs/me/membership` で最後の Admin を 400 `last_admin`。参加待ちの取り消し・退出の UI を用意 |
| 10 | 中 | 誤って作った組織を消す手段が無く、最後の Admin は退出もできず詰む | `DELETE /api/orgs/:id` (Admin / owner)。他のメンバーがいると 400 `org_not_empty`。組織設定に削除 UI |
| 11 | 中 | 組織に属していない (退出・承認待ち・停止中) ユーザーは `DELETE /api/me` が `requireUser` で 403 になり、退会できなかった | `requireVerified` に変更し、組織の最後の Admin は 400 `last_admin`。オンボーディング/承認待ち画面にも退会の導線を追加 |

### 実測 (2026-11-21, ローカル)

- 新規 DB: 組織作成 → グループは「全体」のみ (旧 `g1` は残らない)。お知らせ投稿は 201。
- 参加 (招待コード) → `pending`、役職は「一般」、招待コードは返らない。データ API は 403 `onboarding_required`。
- 承認後: `/api/me` は `active` + 「一般」、`/api/permissions` は 13 キー (`task.create` など)、`/api/permissions?groupId=` は `level=edit`。
- 別組織のユーザー: 他組織のグループ詳細 404、`/api/tasks?groupId=` 403、`/api/members?groupId=` 403、`/api/organizations/:id` 404、お知らせ 0 件。他組織ユーザーのグループ追加は 400 `invalid_user`。
- 権限: `task.delete` を持たない「一般」は DELETE で 403。owner は所有者として全キー。
- 退出: 一般メンバーは `DELETE /api/orgs/me/membership` で退出でき (204)、退出後は `/api/me` が
  `org=null` / `preview=false` で再参加できる。最後の Admin は 400 `last_admin`。
- 共有ゲスト (`guest@example.com`) は `preview=true` のままで、組織の作成・参加は 403。
- 組織の削除: 1 人だけの組織を Admin が `DELETE /api/orgs/:id` で削除すると 204 で組織・グループ・役職・
  所属が消え、`/api/me` は `org=null`。メンバーが 2 人以上だと 400 `org_not_empty`。一般メンバーは 403。
- 退会: 組織に所属していない状態でも `DELETE /api/me` が 200 で通り、`deleted-<id>@deleted.invalid` /
  `退会したユーザー` に匿名化されてセッションが消える (直後の `/api/me` は 401)。メールアドレス不一致は 400。
  最後の Admin は 400 `last_admin` (組織を削除してから退会する)。
- ブラウザ (agent-browser, ヘッドレス Chrome) で UI 通し確認: 新規登録 → 組織作成 → 「全体」だけのホーム →
  組織設定で改名 (反映確認) → 役職「閲覧係」を追加 → 招待コードで別ユーザーが参加 → 承認待ち画面が
  15 秒ポーリングで自動的にホームへ → メンバーがタスク作成 (201) → メンバー削除 → 組織削除で
  オンボーディング画面に戻る。
- `npm run typecheck` / `npm test` / `npm run build` はすべて成功。

## グループ中心への再編のレビュー (2026-12-06)

`docs/auth-group-redesign-plan.md` の実装 (認証分割、組織招待コード廃止 → グループ招待コード +
承認制、組織 = グループ化、権限の段階化、`is_public` 廃止、お知らせの owner 専用化) に対する
スコープを絞ったレビュー。security-audit スキルの手順のうち、認証分割・参加と承認・権限の
段階化・招待コードの列挙耐性・組織境界の撤去で残ったスコープを対象にした。
完全な artifact 一式 (ledger / findings.json / REPORT.md) は作っていない。

| # | 重大度 | 問題 | 対応 |
|---|---|---|---|
| 1 | 高 | 一覧系 API (`/api/tasks` `/api/decisions` `/api/events` `/api/minutes`) のグループ絞り込みが「承認待ちを含む所属」(`assignedGroupIds`) を使っていた。同じ内部組織の兄弟グループに**承認待ちで入っているだけ**で、そのグループの中身が読めた (旧データの 1 組織複数グループで成立) | 絞り込みを承認済みの `activeGroupIds` に変更。`assignedGroupIds` はグループ一覧 (承認待ちの表示) だけに限定。回帰テスト `test/group-scope.test.ts` (修正前は失敗することを確認) |
| 2 | 中 | グループ削除で内部組織を無条件に消していた。旧データで同じ組織を複数グループが共有していると、兄弟グループの `organization_members` / `organization_roles` が cascade で消え、残ったグループのメンバーが全員はじかれる | 削除後も同じ組織のグループが残っていれば組織は消さない |
| 3 | 中 | migration 0039 の「停止ユーザーをグループから外す」が `organization_members` を組織で相関させておらず、**ある組織で停止されたユーザーを全組織のグループから外していた**。担当 (`task_assignees`) も残っていた | グループの `org_id` と `organization_members.org_id` を相関させた `EXISTS` に変更。担当の後始末も追加。ローカル D1 で移行を再実行し、他組織の所属が残ることを確認 |
| 4 | 低 | 招待コード cookie (`oclabo_group_invite`) は最初に一致した値を使い、`Domain` を指定できるため、`*.branchead.com` の別サブドメインが仕込んだ cookie に差し替えられうる (被害は「攻撃者のグループに承認待ちで入る」程度) | https では `__Host-oclabo_group_invite` に切り替え (Secure・Path=/・Domain 無しを強制)。サーバーは https のとき接頭辞付きだけを読み、http の開発時のみ旧名にフォールバック |
| 5 | 中 | 停止中 (`suspended`)・承認待ち (`pending`) のアカウントでも、クライアントがアプリ本体を描画していた (アプリ API は 403 だが画面は出る) | `status !== active` を状態画面 (`StatusPage`) に送る。文言から「組織」を削除 |

### 確認したこと (2026-12-06, ローカル)

- 未所属でも `/api/me` が返り、グループ 0 件のまま `/home` を使える。グループ作成は誰でもでき、
  作成者は `manage`。
- 招待コードは `manage` のときだけ返る。コードで参加すると `pending`、一覧には
  `memberStatus: "pending"` で出るが詳細は 403。承認で `active` になり、
  `group_join_request` / `group_join_approved` の通知が届く。却下で行が消える。
- お知らせ (`/api/news`) は owner 以外 403。owner の投稿は全ユーザーに配信される。
- 承認待ちの所属では、同じ組織の兄弟グループのタスクが一覧に出ない (回帰テスト)。
- `npm run typecheck` / `npm test` (41 files / 439 tests) / `npm run build` はすべて成功。
  `npm run db:migrate` はローカル D1 を作り直して 0039 まで通る。

### 残存リスク (受容)

- 参加リクエストの通知はグループの `manage` 全員と owner に飛ぶ。コードを知っていれば
  誰でも pending を作れるため、連打されると通知が増える (レート制限は better-auth の
  IP 単位のみ)。承認制なので実害は通知の量。
- グループ作成に上限が無い (plan の保留事項 5)。濫用時は owner のファネルで検知する。
- 旧お知らせ (`news`) は組織に紐付いたままなので、組織を跨いだ過去分は owner 以外にも
  見える。全ユーザー配信に変えた新規分とは挙動が異なる。

## 追加レビュー (2026-12-06, 並行レビュー)

グループ中心化のレビューとは別に、認可まわりを独立に通した。次の 3 件は上の
レビューとは別経路の指摘で、いずれも再現された。

| # | 重大度 | 問題 | 対応 |
|---|---|---|---|
| 6 | 高 | カレンダー同期/ICS フィードの担当者ワイルドカード `all` が、グループのメンバー判定を通さず全タスクに一致していた。誰でも自グループに `all` 指定のタスクを 1 件作れば、**全ユーザー (他組織を含む) のカレンダーに任意の予定を差し込めた** | `all` は「そのグループのメンバー」にだけ配る (`calendar.ts`)。owner は従来どおり全体。回帰テスト `test/calendar-feed.test.ts` |
| 7 | 中 | `PATCH /api/files/order` は権限判定を「org で絞った SELECT」で行い、UPDATE はクライアントが渡した id で発行していた。組織外の id を混ぜると素通りし、他組織の添付を `done` 列へ動かせた (id は UUID なので盲打ち) | UPDATE の対象を SELECT で引けた id に限定 (`files.ts`)。回帰テスト `test/group-scope.test.ts` |
| 8 | 中 | `GET /api/surveys` の一覧が内部組織 (`orgScope`) だけで絞られ、グループ判定が無かった。旧データ (1 組織複数グループ) では同じ組織の別グループのアンケートのメタデータ (タイトル・列・件数) が読めた | 兄弟の一覧 API と同じく `activeGroupIds` で絞る (owner は全件)。回帰テスト `test/group-scope.test.ts` |

### 実測 (2026-12-06, ローカル)

- 3 件とも、修正前のコードで追加テストが落ちることを確認してから直した。
- dev サーバーで通し確認: OTP ログイン → `/api/me` は `guest`/`active` → グループ作成 (manage) →
  タスク作成 201 → `GET /api/tasks?groupId=` と `GET /api/tasks` の両方に自分のタスクだけが出る。
- `npm run typecheck` / `npm test` (41 files / 442 tests) / `npm run build` 成功。

## 一般公開前レビュー (2026-12-06, 第 3 回)

一般公開可否の判断のため、データ分離を主眼に全ルートを 4 領域 (コア CRUD / M8 新機能 /
ファイル・アンケート・外部連携 / リアルタイム・通知・グループ管理) に分けて
並行の静的監査にかけた。cookie を使う通常の API 経路は `canAccessGroup` / `activeGroupIds` /
`can()` / `orgScope` が一貫しており、IDOR・承認待ちの読み書き・旧データの兄弟グループ漏洩は
見つからなかった。問題は「権限を一度だけ検証してキャッシュする」経路 (ICS フィード・
Web Push・WebSocket・自動化) に集中した。以下を修正した。

| # | 重大度 | 問題 | 対応 |
|---|---|---|---|
| 1 | 高 | ICS フィード / Google 同期が、脱退・除外後も出席イベントの中身 (タイトル・場所・説明) を出し続けていた。`removeGroupMembership` が `attendance` を消さず、フィード側も出席を無条件で返すため | `removeGroupMembership` に出欠削除を追加。`desiredCalendarItems` は承認済み所属グループでタスク・イベントを再フィルタ (過去データにも効く読み手側の防御) |
| 2 | 中 | フィードトークンが停止・退会 (`suspended`) やメール未確認のまま有効だった (cookie を持たない経路だけ `requireUser` の状態チェックが効かない) | `feedTokenUser` が user 表を JOIN し `status=active` かつ `emailVerified` を検査 |
| 3 | 中 | 自動化 `assign_user` が承認待ち (pending) メンバーを登録でき、適用時にも再検証しなかった。脱退者がルールに残っていると、タスク作成のたびに担当行が復活しタイトル入りの通知がテナント外へ送られ続ける | `invalidAssignees` を `status=active` に限定。`applyTaskAutomations` も適用のたびに現在の active メンバーで `addedAssignees` をフィルタ |
| 4 | 中 | 共同編集 WebSocket が join 時だけ権限検証し、除外・降格・停止後もセッションが生き続けて本文の受信・編集ができた | DO が `permission` / `group` / `user` の mutation を受信したら全セッションを再検証 (所属 + アカウント状態 + 編集可否)。失効したらその場で切断 |
| 5 | 中 | `DELETE /api/me/api-tokens/:id` が id だけで削除してから所有権を確認する IDOR パターンだった (UUID 非推測なので実害は低い) | 所有権を WHERE に入れた |
| 6 | 中 | `attachments.group_id` が NULL の旧データの文書が、DO の join で全ログインユーザーに開きえた (`canAccessGroup` が null を「誰でも可」とする) | join 時に groupId が null なら owner 以外は `forbidden`。本番 D1 に該当行が無いか公開前に `SELECT count(*) FROM attachments WHERE group_id IS NULL AND deleted_at IS NULL` で確認すること |
| 7 | 低 | コメント通知の宛先 (作成者・担当者) が脱退後も届き続けていた (`tasks.createdBy` は消えない) | `filterActiveWatchers` で承認済みメンバー (または owner) かつ active なアカウントだけに通知 |
| 8 | 低 | タスクのグループ間移動で `org_id` が旧組織のまま残り、移動先で orgScope に引っかかる。残留担当も移動先メンバーか検証されない | groupId 変更時に `orgId` を移動先の組織に更新し、担当全員を移動先で `validAssignees` に通す |
| 9 | 低 | `visibleMemberIds` が pending を含み、エクスポートの members に承認待ちの名前が出た | `status=active` で絞る |
| 10 | 低 | `POST /api/groups/join` にレート制限がなく、参加要求の連打で管理者へ通知スパムが可能だった (コード空間は 32^10 ≒ 2^50 で総当たり非現実的。`groups.invite_code` の unique index は 0038 から存在) | `GUEST_RATE_LIMIT` を `join:<userId>` キーで適用 (10/分) |
| 11 | 低 | Push 購読の upsert が check-then-insert で、同一 endpoint の競合時に他人の購読行を乗っ取りえた | `onConflictDoNothing` + 再照合で他人の行なら 409 |
| 12 | 低 | `POST /api/surveys/from-tally` がレート制限の結果を捨てていた | 429 を返す |
| 13 | 低 | 添付の `position` 採番が全テナント横断の `max(position)` で、全体の件数の序数が漏れえた | グループ × 状態で採番 |

### 実測 (2026-12-06, ローカル)

- `test/data-isolation.test.ts` (新規): 自動化の pending・未所属の拒否、適用時フィルタ (通知が
  現役メンバーにだけ届く)、API トークン削除の所有権、コメント通知宛先のフィルタ。
- `test/calendar-feed.test.ts`: 停止・未確認トークンの無効化、脱退後に出欠・担当行が残っていても
  フィードに出ないこと (別グループに残所属するシナリオ) を追加。
- `test/group-join.test.ts`: 脱退で出欠も消えることを追加。
- いずれも修正前のコードで失敗することを確認してから直した (修正前のコードでは追加テスト 7 件が落ちる)。
- `npm run typecheck` / `npm test` (42 files / 450 tests) / `npm run build` はすべて成功。

### 残存リスク (受容)

- 【2026-12-31 で解消】`requireApiToken` の `?token=` フォールバックは廃止し、Authorization
  Bearer ヘッダーのみを受け付ける。ヘッダーを設定できないクライアント (iCal 購読) は
  専用の読み取り専用・失効可能なフィードトークン (パス形式・ハッシュ保存) を使う。
- Tally の apiKey は D1 に平文で保存される (アカウントごと)。暗号化は運用要件が固まってから。
- 【2026-12-31 で解消】mutation broadcast (`{entity, id, action}`) は配信範囲 (groupId / userId /
  global) を必須化し、単一ルームの全接続への一律配信を廃止。スコープ外の接続には
  メタデータも届かない。
- SELECT → 権限判定 → UPDATE が別クエリの箇所 (tasks など) は、同一リクエスト内の並行変更で
  判定後の行が動く競合が理論上残る。D1 は書き込みが実質直列で実害は限定的と判断。
- 【2026-12-21 で解消】当時の better-auth 分はアイソレート単位のメモリだった。現在は migration 0043 で D1 共有化済み。GUEST/UPLOAD/join は DO ベースのまま。

## オーナー権限の再設計 (2026-12-06)

一般ユーザーの受け入れにあたり、「owner は全グループを見られる」設計を廃止した。
owner はサービス提供者 (運営) であり、ユーザー・グループの情報は原則閲覧できない。

| # | 変更 | 対象 |
|---|---|---|
| 1 | `seesAllGroups` を削除し、owner も一覧・中身・検索・ダイジェスト・AI 検索・カレンダー・エクスポート・DO の全経路で `activeGroupIds` / `canAccessGroup` / 段階制に従う | `src/worker/groups.ts` と全 route |
| 2 | `can()` / `canManageGroup` / `effectivePermissions` から owner バイパスを削除。groupId 無しの全体操作 (全体エクスポート) は誰もできない | `src/worker/permissions.ts` |
| 3 | 監査ログとロールバックをグループスコープに: 対象グループの manage だけが閲覧・実行。owner はアカウント管理操作 (`user` / `apiToken`) のログのみ。ログ行に group_id は持たせず、読み出し時に entity から解決する (`src/worker/audit-scope.ts`) | `src/worker/routes/history.ts` |
| 4 | 参加リクエストの通知をグループの manage だけに限定 (owner への横断メタデータ送信を廃止) | `src/worker/routes/groups.ts` |
| 5 | `GET /api/admin/users` は承認待ち・停止中のアカウントだけを返す (稼働中ユーザーの情報は運営に出さない)。承認・停止・ファネルは owner 専用のまま | `src/worker/routes/admin.ts` |
| 6 | カレンダー ICS の担当ワイルドカード `owner` はグループの manage (admin) に展開する。groupId が null の旧データ (DO の文書・チェックリスト・コメント) は owner 含め誰にも開かせない | `src/worker/calendar.ts` / `room.ts` / `comments.ts` |
| 7 | 履歴 UI をグループ設定の「履歴」タブ (manage のみ) に移し、`/api/history?groupId=` で絞る | `src/client/GroupView.tsx` / `HistoryPage.tsx` |
| 8 | プライバシーポリシーに「運営者によるアクセス」を追加、利用規約の登録・コンテンツ条項を現状に合わせて改定 | `src/shared/i18n.ts` |

### 実測

- `test/owner-privacy.test.ts` (新規): owner の一覧・詳細・タスクが所属グループ限定、
  段階制のまま (manage でなければ招待コード再発行・履歴は不可)、監査ログのスコープ
  (manage は自グループ分のみ、owner は user 系のみ、一般メンバーは空)、ロールバックが
  対象グループの manage だけ成功。
- 既存テストの owner 挙動の期待値を更新 (`data-isolation` / `group-join` / `search`)。
- `npm run typecheck` / `npm test` (43 files / 455 tests) / `npm run build` はすべて成功。

### 残存リスク (受容)

- 監査ログのグループ解決は読み出し時なので、行が消えた旧ログ (削除済みグループ等) は
  誰にも見えない。ページングも「多めに取得してから絞る」ため件数が厳密ではない。
  ログ件数が増えたら `audit_logs.group_id` 列の追加を検討する。
- `organizations` 系の監査ログは 1 グループ 1 組織の対応で解決するため、旧データの
  組織 (グループが消えたもの) は解決不能として非表示になる。
- groupId が null の旧コンテンツ (attachments / tasks / comments の一部) は本番に残って
  いる場合、誰も開けなくなる。公開前に `SELECT count(*) FROM attachments WHERE group_id IS NULL AND deleted_at IS NULL` 等で確認し、必要なら `g1` へ移行する。

## CSP と Cloudflare Web Analytics (2026-12-06)

本番 (oyster.branchead.com) で `script-src` が inline script をブロックし、
`static.cloudflareinsights.com/beacon.min.js` も読み込めていなかった。

- 原因: Cloudflare Web Analytics の自動計測が HTML に inline の beacon スニペットを
  注入する。`public/_headers` は旧スニペットの hash (`sha256-5NW8…`) を固定していたため、
  beacon の更新で hash が一致しなくなり、`script-src-elem` でブロックされた。
- 対応: hash の追従はやめ、`script-src` から hash と `https://static.cloudflareinsights.com`、
  `connect-src` から `https://cloudflareinsights.com` を削除した (`script-src 'self'`)。
- 運用: ダッシュボードで Web Analytics の自動計測をオフにする。オフにしない場合、この CSP
  では beacon がブロックされる。計測を続けるなら手動設置のスニペット (外部 src) を使い、
  `script-src` に `https://static.cloudflareinsights.com` を戻す。
- `beacon.min.js` の `ERR_BLOCKED_BY_CLIENT` は閲覧者の広告ブロッカー由来で、アプリの不具合ではない。

## Google 関連機能の廃止 (2026-12-19)

Google ログイン・Google カレンダー連携 (OAuth 同期)・ICS フィードをすべて廃止し、
認証はメール OTP のみにした (`migrations/0042_remove_google.sql` で google の `account` 行と
`calendar_connections` / `calendar_feed_tokens` を削除)。

これに伴い、上のレビューで指摘・修正したカレンダー同期 / ICS フィード由来のリスク
(追加レビュー #6、一般公開前レビュー #1・#2、オーナー権限の再設計 #6 の ICS 関連部分) は、
対象の機能ごと消滅した。リンクのファビコンも Google の favicon サービス (`google.com/s2/favicons`)
から各サイトの `/favicon.ico` 直接取得に変え、外部サービスへのドメイン送信を無くした。

## 認証基盤の強化 (2026-12-21)

ログインインターフェイスから OTP・セッション・D1 保存・認可までを通しで見直した。上のレビューにある
認証関連の「残存リスク」のうち、レート制限とメール送信失敗の記述はこの節で置き換える。

| 問題 | 対応 | 回帰確認 |
|---|---|---|
| better-auth のレート制限が isolate 内メモリで、分散 IP では宛先単位の制限もなかった | `migrations/0043_auth_rate_limits.sql` を追加し、D1 の atomic な更新で IP + path と正規化した宛先を制限。送信 5 回 / 5 分、照合 10 回 / 5 分。超過後の窓は延長せず、カウンタは上限 + 1 で止める | `test/auth-rate-limit.test.ts`、`test/auth-http.test.ts` で分散 IP の 429 と同時更新を確認 |
| OTP の保存形式と期限行の retention を明示していなかった | `storeOTP: "encrypted"`、5 分、誤照合 3 回を明示。毎時の cleanup で expired session / verification と 24 時間更新のない rate-limit 行を削除 | 保存値が平文・無塩 SHA-256 でないことと retention をテスト |
| guest と owner のメール衝突、停止 guest、メール変更の認可・宛先制限が弱かった | 衝突は fail closed。共有 guest は active かつメール確認済みのときだけセッションを発行。メール変更は active かつ共有 guest 以外に限定し、現在と新規の両方の OTP と、新規宛先の送信 / 照合レート制限を必須化。制限キーは用途とユーザー ID で分離 | 衝突時は user を作らず、停止 guest はセッションを増やさず、guest は 403、分散 IP の新規宛先 6 回目は 429、片方だけの OTP は拒否 |
| Resend の拒否や本番のメール未設定を成功応答にしうる | 送信失敗を 502 `otp_email_send_failed` へ伝搬。開発用 OTP ログは loopback の http だけに限定 | Resend 500 と未設定を 502 として確認 |
| 未使用の auth API、制限を迂回する長いメールアドレス、大きな JSON body が露出していた | 画面が使う route だけを allowlist 公開。有効化していない汎用確認メールリンクは廃止し、旧未確認アカウントも OTP の `verify-email` に統一。正規化できないメールアドレスは 400。body は 4 KiB・JSON のみで、Content-Length が無くても streaming reader の途中で打ち切る。`get-session` は GET のみ、sign-out は空 body を許して同じ上限を適用 | 未使用 API は 404、長いメールアドレスは送信 0 件のまま 400、chunked body / type / normalize のテストを追加 |
| 退会後も未使用 OTP が残り、旧コードで同じメールアドレスを再登録できた | 退会時の batch で sign-in / email-verification / forget-password / change-email の verification 行も lowercase の identifier で削除 | 大文字小文字が混在した旧データで未使用 OTP を発行して退会し、行が 0 件・旧コードが 400・再登録されないことを確認 |
| 認証エラーと前ユーザーの cache を混ぜうる | 誤り・期限切れ・ロック・429・送信失敗・通信失敗を分類。401 と認証切り替えで GET cache を破棄。ログインでは古い招待 cookie を消す | `test/auth-error.test.ts` とクライアントの型検査 |

受容事項: `/login` の OTP sign-in から未登録アドレスのアカウントを作れる既存仕様は、
`docs/auth-group-redesign-plan.md` で v1 の許容事項として明示されている。招待コード cookie を載せて
グループ参加へ進めるのは `/signup` だけに限定する。厳密な登録画面分離は別途、メール列挙耐性を含めて設計する。

`npm run typecheck`、`npm test` (48 files / 462 tests)、`npm run build` は成功。Fresh DB のテストは
`migrations/` を 0043 まで適用する。既存のローカル D1 への `npm run db:migrate` は、その前の既存
`0035_org_scope.sql` が `tasks.org_id` の NOT NULL 制約で停止したため、`.wrangler` を削除せず未適用のまま残した。
既存ローカルデータへの適用には別途データ修復が必要。本番 D1 への migration と deploy はここでは実行しない。
中央 SSO / Cloudflare Access / OIDC のハイブリッド構成は
[`../branchead/series/AUTH-HYBRID-PROPOSAL.md`](../branchead/series/AUTH-HYBRID-PROPOSAL.md) の設計提案であり、実装済みの基盤ではない。
