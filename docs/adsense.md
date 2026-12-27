# Google AdSense 広告枠の運用手順

公開トップページ (未ログインのランディング `/`) にだけ、手動配置の広告枠を最大 2 つ置く。
ログイン後の業務画面・ログイン/新規登録/エラー画面には枠自体を描画しない。
自動広告・アンカー広告・全画面広告は使わない (手動配置のみ)。

コードの位置:

- `src/client/HomePage.tsx` — 枠の配置 (`{!authenticated && <AdSlot slot="home-1" />}` がヒーロー直後、`home-2` がフッター手前)
- `src/client/AdSlot.tsx` — 枠コンポーネント (ラベル「広告」/「PR」、高さ事前予約、IntersectionObserver での遅延読み込み)
- `src/shared/adsense.ts` — 設定検証の純粋関数 (テストは `test/adsense.test.ts`)
- `src/client/vite-env.d.ts` / `.env.example` — 環境変数の型と見本

## 1. AdSense の申込〜審査〜 ID 取得

1. Google アカウントで [AdSense](https://www.google.com/adsense/) に申し込み、サイト URL (`https://oyster.branchead.com`) を登録する。
2. サイトの所有確認と審査 (数日〜数週間かかることがある) を待つ。審査中はサイト側に何も置かなくてよい。
3. 承認後、管理画面で広告ユニットを 2 つ作成する (ディスプレイ広告・手動配置)。各ユニットのコードから **slot ID (数字部分)** を控える。
4. publisher ID は AdSense の「アカウント情報」または広告コードの `ca-pub-XXXXXXXXXXXXXXXX` 部分から控える (`ca-pub-` + 16 桁数字)。

## 2. 環境変数への設定

`.env.example` を参考に、ビルド環境 (Cloudflare Pages のビルド時環境変数、またはデプロイ時の `.env`) に設定する。
`VITE_` 接頭辞の変数はビルド時にクライアントへ埋め込まれるため、**値を変えたら再ビルドしてデプロイする**。

```
VITE_ADSENSE_PUBLISHER_ID=ca-pub-XXXXXXXXXXXXXXXX
VITE_ADSENSE_SLOT_HOME_1=1234567890
VITE_ADSENSE_SLOT_HOME_2=2345678901
```

- 形式不正 (publisher ID が `ca-pub-` + 16 桁数字でない、slot ID が数字でない) や未設定の枠は、
  AdSense スクリプトを一切読み込まず自社 PR 枠 (cycload.branchead.com / jouhou.branchead.com / branchead.com、「PR」表示) にフォールバックする。
- publisher ID が無効なら両枠とも PR 枠になる。

## 3. ads.txt (実 ID のみ。ダミー禁止)

AdSense の審査・クロール用に `https://oyster.branchead.com/ads.txt` が必要。
**publisher ID が実際に発行されるまで `public/ads.txt` は置かない (ダミー ID の ads.txt は審査落ち・アカウント停止の原因になる)。**

publisher ID が確定したら、リポジトリ直下の `public/ads.txt` に実 ID を 1 行だけ書く:

```
google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0
```

(`pub-XXXXXXXXXXXXXXXX` は `ca-` を除いた数字部分。`f08c47fec0942fa0` は Google 公式の固定タグ。)
デプロイ後に `curl https://oyster.branchead.com/ads.txt` で内容が返ることを確認する。
クローラーが巡回するまで数日かかるため、審査前に置いておくのが望ましい。

## 4. AdSense 側の設定 (自動広告 OFF・カテゴリブロック)

- **自動広告は必ず OFF** にする (管理画面「広告」→ サイト → 「自動広告」スイッチ OFF)。
  自動広告・アンカー広告・全画面広告がオンだと、業務画面にも広告が出てしまう。
- 「ブランドセーフティ」→「ブロックする広告カテゴリ」で、ギャンブル / 出会い系 / アルコール /
  タバコ / 政治・宗教 / 衝撃的コンテンツなど、サービスの方針に合わないカテゴリをブロックする。
- 「広告の配信」→「1 ページあたりの広告数」は既定のまま (手動枠のみなので増えない)。

## 5. CSP について (現状: 変更なし・理由)

`public/_headers` の CSP は全パス共通で厳格に保つ (`script-src 'self'` など)。
本アプリは SPA (全パス `index.html` を返し、画面遷移は `history.pushState` でドキュメントを替えない) なので、
パス別ヘッダで `/` だけ緩い CSP にしても、**ログイン済みユーザーが `/` を直接開いた場合、
業務画面まで含めたそのセッション全体が緩い CSP のドキュメントで動いてしまう**。
公開トップと業務画面を安全に分離できないため、ポリシー「業務画面の厳格さ最優先・広い許可禁止」に従い **CSP は現状不変** とした。

結果として現状の CSP では `pagead2.googlesyndication.com` からのスクリプトがブロックされ、
広告は表示されず、枠は高さを事前予約したまま空欄になる (スクリプトの読み込みエラーは握りつぶし、ページは壊れない)。

広告を実際に表示するには、CSP の最小限の追加が必要。運用開始時に以下だけを追加すること
(それ以上の広い許可は禁止):

- `script-src`: `https://pagead2.googlesyndication.com` を追加
- `frame-src` (または `child-src`): `https://googleads.g.doubleclick.net` を追加 (広告 iframe 用)
- `img-src`: `https://*.googlesyndication.com` `https://googleads.g.doubleclick.net` `https://tpc.googlesyndication.com` を追加
- `connect-src`: `https://googleads.g.doubleclick.net` など計測用エンドポイントを必要最小限で追加

ただし上記はアプリ全画面に適用されるため、追加するかどうかは業務画面のリスクを評価してから判断する。
別案として、公開トップを別オリジン (例: `lp.oyster.branchead.com`) に分離して
そこだけ緩い CSP にする方法もあるが、現時点では未実装。

## 6. プライバシーポリシー

`src/shared/i18n.ts` のプライバシーポリシー「10. 広告 (Google AdSense)」節に、
第三者 (Google) による Cookie の使用、パーソナライズド広告、
無効化方法 (https://adssettings.google.com 、https://policies.google.com/technologies/ads) を ja/en で記載済み。
広告が無効な間も文面はそのまま (「運営者が設定している場合」と条件書き)。

## 7. 動作メモ

- 枠の直上に小さく「広告」とだけ表示 (ステマ規制対応)。PR 枠では「PR」。
- 枠の高さは `min-height` で事前予約し、広告未読込・PR 時も同じ高さ (CLS 防止)。
- `adsbygoogle.js` は IntersectionObserver (rootMargin 600px) で画面に近づいてから 1 回だけ読み込み、
  2 枠あってもスクリプトは 1 本 (モジュール level の singleton)。
- ダークモードはテーマの CSS 変数 (`background.paper` / `border.faint` / `text.secondary`) に連動する。
