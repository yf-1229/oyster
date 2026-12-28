# UI デザイン言語 — cycload / jouhou / oyster / branchead 統一判断資料

対象読者: 運営者・藤原
目的: 4 プロジェクトの UI を oyster の新しいデザイン言語で統一するかどうかを判断するための資料。
基準: oyster のブランチ `muse/ui-angular-20261228` における角ばらせ変更（面 8px / 操作 6px / 小 4px。LiquidGlass 質感と背景グラデーションは維持）。本書の数値はすべて実コード（`src/client/theme.ts` / `src/client/glass.css`）および各リポジトリの `origin/main` から抽出したもので、推測は含まない。

---

## 1. oyster デザイン言語（実コードからの抽出）

### 1.1 角丸スケール

変更前 → 変更後の対応（`git diff` で確認できる実際の置換）:

| 区分 | 変更前 | 変更後 | 定義箇所 |
|---|---|---|---|
| 面（カード・ダイアログ・メニュー・アラート） | 20px / 24px / 32px が混在 | **8px** | `radiusTokens.surface` / `--oc-radius-surface` |
| 操作要素（ボタン・入力・セレクト・タブ） | 999px ピル | **6px** | `radiusTokens.control` / `--oc-radius-control` |
| 小要素（チップ・メニュー項目・ツールチップ・バッジ） | 12px / 999px 混在 | **4px** | `radiusTokens.small` / `--oc-radius-small` |
| テーマ土台 | `shape.borderRadius: 14` | **8**（= surface。未上書きの MUI 部品はここに落ちる） | `theme.ts` の `shape` |
| 複数行入力 | 16px | **8px**（「1 行入力ではなく面」なので surface 扱い） | `MuiOutlinedInput` multiline |

- CSS 側と TS 側で同値を二重に持つ構成: `glass.css` の `--oc-radius-*`（light/dark で同値）と `theme.ts` の `radiusTokens`（CSS 変数を指せない場面用の定数）。
- **例外（丸のまま）**: アバター、ステータスドット、スイッチ/スライダーのつまみ、プログレスバーの丸端、アクセントバーなど「円形が意味を持つもの」はスケール対象外（theme.ts のコメントで明示）。

### 1.2 色

glass.css の `--oc-*` トークンと theme.ts パレット。罫線色は CSS 変数を指すだけで二重管理しない設計。

主要色（ライト / ダーク）:

| 役割 | ライト | ダーク |
|---|---|---|
| primary（主要操作・フォーカス） | `#0a0a0a` (ink) | `#fafafa` |
| secondary / warning / success / info | `#737373` (mid) ※系列色は持たずグレー | `#a3a3a3` |
| error（破壊的操作のみ色を持つ） | `#e7000b` (ember) | `#ff4d55` |
| text.primary | `#0a0a0a` | `#fafafa` |
| text.secondary | `#737373` | `#a3a3a3` |
| 補助文字（ガラス上で AA 確保） | `--oc-text-quiet: rgba(10,10,10,0.72)` | `rgba(255,255,255,0.86)` |
| background.default | `transparent`（壁紙を透かす） | `transparent` |
| background.paper（ガラス面） | `rgba(255,255,255,0.55)` | `rgba(30,33,38,0.58)` |
| action.hover / selected | `rgba(10,10,10,0.05)` / `0.09` | `rgba(255,255,255,0.07)` / `0.11` |

背景壁紙（`.oc-wallpaper` / `--oc-wallpaper`、固定レイヤー z-index -1）:

- ライト: `#b9d4ff` / `#ffd0e2` / `#bfead9` の radial-gradient 3 枚 + 下地 `#e9edf5`
- ダーク: `#1b4470` / `#4d1c3f` / `#12413a` + 下地 `#06080c`

### 1.3 罫線

「ガラスは面、罫線は構造」。強さ 3 段 + 状態 2 種:

| トークン | 値（ライト / ダーク） | 用途 |
|---|---|---|
| `--oc-border-strong` / `borderTokens.strong` | `rgba(10,10,10,0.32)` / `rgba(255,255,255,0.42)`、1.5px | 構造の骨格（カード・表ヘッダ・ガラス縁 `.oc-glass-rim`） |
| `--oc-border-line` / `borderTokens.line` | `rgba(10,10,10,0.24)` / `rgba(255,255,255,0.26)`、1px | 内部の区切り（リスト行・表の行・見出し下） |
| `--oc-border-faint` / `borderTokens.faint` | `rgba(10,10,10,0.1)` / `rgba(255,255,255,0.12)`、1px | 気配だけ |
| `borderTokens.limit` | 1.5px dashed line | 機能的な限界（閲覧専用・権限外） |
| `borderTokens.draft` | 1.5px dotted line | 仮の状態（承認待ち・下書き） |
| `headingRule` | `borderTop: line` + `mt: 1.5` | 見出しの下に必ず引く独立した 1 本 |

表は「見出し下 = 太罫、行間 = 細罫」（MuiTableHead / MuiTableCell）。

### 1.4 影・質感（LiquidGlass — oyster 固有）

- `FROST = blur(20px) saturate(165%)`（ガラス面のぼかし。ガラスらしさはほぼこの値で決まる）
- `FROST_HEAVY = blur(28px) saturate(175%)`（ダイアログ・ドロワー）
- ボタン・入力・チップは `blur(12px) saturate(160%)` + `inset 0 1px 0 rgba(255,255,255,0.55)` の内側ハイライト
- `glassSurface` = strong 罫線 + FROST + `dropShadow: 0 18px 40px rgba(11,16,20,0.10), 0 2px 8px rgba(11,16,20,0.06)`（2 段の柔らかい影。ダイアログはさらに強い影 `0 40px 90px ...`）
- 背景は `.oc-wallpaper` のグラデーション壁紙（ガラスが屈折する対象）。単色の上ではガラスはただの白い板に見える、とコードコメントに明記。

### 1.5 フォント

- `fontStacks.body` / `display` ともに: `"Inter", "Noto Sans JP", ui-sans-serif, system-ui, -apple-system, sans-serif`（glass.css の `--font-sans` も同じ）
- タイポグラフィ階層（theme.ts）: h3 26px/600/-0.02em, h4 21px/600, h5 18px/600, h6 16px/600, body1 14px/1.5, body2 13px/1.5, button 14px/500（textTransformなし）, caption 12px/1.33

### 1.6 コントロール高さ・余白の基準値

- `controlHeight = { xs: 44, md: 38 }`（指で触る端末では 44px を確保 = WCAG 2.5.5。coarse pointer では IconButton/Checkbox/Button/Tab も 44px 化）
- ボタン: md 38px / small 32px / large 44px、paddingInline 16/13/20
- タブ・メニュー項目: minHeight 44 / 36、チップ: 26px（small 22px）
- 帯（絞り込み等の横並び操作）: `toolbarField` で高さと角丸を control に統一

---

## 2. 統一の原則（提案）

### 2.1 全プロジェクト共通にするもの

| 項目 | 共通ルール案 | 根拠 |
|---|---|---|
| 角丸スケール | surface 8 / control 6 / small 4 の 3 段＋「円形は意味のあるものだけ」の例外ルール | oyster の新スケール。すでに jouhou/cycload は branchead 系列トークン（card 24 / pill 18 / nested 10 / sm 6）を持ち、段階の考え方自体は共通 |
| 罫線の考え方 | strong（構造の骨格）/ line（内部の区切り）/ faint（気配）の 3 段階＋状態線（dashed=限界、dotted=下書き） | oyster の borderTokens。branchead 系列はヘアライン 1 本主義なので、まず「強さの段階」の概念を共通化する |
| フォント | 系列共通スタック（Geist 系 + Noto Sans JP 系）を系列トークンとして共有し、プロジェクト固有フォント（oyster の Inter 先頭）は許容範囲を決める | cycload/jouhou/branchead はすでに `--bh-font-sans`（Geist 系）で一致。oyster のみ Inter 先頭 |
| 色の「役割」 | primary=ink（モノクロ）、error のみ赤（ember 系）、warning/success/info はグレー、補助文字はコントラスト確保した専用トークン | oyster のパレット規律。色相そのものではなく「役割の付け方」を統一する |
| 操作要素の高さ | 44px タッチターゲット（WCAG 2.5.5）を全プロジェクト共通ルールに | oyster と cycload はすでに 44px 基準 |

### 2.2 プロジェクト固有に残すもの

- **LiquidGlass 質感（FROST のぼかし・ガラス面）と背景グラデーション壁紙は oyster 固有とし、他プロジェクトへ持ち込まないことを推奨**。理由: (a) ガラスは下にグラデーション壁紙がないと「ただの白い板」になるため、質感と壁紙は不可分でセットで持ち込むことになる；(b) cycload は地図が主役でガラス面が地図の視認性を邪魔する；(c) jouhou/branchead はフラット＋ヘアラインの質感がブランド。
- 持ち込む場合の注意: 壁紙レイヤー（z-index -1 固定）とガラス面をセットで導入すること、地図・データ可視化の上には重ねないこと、ダークモード時の壁紙（ほぼ黒）と選択ハイライトの切替（白系）まで含めて移植すること、`prefers-reduced-motion` 対応もセットにすること。
- ブランド色・データ色（jouhou のチャート色など）は各プロジェクト固有。

---

## 3. 他3プロジェクトの現状と適用方針

※ 各プロジェクトの作業ツリーは汚れている可能性があるため、すべて `git show origin/main:<path>` / `git grep origin/main` で origin/main の内容を読んでいる。

### 3.1 cycload（React + MapLibre 地図 UI）

現状（`src/index.css` 1473 行ほか計 4 CSS ファイル、border-radius 延べ約 113 箇所）:

- 角丸: branchead 系列トークンのコピー（`src/styles/branchead.css`）: `--bh-r-sm: 6px` / `--bh-r-nested: 10px` / `--bh-r-pill: 18px` / `--bh-r-card: 24px`。ピルは index.css だけで 41 箇所（地図上コントロール類）。カード 24px。
- 色: ライトは白〜グレー基調（`--surface-container-high: #ebebeb`、`--on-surface-variant: #525252` は地図上メタデータ用に #737373 より濃くした専用値）、error `#b3000a`；ダークあり（`.dark` クラス、surface `#0a0a0a` 系、primary `#fafafa`、error `#ff9a9a`）。ガラス・backdrop-filter なし。影は `--elevation-1/2` のフラット影。
- フォント: `--bh-font-sans` = Geist + Zen Kaku Gothic New + Noto Sans JP 系、mono に `--bh-font-mono`。

oyster 新スケールとの差分: カード 24→8、ピル 18→6（操作要素）、nested 10→4 が主。色・フォントはすでに系列共通で差分小。

適用方針: トークン定義（`src/styles/branchead.css` と `public/legal.css` の `--bh-r-*`）を 8/6/4 に置き換えるだけで大半が完了する設計になっている。**対象: 主に `src/index.css`（ピル 41 箇所＋カード多数）、`src/trial.css` 6 箇所、`public/legal.css` 3 箇所。**
リスク: 地図上 UI（maplibre コントロール、クロスヘア、ステータスバー）の操作性 — 44px タッチターゲットは維持しつつ角丸だけ変更なので影響は見た目のみ。ダークモードは `.dark` のまま維持。ガラスは導入しない（地図の視認性優先）。
手順: トークン置換 → 地図画面の目視確認（特にピル系コントロール群）→ ダークモード確認。

### 3.2 jouhou（React + TS、CSS Modules）

現状（CSS ファイル約 20+、`src/styles/tokens.css` がトークン中継、border-radius 延べ 70 箇所）:

- 角丸: `tokens.css` で `--radius-card: var(--bh-r-card)`（24px）、`--radius-chip: var(--bh-r-pill)`（18px）、`--radius-nested`（10px）、`--radius-sm`（6px）、`--radius-round: 50%`。実値は 10px×11、8px×10、7px×8、12px×8 などバラバラの直書きも混在。
- 色: グレースケール基調（`#0a0a0a` / `#171717` / `#fafafa` / `#a3a3a3` / `#ededed`）＋チャート用データ色（`#ffca7a` / `#ffb340` / `#ff7a72` / `#ff453a` / `#f277b8` / `#d18df0` / `#8b89ff`）。box-shadow 16 箇所、backdrop-filter 4 箇所（部分的なガラス風味あり）。ダークモードあり（`prefers-color-scheme` + `<html data-theme>`、system/light/dark 切替、`src/lib/store.tsx` が data-theme を反映）。
- フォント: `--font-stack` = `--bh-font-sans`（Geist 系）、`--font-mono`。

oyster 新スケールとの差分: トークン経由のものは card 24→8、chip 18→6（または 4）、nested 10→4、sm 6→4。直書きの 7/8/10/12px は個別に 8/6/4 へ寄せる。データ色は固有のまま。

適用方針: `src/styles/tokens.css` の `--radius-*` エイリアスの参照先を置き換えれば大半が一括変更される。**対象: tokens.css の 5 定義＋各 module.css の直書き約 30 箇所（20 ファイルに分散、1 ファイルあたり平均 3.5 箇所なので機械的置換が現実的）。**
リスク: ダークモードが 3 段（system/light/dark）で tokens.css の dark ブロックと連動しているため、色ではなく角丸のみの変更なら影響は限定的。チャート色・ブランド的なアクセント色は変更しない。
手順: tokens.css 置換 → 直書きの洗い出しと置換 → ダーク/ライト/system 各モードで目視確認。

### 3.3 branchead（静的 HTML/CSS）

現状（`assets/css/simple.css` 735 行、`series/tokens.css` が系列トークンの正本）:

- 角丸: **simple.css 内の border-radius は 0 箇所**。直角（シャープ）＋ヘアラインで構成するのが branchead の意匠。`series/tokens.css` は `--bh-r-*`（6/10/18/24px）を定義して他リポジトリへコピー配布するための「正本」であり、branchead 自身は角丸を使わない。
- 色: `--paper: #f5f5f5`、`--ink: #171717`、`--ink-mid: #666666`（AA 確保のため #737373 より濃い）、`--ink-faint: #a3a3a3`（装飾専用）、`--line: #171717` / `--line-soft: #e5e5e5`、背景 `#ffffff`、装飾用赤 `--bh-ember: #e7000b`。ライトのみ（tokens.css の dark ブロックは Cycload/Oyster 向けに明記）。
- フォント: セルフホスト Geist（`--font-display` / `--font-body`）、コードは ui-monospace 系。

oyster 新スケールとの差分: **最大**。角丸ゼロ → 8/6/4 スケール導入は見た目の大きな変更になる。

適用方針: branchead は系列トークンの「正本」である点が重要。**方針としては、まず tokens.css の `--bh-r-*` の値を 8/6/4 系に改訂し、その改訂を cycload/jouhou へコピー配布する順（tokens.css 冒頭の運用ルール「値の変更は branchead の PR → 各リポジトリの PR の順」に従う）**。branchead 自身の simple.css は角丸を使わないため、見た目は変えずに系列全体のスケールだけを更新できる。もし branchead 自体にも角丸を入れるなら、例外なくデザイン言語そのものの変更として別途判断が必要。
リスク: トークン正本を変えると cycload/jouhou のコピー先との差分が出るため、許可色一覧テスト（designTokens.test）方式と同じく、コピー先の同期を PR の順序で管理する必要がある。ライトのみなのでダークの心配なし。
手順: tokens.css 改訂 PR → cycload/jouhou へのコピー反映 PR → branchead 自身は目視確認のみ。

---

## 4. 藤原の判断事項

1. **アバター円形の維持**: アバター・ステータスドット・プログレスバー丸端・アクセントバーの円形は oyster でも例外として維持している。4 プロジェクト共通で「円形は意味のあるものだけ」のルールを維持してよいか。
2. **LiquidGlass/背景グラデーションを他へ持ち込むか**: 推奨は「oyster 固有のまま持ち込まない」。持ち込む場合の注意は 2.2 に記載。cycload（地図）は持ち込まない方向が望ましいか。
3. **ブランド色は各プロジェクト維持か共通化か**: oyster/cycload はモノクロ＋赤のみ（ember 系）。jouhou のデータ色・branchead の装飾赤は役割が異なる。色の「役割」だけ共通化し、色相は各プロジェクト維持でよいか。
4. **適用順序**: 推奨は branchead（tokens.css 正本改訂）→ cycload → jouhou →（oyster は完了済み）の順で、各プロジェクト独立に進められるようにするか。あるいは cycload を先にするか。
5. **角丸スケール（8/6/4）の妥当性**: 面 8 / 操作 6 / 小 4 で確定してよいか。特に branchead 系列の現行値（card 24 / pill 18 / nested 10 / sm 6）からの縮小幅が大きいため、段階的（例: まず card 16 へ）にするか一気に 8/6/4 へ寄せるか。
6. **直書きの角丸（jouhou の 7/8/10/12px など）をどう扱うか**: トークン化してから置換するか、値だけ置換するか。
7. **フォント**: oyster の Inter 先頭を系列共通にするか、各プロジェクト固有（Geist 系）のままにするか。
