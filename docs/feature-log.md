# 機能ログ

機能の追加・変更を日付順に記録する。

---

## 2026-12-25 — Issue #53: 公開ページの言語判定とログイン後のタイトル/ヘッダーの統一

- **機能概要**: ログイン前の公開ページは、ブラウザ言語が日本語 (`navigator.language` が `ja` 系) なら日本語、それ以外は英語で表示する動作を確認・明示した。保存済みの言語設定 (localStorage / マイ設定の `locale`) がある場合はそちらを優先する。あわせて、ログイン後の画面は日本語のみという設計に揃え、ページタイトル (`document.title`) とヘッダー項目 (検索 / 使い方 / 通知など) が英語のまま残るねじれを解消した。
- **変更箇所**: `src/shared/i18n.ts` に初期ロケール解決 `resolveInitialLocale` (保存設定 > ブラウザ言語) とシェル用ロケール `appShellLocale` (ログイン後は常に ja) を追加し、`src/client/i18n.tsx` と `src/client/App.tsx` から利用する。言語判定ロジックのテストを `test/i18n.test.ts` に追加。
- **利用理由への効果**: 日本語環境のチームが導入判断のためにログイン前の概要・料金・ガイドページを開いたとき、英語表示から「日本語対応していない」と誤解して離脱するのを防ぐ。英語を選んでいるユーザーの表示は変わらない。

---

## 2026-12-26 — Issue #59: /home が全て 0 件のときに次の一手への CTA カードを表示

- **機能概要**: ログイン後の /home で、参加グループのタスクが 1 件もない全て 0 件の状態のとき、次の一手を 1 つ明確に示す CTA カードを統計タイルの直下に表示する。グループ未参加なら「グループを作成する」(グループタブの作成・招待コード参加の既存導線へ)、グループ参加済みなら「最初のタスクを作成」(そのグループのボードの既存導線へ)。タスクが 1 件でもあれば従来どおり CTA は出さない。
- **変更箇所**: `src/client/HomeHub.tsx` の `HomeDashboard` に `NextStepCard` を追加し、読み込み完了かつ取得エラーなしで `tasks.length === 0` のときだけ描画する。新しい API やスキーマ変更はなく、既存のグループ作成・招待・タスク追加の導線へのリンクのみ。認証・権限まわりのコードには未変更。
- **利用理由への効果**: 新規登録直後の「すべて 0」のホームで行き止まりにならず、最初の 1 件 (グループ作成・メンバー招待・最初のタスク) に迷わず進める。

---

## 2026-12-26 — Issue #56: 議事録からの決定事項・タスク候補の AI 抽出

- **機能概要**: 議事録の詳細画面に「AIで抽出」を追加し、`POST /api/logs/minutes/:id/extract` が議事録本文から決定事項とタスクの候補を抽出して返す。LLM (Workers AI clef-flash) は行の分類 (決定かタスクか) だけを担い、期限日・担当者の特定は `src/shared/minute-extract.ts` の純粋関数が行の文字列から決定的に行う。抽出結果は登録されず候補一覧のダイアログに表示され、人が確認・取捨選択してから既存の決定事項/タスク登録に進む。LLM が使えない場合やユーザーが AI 利用を無効にしている場合はキーワード一致のフォールバック候補を返す (`source: "keyword"`)。
- **変更箇所**: `src/worker/routes/logs.ts` に抽出エンドポイントを追加し、権限キー `minute.extract` を `src/shared/permissions.ts` に追加 (edit 段階以上に付与、閲覧のみのメンバーと他グループには 403/404)。LLM 呼び出しは `src/worker/ai/extract.ts` (新規) と `src/worker/ai/clef.ts` の `runClef` を export 化して実現し、候補整形の純粋関数は `src/shared/minute-extract.ts` (新規)、ダイアログ UI は `src/client/LogsPage.tsx`。テストは `test/minute-extract.test.ts` (純粋関数) と `test/minute-extract-api.test.ts` (権限・LLM モック) に追加。
- **利用理由への効果**: 手書きの議事録から決定事項とタスクを起こす手間が減り、「議事録を残すだけでタスク化まで進む」体験が導入理由の「会議の成果を次につなげる」に直結する。抽出は必ず人の確認を挟むため、AI の誤抽出がそのまま登録されるリスクを抑えつつ時短できる。

---

## 2026-12-26 — Issue #63・#60・#54 残件・#64 とスクリーンショット指摘への UI 改善

- **機能概要**: (1) /home の「自分のタスク」の各行をボタン化し、クリックでそのタスクのグループのボード (`/groups/:groupId?task=:id`) をタスク詳細ダイアログ付きで開くようにした (行末に Chevron を追加)。あわせて NextStepCard にグループの価値を 1 文で説明する一文を追加した。(2) /docs はログイン後はアプリシェルと同じく日本語 (`appShellLocale`) で統一し、モバイルで消えるデスクトップ目次を横スクロールのチップ列で代替した。(3) タスク詳細ダイアログの「依存先のタスク」セレクトが未選択でもプレースホルダ「選択してください」を表示するようにした (スクリーンショット指摘: ダーク表示でセレクトがグレー一色に見えた件)。ダーク/ライト両方のコントラストは theme の試算で本文 AA を満たすことを確認済み (ダーク約 4.5:1、ライト約 16:1)。 (4) 入力欄でキーボードフォーカス時にグローバルの `:focus-visible` 輪郭と MUI の notchedOutline が二重に出る問題 (スクリーンショット指摘: プロフィール名前欄の二重フォーカス枠) を解消し、フォーカスの指標を MuiOutlinedInput の 2px primary 色の枠に一本化した。
- **変更箇所**: `src/client/HomeHub.tsx` (タスク行の button 化と遷移・Chevron・NextStepCard の説明文)、`src/client/DocsPage.tsx` (appShellLocale によるログイン後 ja 化・モバイル用目次チップ)、`src/client/Board.tsx` の `TaskDependencies` (select に displayEmpty と renderValue で「選択してください」を表示)、`src/client/theme.ts` (`.MuiInputBase-root :focus-visible` の輪郭を無効化し、`&.Mui-focused` の notchedOutline を 2px primary 色に変更)。認証・権限まわりのコードと `src/client/liquid-glass/` には未変更。新規依存・スキーマ変更なし。
- **利用理由への効果**: /home に居ながらタスクの詳細へ一発で飛べるため、「いま何をすべきか」から「そのタスクの文脈」への遷移が減り、見落としが減る。ログイン後の /docs が日本語で統一され、モバイルでも目的のセクションに迷わず届く。依存先セレクトにプレースホルダが出ることで「未選択なのか空なのか」が一目でわかり、二重フォーカス枠が消えることで入力中の視線のノイズが減る。

---

## 2026-12-27 — Issue #66・#67・#69・#70: 使い方文言の平易化、規約導線、決定事項削除、モバイル表示対策

- **機能概要**: (1) #66: /docs の利用者向け文言を内部用語 (環境変数名・API パス・権限キー・内部ステータス語) の混入がない平易な日本語に整え、`test/docs-internal-terms.test.ts` で docs.* 文言への内部情報混入を検出パターン限定で再発防止テストとして固定した。(2) #67: ログイン画面・登録画面の下部とアカウントメニューに、利用規約 (/terms) とプライバシーポリシー (/privacy) への導線を追加した。(3) #69: 決定事項の削除を「管理できるメンバー (manage) のみ」に明記し、`DELETE /api/decisions/:id` の認可 (権限キーによる 403) と監査ログ記録を `test/decision-delete.test.ts` で結合テスト化した。削除後も履歴から復元できることを確認ダイアログの文言に明示済み。(4) #70: モバイルでボタンラベルが 1 文字ずつ縦に折り返される問題と、タブ名が折り返されて切れる問題を対策した (ボタン/タブに `whiteSpace: nowrap`、タブ列を横スクロール化)。
- **変更箇所**: `src/shared/i18n.ts` (docs.* の利用者向け文言化) と `test/docs-internal-terms.test.ts` (新規)、`src/client/LoginPage.tsx`・`src/client/SignupPage.tsx` (規約・プライバシー導線)、`src/client/App.tsx` (アカウントメニューへの規約・プライバシー項目)、`src/shared/docs.ts` (decisions-logs セクションのポイント数調整)、`test/decision-delete.test.ts` (新規)、`src/client/theme.ts` (ボタン/タブの nowrap) と `src/client/glass.css` (タブ列の横スクロール)。認証・権限まわりの本体コードと `src/client/liquid-glass/` には未変更。新規依存・スキーマ変更なし。
- **利用理由への効果**: /docs を読む見込み利用者が内部実装の匂いではなく製品の言葉で判断でき、登録前に規約・プライバシーへ届けることで安心してアカウントを作れる。決定事項は管理メンバーだけが削除でき、誤操作しても履歴から戻せることが明示される。モバイルでもボタン名・タブ名が読める形で表示され、操作の見落としが減る。

---

## 2026-12-27 — Issue #72・#73・#74・#54・#63: 公開トップ是正、ErrorBoundary、PWA 対応、空状態の価値文、タスク行のグループ名

- **機能概要**: (1) #72: ログイン前トップページのデモが現実離れしていたのを是正した。架空の英語名・固定日付・Notion 外部リンクを、日本語の担当者名・相対的な日付 ("今週土曜" など)・アプリ内で完結する議事録 (決定事項/タスクのチップ表示) に置き換え、アンケートのデモセクションを追加した。(2) #73: React ツリー全体を `src/client/ErrorBoundary.tsx` (新規) で囲み、レンダリング例外時にクラッシュ画面の代わりに「再読み込み」導線のあるエラー画面を表示するようにした。(3) #74: PWA 対応として `public/manifest.webmanifest` とアイコン (`public/icon-192.png`・`public/icon-512.png`) を追加し、`index.html` に manifest と theme-color のメタタグを挿入した。(4) #54 残件: 決定事項 / イベント / ファイル / 議事録の「〜はまだありません」だけの空状態に、その機能で何が嬉しいかの一文を添えた (権限に関わらず読める中立文言で、作成を促す表現にはしていない)。既に説明がある画面は未変更。(5) #63 残件: /home の「自分のタスク」各行に所属グループ名を小さく表示。既取得のグループ一覧から引くだけで新しい API はなく、グループが引けない場合は非表示。クリックでボードへ遷移する挙動は維持し、モバイル幅でも caption 1 行の追加なので折り返しで崩れない。
- **変更箇所**: `src/client/HomePage.tsx`・`src/client/PreviewPage.tsx`・`src/client/preview.ts`・`src/shared/i18n.ts` (#72 デモ刷新)、`src/client/ErrorBoundary.tsx` (新規) と `src/client/main.tsx` (#73)、`public/manifest.webmanifest`・`public/icon-192.png`・`public/icon-512.png` (新規) と `index.html` (#74)、`src/client/DecisionsPage.tsx`・`src/client/EventsPage.tsx`・`src/client/FilesPage.tsx`・`src/client/LogsPage.tsx` (#54 空状態)、`src/client/HomeHub.tsx` (#63 タスク行のグループ名)、`public/sitemap.xml` (lastmod 更新)。認証・権限まわりのコードと `src/client/liquid-glass/` には未変更。新規依存・スキーマ変更なし。規約・プライバシー・料金の文面は未変更。
- **利用理由への効果**: トップページのデモが「自分たちのチームでもこう見える」と想像できる具体例になり、導入判断の手応えが増す。アプリが予期せぬエラーで真っ白になる事故を減らし、インストール可能な PWA としてスマホのホーム画面からも開けるようになる。空の画面でも「ここに何を残せるか」が伝わることで、初回利用時の迷いが減る。ホームのタスク行にグループ名が添うことで、複数グループにまたがるタスクでも「どのグループの話か」が一目でわかる。

---

## 2026-12-27 — Issue #57: カレンダー購読 (iCal) フィード

- **機能概要**: 各ユーザーが自分の予定を iCal (RFC 5545) 形式の購読 URL で外部カレンダー (Google カレンダーなど) に取り込める機能を追加した。管理 API はログイン必須の自分の分のみで、発行 (POST) は平文トークンを一度だけ返し DB には SHA-256 ハッシュのみ保存、再生成すると旧 URL は 404 になり、無効化 (DELETE) で購読自体が止まる。フィード本体は認証不要だが、照合失敗は存在有無を漏らさないよう一律 404 で、返すのは自分が参加中 (active) のグループの未削除イベント (過去 30 日〜未来 1 年、最大 500 件) だけ。連携タブに「カレンダー購読（iCal）」セクションを追加し、状態表示 (未発行/発行済み+発行日)・発行/再生成・無効化 (確認ダイアログ) を実装。購読 URL は発行直後のみ表示・コピーでき、再表示不可・URL を知る人は予定を見られる旨・再生成で旧 URL が無効になる旨を明記した。iCal の UID ドメインは新サービス名の @oyster.branchead.com とした。あわせて /docs にアンケート分析の節と iCal 購読手順を追記した。
- **変更箇所**: サーバー側 (未コミットの先行実装) は `src/worker/routes/calendar-feed.ts` (新規)・`src/worker/index.ts` (マウントとアカウント削除時のトークン削除)・`src/worker/db/schema.ts`・`migrations/0044_calendar_feed_token_hash.sql`・`src/worker/tokens.ts`、純粋関数は `src/shared/ical.ts` (新規)、テストは `test/calendar-feed.test.ts` (新規)。UI は `src/client/integrations/CalendarFeedCard.tsx` (新規) と `src/client/IntegrationsPage.tsx` (セクション追加)。ガイドは `src/shared/docs.ts` (アンケート節追加・連携節の追記) と `src/shared/i18n.ts` (docs.survey.* / docs.integrations.p4-p5 の ja/en)。`docs/feature-log.md` に本エントリを追記。`src/client/liquid-glass/` には未変更。新規依存なし。規約・プライバシー・料金の文面は未変更。
- **利用理由への効果**: チームの予定を普段使いのカレンダーアプリからも確認できるようになり、「Oyster を開かないと予定が見えない」不便が減る。購読 URL はハッシュ保存・一度きりの表示・一律 404 で漏えいリスクを抑えつつ、URL を知る人だけが見られる仕組みを明示することで安心して共有できる。ガイドにアンケート分析と購読手順が加わることで、ログイン前の検討者にも機能の全体像が伝わる。

---

## 2026-12-27 — ルート遅延読み込みによる初期バンドル削減

- **機能概要**: ルート単位のページコンポーネント (Docs / GroupView / HomeHub / Legal / Login / Signup / Preview / Pricing) を `React.lazy` + 動的 `import()` で遅延読み込みにし、初期バンドルには公開トップ (`HomePage`) とアプリシェルだけを残すようにした。初期エントリ (`dist/client/assets/index-*.js`) は gzip 約 538kB → 約 131kB (410.75kB raw / gzip 130.71kB) に縮小。遅延チャンクの読み込み中は既存の `Loading` を Suspense フォールバックに表示し、チャンク取得失敗時は `main.tsx` の `ErrorBoundary` が復旧画面を表示する。
- **変更箇所**: `src/client/App.tsx` (各ページの lazy 化と `LazyPage` / Suspense の導入。公開トップの `HomePage` は初期バンドルに残置)。認証・権限まわりのコードと `src/client/liquid-glass/`、サーバー側は未変更。新規依存なし。`docs/feature-log.md` に本エントリを追記。
- **利用理由への効果**: 初回表示に必要な転送量が約 4 分の 1 になり、公開トップを開くまでの待ち時間とモバイル回線の負担が減る。ログイン前の検討者が最初に触るトップページが軽いことが、第一印象と離脱率の改善につながる。
---

## 2026-12-27 — Issue #79: 1人だけのグループの招待コードを既定でマスク表示

- **機能概要**: グループ画面の「このグループはあなた 1 人です」バナーで、招待コードを既定でマスク表示 (••••••••) するようにした。「表示」ボタンで明示的に開いたときだけ平文表示し、「隠す」で再度マスクできる (表示/非表示トグル)。コピーボタンはマスク中でも従来どおり実際の招待コードをコピーする。設定＞メンバーの招待コード表示・再発行、承認制、認可・API・データ形式は一切変更していない。
- **変更箇所**: `src/client/GroupView.tsx` の 1 人バナー部分のみ (マスク表示ロジックと表示/非表示トグルの追加)。新規 API・スキーマ変更・依存追加なし。他の画面 (設定＞メンバー等) の招待コード表示は未変更。
- **利用理由への効果**: 画面共有やスクリーンショットに招待コードが写り込む露出面が減り、日常業務の画面を安心して開ける落ち着きと安全性が上がる。

---

## 2026-12-27 — 自由登録化、決定事項削除の作成者許可、可変式コスト上限、唯一管理者の退会は現行維持

- **機能概要**: (a) ユーザー登録を自由登録に戻した (「先着 5 組織」の表示を撤廃。登録制限のコードは元々なく表示のみだったため、表示撤廃のみで制限そのものは変わらない)。(b) 決定事項の削除を「edit 段階以上の作成者本人と manage」に許可した (view 段階の作成者と非メンバーは不可)。削除時の監査ログ記録は維持し、UI の削除ボタンも同じ条件で表示する。(c) 濫用・外部コストの上限を環境変数で可変にした。6 設定 (AI リクエスト ユーザーごと 100/日・全体 1000/日、OTP メール全体 300/日、アップロード 250MB/ユーザー/日、グループ作成 20、ダイジェストテスト送信 5/ユーザー/日) で、超過時は AI がキーワード等のフォールバックに切替、それ以外 (OTP/アップロード/グループ作成/ダイジェストテスト) は 429。設定方法は README と docs/deploy.md の「コスト上限」節に記載。(d) 唯一管理者 (manage) の退会については特別扱いを入れず現行維持とした。グループ退出では最後の manage を 409 `last_manager` で止めるが、アカウント削除 `DELETE /api/me` には最後の管理者チェックがなく owner 以外は削除でき、所属も消えるため管理者不在のグループが残りうる。判断「無し」により変更せず記録のみ。
- **変更箇所**: (a) `src/client/SignupPage.tsx` 等の先着表示文言の撤廃。(b) `src/worker/routes/decisions.ts` (DELETE の認可を作成者本人 or manage に変更) と `src/client/DecisionsPage.tsx` (ボタン表示条件)、監査ログは `src/worker/routes/decisions.ts`・`src/worker/routes/logs.ts` で維持、テストは `test/decision-delete.test.ts`。(c) `src/worker/cost-limits.ts` (新規: 6 上限の解決と D1 rateLimit テーブルへの固定窓記録)、`src/worker/auth-rate-limit.ts`・`src/worker/routes/files.ts`・`src/worker/routes/groups.ts`・`src/worker/routes/digest.ts`・`src/worker/routes/go-with-me.ts`・`src/worker/routes/labels.ts`・`src/worker/routes/logs.ts` (各箇所での検査)、`wrangler.jsonc` (既定値の vars)、`.dev.vars.example`、`worker-configuration.d.ts` 再生成、テストは `test/cost-limits.test.ts` (新規)。文書は `README.md` と `docs/deploy.md` に「コスト上限」節。`src/client/liquid-glass/` と legal.* は未変更。新規依存・スキーマ変更なし (rateLimit テーブルを流用)。
- **利用理由への効果**: (a) 登録の心理的ハードルが下がり、検討者がすぐ試せる。(b) 自分が作った決定事項を自分で取り消せるようになり、誤登録時の管理者依存が減る。監査ログは残るため透明性は保たれる。(c) 外部コストと濫用を運用方針に合わせて制御でき、AI はフォールバックで機能を継続しつつ他は 429 で明確に止まる。設定は環境変数で一元管理でき、ミス設定は既定値に落ちて上限が無効化されることがない。(d) 唯一管理者の退会をどう扱うかの判断を「現行維持・記録のみ」として明示したことで、後から仕様を確認する際の根拠が残る。

---

## 2026-12-27 — トラッキング Cookie 廃止と退会時データ削除選択に伴う規約・プライバシーポリシー改定

- **機能概要**: (1) トラッキング Cookie (`oclabo_anon`) を廃止し、利用状況の集計は Cookie・識別子なしの集計のみで行う方針を規約・プライバシーポリシーに明記した。必須 Cookie はセッションと招待保持のみとした。(2) 退会 (アカウント削除) 時に dataDeletion の 3 選択 (keep / delete_own / delete_groups) を選べる実装に合わせ、自己退会 (設定画面・メール確認)・3 選択肢の内容・アカウントの匿名化・監査ログは完全性のため残ること・keep では作成物がグループに残ることをプライバシーポリシーに明記した。(3) プライバシーポリシーに AI 送信の開示 (手動操作時のみ Cloudflare Workers AI @cf/cloudflare/clef-flash へ送信、ラベル提案=ファイル名+本文先頭2000字、AI検索=クエリ+本文チャンク、議事録抽出=タイトル/日付/本文一部、自動送信なし、個人設定でオフ可、運営者設定の外部 AI への送信の可能性)、収集情報の追加 (IPアドレス、プッシュ購読情報、カレンダーフィードトークン、集計イベント件数)、委託先の列挙 (Cloudflare / Resend / Web Push ブラウザ提供元) と「第三者提供しない」文面の整合、保存期間の具体値 (セッション30日、OTP5分、検索キャッシュ24時間、ファネル識別子30日で匿名化、コンテンツは削除まで、監査ログは必要な期間)、問い合わせ先 branchead@zohomail.jp を追記した。(4) 利用規約に無料β (2027年12月末まで全機能無料) と将来の有料化・変更の可能性、サービス終了時のエクスポート範囲 (タスク/決定/イベント/議事録のみ、ファイル対象外) を追記し、準拠法を日本法とする第9条を新設した。管轄裁判所・運営者名/住所は未確定のため記載していない。
- **変更箇所**: `src/shared/i18n.ts` (legal.terms.s5b/s8h/s8b 追記、legal.privacy.s0b/s3b/s4b/s5b/s6b/s8b の ja/en 文面更新)、`src/client/LegalPage.tsx` (terms/privacy の制定日を 2026-12-27 に更新、terms に第9条セクション追加)、`docs/feature-log.md` (本エントリ)。文言のみの変更で、認証・権限・スキーマ・`src/client/liquid-glass/` には未変更。新規依存なし。
- **利用理由への効果**: プライバシー実態 (Cookieなし集計、AI送信の範囲、退会時の選択肢、保存期間、委託先) と規約 (無料βの範囲、終了時のエクスポート範囲、準拠法) が文面と一致することで、導入検討者が安心して同意でき、後からの説明責任も果たせる。

---

## 2026-12-27 — 公開トップへの Google AdSense 手動広告枠 (最大 2 枠・PR フォールバック付き)

- **機能概要**: 未ログインの公開トップ (`/`) にだけ手動配置の広告枠を最大 2 枠 (ヒーロー直後の `home-1`、フッター手前の `home-2`) 表示する。ログイン後の業務画面およびログイン/新規登録/エラー画面では `{!authenticated && ...}` で枠自体を描画しない。自動広告・アンカー・全画面広告は一切使わない。枠の直上には小さく「広告」とだけ表示し (ステマ規制対応)、設定未済/不正時は自社 PR 枠 (cycload.branchead.com / jouhou.branchead.com / branchead.com) に「PR」表示でフォールバックし AdSense スクリプトを読み込まない。設定はビルド時環境変数 `VITE_ADSENSE_PUBLISHER_ID` / `VITE_ADSENSE_SLOT_HOME_1` / `VITE_ADSENSE_SLOT_HOME_2` で行い、形式検証 (publisher ID は `ca-pub-`+16 桁数字、slot ID は数字のみ) は `src/shared/adsense.ts` の純粋関数で行う (publisher 無効なら全枠 PR、slot のみ無効ならその枠だけ PR)。枠の高さは `min-height` で事前予約して CLS を防止し、ダークモードはテーマ CSS 変数に連動。`adsbygoogle.js` は IntersectionObserver (rootMargin 600px) で画面に近づいてから 1 回だけ読み込み (2 枠でもスクリプト 1 本)、読み込み失敗時も例外を握りつぶして枠は予約高さのまま。プライバシーポリシーに新設の「10. 広告 (Google AdSense)」節 (第三者 Cookie・パーソナライズド広告・無効化方法 https://adssettings.google.com と https://policies.google.com/technologies/ads を ja/en で明記) を追加し、「6. Cookie」節は「本サービス自身は広告目的 Cookie を使わない」と修正して整合させた。CSP (`public/_headers`) は変更なし: 本アプリは全パス同一ドキュメントの SPA で、パス別に `/` だけ緩めるとログイン済みが `/` を直開きしたセッションの業務画面まで緩い CSP になるため分離できず、また AdSense は script-src 以外 (frame-src・img-src 等) の広い許可も要するため「業務画面の厳格さ最優先・広い許可禁止」に従い不変とし、必要な CSP 変更と理由は `docs/adsense.md` に記録 (現状は CSP により広告スクリプトがブロックされ枠は空欄のまま)。ads.txt はダミー禁止で、実 publisher ID 発行後に `public/ads.txt` へ実 ID 1 行を置く手順を `docs/adsense.md` に記載 (申込→審査→ID取得→環境変数→ads.txt、自動広告 OFF、カテゴリブロックの手順も同ドキュメント)。
- **変更箇所**: `src/client/AdSlot.tsx` (新規)、`src/shared/adsense.ts` (新規)、`src/client/vite-env.d.ts` (新規)、`.env.example` (新規)、`src/client/HomePage.tsx` (AdSlot 2 枠の配置と import)、`src/shared/i18n.ts` (ads.* ラベル 4 キー、legal.privacy.s4b への広告追記、s5b の表現修正、s9h/s9b「10. 広告」新設の ja/en)、`src/client/LegalPage.tsx` (privacy に s9 追加)、`test/adsense.test.ts` (新規: parsePublisherId/parseSlotId/resolveAdSlots/adSenseScriptUrl/PR_LINKS のテスト)、`docs/adsense.md` (新規)、`docs/feature-log.md` (本エントリ)。`public/_headers` は未変更。新規依存・スキーマ変更なし。
- **利用理由への効果**: 未ログインの検討者にだけ自然な位置 (登録導線の直下とページ末尾) で広告を出せるようになり、運営コストを広告収益で賄える見通しが立つ。未設定時は自社 PR 枠になるため、審査前や設定ミスでも壊れた広告枠や空白が出ず、ステマ規制に沿った「広告」/「PR」表記で透明性を保てる。ログイン後の業務画面には一切出ないことと CSP を緩めないことで、日常業務の安全性とプライバシー実態と文面の一致 (第三者 Cookie・無効化方法の明記) が維持される。

---

## 2026-12-27 — ユーザー決定の反映: ラベリング以外の AI を既定オフ、退会は 2 択、訪問計測の IP 日次ハッシュ化

- **機能概要**: (1) AI の既定を機能ごとに分けた。ラベリング (`ai_enabled`) は既定オンで現行維持とし、AI検索 (go-with-me の clef スコアリング) と議事録抽出 (LLM) は新設の `ai_features_enabled` (既定オフ、明示オプトイン) で制御する。既存ユーザーも含め全員いったんオフになり、マイ設定でオンにしたユーザーだけが AI検索・議事録抽出を使える (オフのユーザーは API を直接叩いても clef/LLM は呼ばれず、キーワード検索・キーワード抽出にフォールバックする)。マイ設定には「ラベリングでAIを使う」(既定オン) と「AI検索・議事録抽出を使う」(既定オフ) の 2 スイッチを併設した。(2) 退会 (アカウント削除) のデータ削除を 2 択 (keep / delete_own) に絞った。グループごと消す `delete_groups` モードとその追加確認 `confirmGroups` は廃止し、旧仕様のリクエストは検証で拒否される。delete_own は自分の作成物 (コメントと、自分のコメントへのリアクションに加え他人のコメントへの自分のリアクションも含む) を全所属グループから消し、他人の作成物と共有グループ自体は消えない。唯一メンバーのグループだけはグループごと削除する。監査ログは削除しない。(3) 訪問計測 (site_visit) の重複排除をトラッキング Cookie なしの IP 日次 HMAC ハッシュで行う。CF-Connecting-IP のみを信用し (X-Forwarded-For 等は使わない)、`BETTER_AUTH_SECRET` を鍵に `funnel:site_visit:ip:v1|JST日付|IP` を HMAC-SHA-256 化した値を `funnel_events.subject_id` に入れ、(event_key, subject_id) の一意制約で同一 IP・同一日 (JST) は 1 回だけ数える。日付が変わるとハッシュも変わるため日をまたいだ追跡はできず、生 IP は保存されない。IP が取れない場合は記録しない (水増し防止優先)。既存の `oclabo_anon` Cookie は見つけ次第失効させる。プライバシーポリシー (6. Cookie と類似技術 / 7. 保存期間と削除) の文面も実態に合わせて改定した。(4) 運営者 (owner) の表示は追加しない (現行維持)。
- **変更箇所**: (1) `migrations/0045_ai_features_enabled.sql` (新規: `user.ai_features_enabled INTEGER NOT NULL DEFAULT 0`)、`src/worker/db/schema.ts`、`src/worker/auth.ts` (better-auth additionalFields、既定 false)、`src/worker/middleware.ts` (セッション既定値)、`src/shared/tasks.ts` (`SessionUser`)、`src/worker/validation.ts` (`meSettingsInput`)、`src/worker/index.ts` (`PATCH/DELETE /api/me`)、`src/worker/ai/search.ts`・`src/worker/ai/extract.ts`・`src/worker/routes/go-with-me.ts`・`src/worker/routes/logs.ts` (ゲートとコスト上限消費を `aiFeaturesEnabled` に)、クライアントは `App.tsx`・`GroupView.tsx`・`GoWithMePage.tsx`・`LogsPage.tsx`・`PersonalSettingsPage.tsx` (2 スイッチ UI、抽出ボタンの無効化とツールチップ)、テストは `test/session-user-defaults.test.ts`・`test/go-with-me-ai.test.ts` (新規) と既存テストの調整。(2) `src/worker/validation.ts` (`WITHDRAWAL_MODES` から `delete_groups` と `confirmGroups` を削除)、`src/worker/index.ts` (追加確認チェック削除)、`src/worker/withdrawal.ts` (`soleManagerGroupIds` 削除、グループ全体削除は唯一メンバーのみ、リアクション削除範囲拡大)、`src/client/PersonalSettingsPage.tsx` (3 択→2 択、確認チェックボックス削除)、`src/shared/i18n.ts` (withdraw.* と legal.privacy.* の文面)、テストは `test/withdrawal.test.ts` (旧モード拒否の結合テスト含む)。 (3) `src/worker/funnel.ts` (新規 `dailySiteVisitSubjectId`: JST 日付入り HMAC-SHA-256、ドメイン分離 prefix 付き)、`src/worker/routes/funnel.ts` (CF-Connecting-IP のみ使用、IP 無しは記録しない)、`src/worker/db/schema.ts` (コメント)、`src/shared/i18n.ts` (legal.privacy.s5b/s6b)、テストは `test/funnel-site-visit.test.ts` (日次ハッシュの重複排除・日またぎ再カウント・生 IP 不保存)。`src/client/liquid-glass/` は未変更。新規依存なし。(4) 変更なし。
- **利用理由への効果**: (1) AI がいきなり本文を外部に送る機能が既定で動かなくなるため、導入検討者がプライバシー面で安心して試せ、使いたい人だけが明示的にオンにする形になる。ラベリングは従来どおり既定オンで、既存のラベル提案の体験は変わらない。(2) 退会時に「他人のデータまで消える」選択肢がなくなるため、退会の意思決定が怖くなくなり、誤って共有グループを消す事故も起きない。監査ログが残ることで透明性は保たれる。(3) トラッキング Cookie なしで訪問の水増しだけを防げるため、プライバシーポリシーの「トラッキングなし」の約束と実態が一致し、生 IP を保存しないことで漏えい時のリスクも小さい。日次ハッシュなので日をまたいだ個人追跡はできない。
---

## 2026-12-28 — Issue #63 残件: groupId の無いタスク行を非クリックに戻す

- **機能概要**: /home の「自分のタスク」各行のボタン化・ボードのタスク詳細への遷移・所属グループ名の表示は、既に 2026-12-26 / 2026-12-27 のエントリで main に実装済みであり、今回はその残件修正のみを行った。groupId を持たないタスク (型上 null の場合) の行はボタン化せず非クリックのままとし、ポインタカーソル・hover / focus-visible 効果・行末の Chevron も出さない。groupId を持つタスク行のボタン化・遷移 (`/groups/<groupId>?task=<taskId>` の既存ディープリンク)・グループ名表示の挙動は維持する。
- **変更箇所**: `src/client/HomeHub.tsx` の `HomeDashboard`「自分のタスク」一覧における groupId 有無の分岐のみ。新しい API・ルート・スキーマはなく、認証・権限まわりのコード (`src/worker`・`src/shared/permissions.ts`) と `src/client/liquid-glass/` には未変更。新規依存なし。UI 文言の追加・変更なし (ログイン後画面は AGENTS.md の方針どおり日本語のみで統一)。
- **利用理由への効果**: 押せない行が押せるように見える誤解をなくし、ホームの導線の信頼性を保つ。ボタンとして機能する行だけがボタンらしく見えることで、ユーザーは実際に遷移できる行を迷わず選べる。

---

## 2026-12-28 — 角ばったデザインへの変更: 角丸スケールの統一 (面 8px / 操作 6px / 小 4px)

- **機能概要**: UI 全体の角丸を「丸 (999px)」優先から角ばった3段階スケールに変えた。面 (カード・パネル・ダイアログ・一覧の行) は `surface` 8px、操作要素 (ボタン・チップ・タブ・入力・バッジ・カレンダーの予定チップ) は `control` 6px、小要素は `small` 4px に統一し、`theme.ts` の `radiusTokens` と `glass.css` の `--oc-radius-*`、`theme.shape.borderRadius` の土台 8px を単一の基準に揃えた。例外として円形が意味を持つもの (優先度ドット・ローディングの明滅ドット・ステータスドット・プログレスバーと見出しアクセントバーの丸端) は `"999px"` / `"50%"` のまま残す。Liquid Glass の質感と `.oc-wallpaper` の背景グラデーションは維持し、ガラス面のぼかし・縁・影もそのまま。
- **変更箇所**: `src/client/theme.ts` (`radiusTokens` = surface 8 / control 6 / small 4、`shape.borderRadius` 8 と操作要素の上書き)、`src/client/glass.css` (`--oc-radius-surface/control/small` の定義)、各画面の `borderRadius` をスケールへ置換 (35 ファイル。カレンダーの予定チップと MarkdownEditor のリンク Popover の 16px は個別に是正)、`AGENTS.md` と `docs/implementation.md`「UI — Liquid Glass」の角丸記述を新スケールに更新。`src/client/liquid-glass/` は未変更。新規依存・スキーマ変更なし。
- **利用理由への効果**: 面と操作要素の角の大きさが揃うことで画面の見通しが良くなり、「どこが押せるか」が形で直感的に伝わる。丸は意味のある円 (状態ドット・進捗) だけに残るので、丸＝ボタンの学習が壊れない。ガラスの質感は維持したままなので、見た目の高級感を落とさずに操作のしやすさだけを上げられる。
