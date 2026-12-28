import { alpha, createTheme } from "@mui/material/styles";

/*
 * Liquid Glass テーマ。
 *
 * 見た目の正本はコピーした `liquid-glass/` (https://liquidglass.onemorethink.dev)。
 * MUI 側のコンポーネントは、その glass が WebGL2 を失ったときの CSS 表現
 * (白の半透明 + 背景のぼかし + 細い縁) に揃えてある。だから glass に置き換えて
 * いない画面でも、置き換え済みの画面と同じ質感になる。
 *
 * 壁紙 (`glass.css` の --oc-wallpaper) が無いとガラスは何も屈折できず、ただの
 * 白い板になる。背景は透明にして壁紙レイヤーを透かす。
 */

declare module "@mui/material/styles" {
  /**
   * `background.default` は壁紙を透かすために transparent なので、MUI が
   * `defaultChannel` を作れず警告を出す。壁紙の下地色を rgb 3 つ組で明示する。
   */
  interface TypeBackground {
    defaultChannel?: string;
  }
  interface Palette {
    border: { strong: string; divider: string; faint: string };
  }
  interface PaletteOptions {
    border?: { strong: string; divider: string; faint: string };
  }
}

const ink = "#0a0a0a";
const mid = "#737373";
// 罫線の強さは 3 段。値は glass.css の CSS 変数が light/dark を持つ
// (--oc-border-strong / --oc-border-line / --oc-border-faint)。
// だからパレットには値を書かず、変数を指すだけにして二重管理を避ける。
const borderPalette = {
  strong: "var(--oc-border-strong)",
  // 細罫。MUI の `borderColor: "divider"` と同じ 1 段目。
  divider: "var(--oc-border-line)",
  faint: "var(--oc-border-faint)",
} as const;

// MUI は palette.divider から `dividerChannel` (rgb の 3 つ組) を作るため、
// ここだけは var() にできない。glass.css の --oc-border-line と同じ値を持つ。
const rimLight = "rgba(10, 10, 10, 0.24)";
const rimDark = "rgba(255, 255, 255, 0.26)";
const ember = "#e7000b";

const frostedLight = "rgba(255, 255, 255, 0.55)";
const frostedDark = "rgba(30, 33, 38, 0.58)";

const lightPalette = {
  mode: "light" as const,
  primary: { main: ink, contrastText: "#ffffff" },
  secondary: { main: mid, contrastText: "#ffffff" },
  error: { main: ember },
  // 警告・成功・情報に色は持たせない (系列の規律をそのまま引き継ぐ)。
  // 色を持つのは破壊的操作の赤だけ。
  warning: { main: mid },
  success: { main: mid },
  info: { main: mid },
  background: { default: "transparent", defaultChannel: "233 237 245", paper: frostedLight },
  text: {
    primary: ink,
    secondary: mid,
    disabled: alpha(mid, 0.45),
  },
  divider: rimLight,
  border: borderPalette,
  action: {
    hover: alpha(ink, 0.05),
    selected: alpha(ink, 0.09),
    disabledBackground: alpha("#ffffff", 0.4),
  },
};

const darkPalette = {
  mode: "dark" as const,
  primary: { main: "#fafafa", contrastText: ink },
  secondary: { main: "#a3a3a3", contrastText: ink },
  error: { main: "#ff4d55" },
  warning: { main: "#a3a3a3" },
  success: { main: "#a3a3a3" },
  info: { main: "#a3a3a3" },
  background: { default: "transparent", defaultChannel: "6 8 12", paper: frostedDark },
  text: {
    primary: "#fafafa",
    secondary: "#a3a3a3",
    disabled: alpha("#fafafa", 0.34),
  },
  divider: rimDark,
  border: borderPalette,
  action: {
    hover: alpha("#ffffff", 0.07),
    selected: alpha("#ffffff", 0.11),
    disabledBackground: alpha("#ffffff", 0.08),
  },
};

export const fontStacks = {
  body: '"Inter", "Noto Sans JP", ui-sans-serif, system-ui, -apple-system, sans-serif',
  display: '"Inter", "Noto Sans JP", ui-sans-serif, system-ui, -apple-system, sans-serif',
};

/**
 * 罫線の種類。「ガラスは面、罫線は構造」。
 *
 *   strong  構造の骨格 — カード・表・セクションの外枠
 *   line    内部の区切り — リスト行・表の行・見出しの下
 *   faint   気配だけ — 入れ子の面や、まだ何も無い場所
 *   limit   機能的な限界 — 先には進めない (閲覧専用・権限外)
 *   draft   仮の状態 — 承認待ち・下書き
 *
 * パレットの `border` (strong / divider / faint) は同じ変数を指す。
 * 色だけ差し替えたいときは `sx={{ borderColor: "border.strong" }}` を使う。
 */
/**
 * 角丸スケール。「ガラスは面、角は構造」。
 *
 *   surface  面 — カード・ダイアログ・シート・パネル・一覧の行: 8px
 *   control  操作要素 — ボタン・入力欄・セレクト・タブ: 6px
 *   small    小要素 — チップ・タグ・小バッジ・メニュー項目: 4px
 *
 * glass.css の --oc-radius-surface / --oc-radius-control / --oc-radius-small と同値
 * (light/dark で分けない)。円形が意味を持つもの (アバター・ステータスドット・
 * スイッチ/スライダーのつまみ等) はこのスケールの対象外で丸のまま。
 */
export const radiusTokens = {
  surface: "8px",
  control: "6px",
  small: "4px",
} as const;

export const borderTokens = {
  strong: "1.5px solid var(--oc-border-strong)",
  line: "1px solid var(--oc-border-line)",
  faint: "1px solid var(--oc-border-faint)",
  limit: "1.5px dashed var(--oc-border-line)",
  draft: "1.5px dotted var(--oc-border-line)",
} as const;

/**
 * 操作要素の高さ。指で触る端末では 44px を確保する (WCAG 2.5.5)。
 *
 * `sx` の `height` はテーマの coarse ルールに勝つので、高さを決め打ちする場所は
 * この定数を通す。MUI の small ボタンは既定で 32px。
 */
export const controlHeight = { xs: 44, md: 38 } as const;

/** ガラス面に載る 12px の補助文字。text.secondary より一段濃く、AA を満たす。 */
export const quietText = { color: "var(--oc-text-quiet)" } as const;

/**
 * 画面の上に横並びで置く操作要素 (絞り込み・設定の帯)。高さと角丸をそろえる。
 *
 * MUI の `label` は入力の上に浮くので、ラベル付きの入力 (58px) とボタン (38px) を
 * 同じ行に並べると背が揃わない。帯の中では label を使わず、placeholder で示す。
 */
export const toolbarField = {
  "& .MuiOutlinedInput-root": { height: controlHeight, borderRadius: radiusTokens.control },
  "& .MuiInputBase-input": { fontSize: 13.5 },
} as const;

/**
 * 見出しの下に必ず引く 1 本。
 *
 * 見出しの行に `borderBottom` を付けるのではなく、独立した要素として置く。
 * 行の中身 (ボタン・件数) の高さで線の位置がずれず、幅も常に面いっぱいに揃う。
 */
export const headingRule = {
  borderTop: borderTokens.line,
  mt: 1.5,
} as const;

/** 面のぼかし量。ガラスらしさはほぼこの値で決まる。 */
const FROST = "blur(20px) saturate(165%)";
const FROST_HEAVY = "blur(28px) saturate(175%)";
/** ガラス面の落ち影。上流の GlassCard と同じ 2 段の柔らかい影。 */
const dropShadow = "0 18px 40px rgba(11, 16, 20, 0.10), 0 2px 8px rgba(11, 16, 20, 0.06)";

/** glass 面の共通スタイル。`sx` から使えるように切り出してある。 */
export const glassSurface = {
  border: borderTokens.strong,
  backdropFilter: FROST,
  WebkitBackdropFilter: FROST,
  boxShadow: dropShadow,
} as const;

export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  defaultColorScheme: "light",
  colorSchemes: {
    light: { palette: lightPalette },
    dark: { palette: darkPalette },
  },
  // 土台の角丸。数値指定 (borderRadius: 8 等) はこの値の乗算になるので、面の基準値
  // (radiusTokens.surface = 8px) を置く。操作要素は各コンポーネントの上書きで
  // radiusTokens.control (6px) を明示済み。上書きしていない MUI 部品 (Paper/Popover や
  // Skeleton の既定など) はこの 8px に落ちる。
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: fontStacks.body,
    h3: { fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.2 },
    h4: { fontSize: 21, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.25 },
    h5: { fontSize: 18, fontWeight: 600, letterSpacing: "-0.01em" },
    h6: { fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em" },
    body1: { fontSize: 14, lineHeight: 1.5 },
    body2: { fontSize: 13, lineHeight: 1.5 },
    button: { textTransform: "none", fontWeight: 500, fontSize: 14, letterSpacing: "0" },
    caption: { fontSize: 12, lineHeight: 1.33 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        html: { WebkitFontSmoothing: "antialiased", MozOsxFontSmoothing: "grayscale" },
        // 壁紙 (src/client/glass.css の .oc-wallpaper) を透かすため背景は塗らない。
        body: {
          backgroundColor: "transparent",
          WebkitTouchCallout: "default",
        },
        // どの画面でもテキスト選択・コピーが必ずできるようにする。MUI はボタン・タブ・
        // チップに user-select: none を当て、ブラウザも draggable な要素の選択を禁じる。
        // コンポーネント側の指定より強い形で text に戻す。
        "*, *::before, *::after": {
          userSelect: "text !important",
          WebkitUserSelect: "text !important",
        },
        // カードをドラッグしている間だけ選択を止める (useCardDrag が付けるクラス)。
        // ここを止めないと、持ち上げた後もポインタの下の文字が選ばれ続ける。
        "body.oc-card-dragging, body.oc-card-dragging *": {
          userSelect: "none !important",
          WebkitUserSelect: "none !important",
          cursor: "grabbing",
        },
        "::selection": { backgroundColor: alpha(ink, 0.14) },
        // ダークの壁紙 (glass.css の .dark --oc-wallpaper) はほぼ黒なので、黒系の
        // 選択ハイライトは背景に同化して見えない。ダークでは白系に切り替える
        // (すぐ下の ".dark :focus-visible" と同じ流儀)。白 0.3 なら壁紙の上でも
        // ガラス面 (frostedDark) の上でも十分な差が出て、選択中の文字
        // (ダークの text.primary) も読める濃さになる。入力欄の意図的な個別指定
        // (glass-date-reel の selection:bg-transparent) は触らない。
        ".dark ::selection": { backgroundColor: alpha("#ffffff", 0.3) },
        // タッチ端末では操作対象を 44px 以上に拡げる (WCAG 2.5.5)。
        // 小さいボタン (size="small") は 32px なので、指の端末では高さだけ広げる。
        // セレクタは body 配下にして、MUI 既定 (`.MuiIconButton-sizeMedium` の padding 8) に勝たせる。
        "@media (pointer: coarse)": {
          "body .MuiIconButton-root": { padding: 12 },
          "body .MuiCheckbox-root": { padding: 11 },
          "body .MuiButton-root": { minHeight: 44 },
          "body .MuiTab-root": { minHeight: 44 },
        },
        // キーボードで操作している位置が分かるようにする (WCAG 2.4.7)。
        // MUI のコンポーネントは種類ごとに outline を消していて、ブランドボタンのように
        // `all: unset` を使う場所もある。ここだけは既定を打ち消して必ず輪を出す。
        ":focus-visible": {
          outline: `2px solid ${ink} !important`,
          outlineOffset: "2px !important",
        },
        ".dark :focus-visible": { outlineColor: "#ffffff !important" },
        // MUI の入力欄 (TextField / セレクト) は内側の input や select 表示部に
        // :focus-visible が当たる。ここで四角い輪郭を出すと
        // notchedOutline と二重になるので、入力要素では輪を消し、
        // MuiOutlinedInput の Mui-focused 枠 (下記) をフォーカスの指標にする。
        ".MuiInputBase-root :focus-visible": {
          outline: "none !important",
          outlineOffset: "0 !important",
        },
        // glass のナビは自前のリング (box-shadow) を持つので、輪を重ねない。
        ".oc-nav [role='radio']:focus-visible": { outline: "none !important" },
        // サイドバーの非選択項目は text-neutral-500 (#737373) で、ガラス面の上では
        // 4.24:1 しかない。本文相当 (13-14px) なので 4.5:1 を満たすまで濃くする。
        // hover の色は glass 側の指定を残したいので、hover 中は触らない。
        // glass のナビとセグメントは同じ見た目なので、同じ扱いにする。
        ".oc-quiet-labels [role='radio']:not([aria-checked='true']):not(:hover)": {
          color: "var(--oc-text-quiet)",
        },
        "@keyframes ocFadeUp": {
          from: { opacity: 0, transform: "translateY(4px)" },
          to: { opacity: 1, transform: "translateY(0)" },
        },
        "@keyframes ocMarquee": {
          from: { transform: "translateX(0)" },
          to: { transform: "translateX(-50%)" },
        },
        "@keyframes ocGlassIn": {
          from: { opacity: 0, transform: "scale(0.965)" },
          to: { opacity: 1, transform: "scale(1)" },
        },
        "@keyframes ocPulse": {
          "0%, 100%": { opacity: 0.25 },
          "50%": { opacity: 1 },
        },
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            animationDuration: "0.01ms !important",
            transitionDuration: "0.01ms !important",
          },
        },
      },
    },
    MuiButtonBase: {
      defaultProps: { disableRipple: true },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          minHeight: 38,
          paddingInline: 16,
          borderRadius: radiusTokens.control,
          // モバイルでボタンが狭まったとき、ラベルが 1 文字ずつ縦に折り返されないようにする。
          whiteSpace: "nowrap",
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: alpha("#ffffff", 0.42),
          backdropFilter: "blur(12px) saturate(160%)",
          WebkitBackdropFilter: "blur(12px) saturate(160%)",
          boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.55)",
          transition: "background-color 140ms ease, border-color 140ms ease, transform 140ms ease",
          "&:hover": { backgroundColor: alpha("#ffffff", 0.6) },
          "&:active": { transform: "scale(0.985)" },
          "&.Mui-focusVisible": {
            outline: "2px solid",
            outlineColor: "var(--mui-palette-primary-main)",
            outlineOffset: 2,
          },
          "&.Mui-disabled": { color: "var(--mui-palette-text-disabled)" },
        },
        sizeSmall: { minHeight: 32, paddingInline: 13, fontSize: 13 },
        sizeLarge: { minHeight: 44, paddingInline: 20 },
        contained: {
          borderColor: "transparent",
          backgroundColor: "var(--mui-palette-primary-main)",
          color: "var(--mui-palette-primary-contrastText)",
          backdropFilter: "blur(12px) saturate(160%)",
          boxShadow: "0 8px 20px rgba(11, 16, 20, 0.18)",
          "&:hover": {
            backgroundColor: "var(--mui-palette-primary-main)",
            backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0.12))",
          },
          "&.Mui-disabled": {
            backgroundColor: "var(--mui-palette-action-disabledBackground)",
            color: "var(--mui-palette-text-disabled)",
            backgroundImage: "none",
            boxShadow: "none",
          },
        },
        outlined: {
          backgroundColor: alpha("#ffffff", 0.3),
          "&:hover": {
            backgroundColor: alpha("#ffffff", 0.48),
            borderColor: "var(--mui-palette-divider)",
          },
        },
        text: {
          borderColor: "transparent",
          backgroundColor: "transparent",
          boxShadow: "none",
          backdropFilter: "none",
          WebkitBackdropFilter: "none",
          "&:hover": { backgroundColor: "var(--mui-palette-action-hover)" },
        },
      },
    },
    MuiIconButton: {
      styleOverrides: {
        root: {
          borderRadius: radiusTokens.control,
          border: "1px solid transparent",
          transition: "background-color 140ms ease, border-color 140ms ease",
          padding: 7,
          "&:hover": {
            backgroundColor: alpha("#ffffff", 0.42),
            borderColor: "var(--mui-palette-divider)",
            backdropFilter: "blur(12px) saturate(160%)",
          },
          "&.Mui-focusVisible": {
            outline: "2px solid",
            outlineColor: "var(--mui-palette-primary-main)",
            outlineOffset: 2,
          },
        },
      },
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          ...glassSurface,
          borderRadius: radiusTokens.surface,
          backgroundImage: "none",
          backgroundColor: "var(--mui-palette-background-paper)",
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: { backgroundImage: "none" },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: radiusTokens.surface,
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: "var(--mui-palette-background-paper)",
          backdropFilter: FROST_HEAVY,
          WebkitBackdropFilter: FROST_HEAVY,
          boxShadow: "0 40px 90px rgba(11, 16, 20, 0.22), 0 2px 10px rgba(11, 16, 20, 0.08)",
          animation: "ocGlassIn 180ms cubic-bezier(0.22, 1, 0.36, 1) both",
          // モバイルは縁を 8px だけ残して画面いっぱいに使う。左右に大きく余白を取ると
          // 入力欄が 260px 程度まで狭まり、リボンやブロックの編集が入らない。
          "@media (max-width:599.95px)": {
            margin: 8,
            borderRadius: radiusTokens.surface,
            maxHeight: "calc(100dvh - 16px)",
          },
        },
      },
    },
    MuiBackdrop: {
      styleOverrides: {
        root: {
          backgroundColor: "rgba(11, 16, 20, 0.28)",
          backdropFilter: "blur(6px)",
          WebkitBackdropFilter: "blur(6px)",
        },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontSize: 16,
          fontWeight: 600,
          paddingBottom: 12,
          borderBottom: "1px solid",
          borderColor: "divider",
        },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          padding: "12px 20px",
          borderTop: "1px solid",
          borderColor: "divider",
        },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: {
          backgroundImage: "none",
          backgroundColor: "var(--mui-palette-background-paper)",
          backdropFilter: FROST_HEAVY,
          WebkitBackdropFilter: FROST_HEAVY,
          borderLeft: "1px solid",
          borderColor: "divider",
          boxShadow: "none",
        },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: {
          marginTop: 6,
          borderRadius: radiusTokens.surface,
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: "var(--mui-palette-background-paper)",
          backdropFilter: FROST,
          WebkitBackdropFilter: FROST,
          boxShadow: dropShadow,
          transformOrigin: "top",
          animation: "ocGlassIn 140ms cubic-bezier(0.22, 1, 0.36, 1) both",
          overflow: "hidden",
        },
        list: { padding: 6 },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          fontSize: 14,
          minHeight: 36,
          borderRadius: radiusTokens.small,
          margin: 0,
          "&.Mui-selected": { backgroundColor: "var(--mui-palette-action-selected)" },
          "&.Mui-selected:hover": { backgroundColor: "var(--mui-palette-action-selected)" },
        },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: {
          position: "static",
          transform: "none",
          fontSize: 12,
          fontWeight: 500,
          lineHeight: 1.4,
          color: "var(--mui-palette-text-secondary)",
          marginBottom: 4,
          maxWidth: "100%",
          "&.MuiInputLabel-outlined, &.MuiInputLabel-filled, &.MuiInputLabel-shrink, &.MuiInputLabel-sizeSmall": {
            transform: "none",
          },
          "&.Mui-focused": { color: "var(--mui-palette-text-secondary)" },
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: radiusTokens.control,
          backgroundColor: alpha("#ffffff", 0.4),
          backdropFilter: "blur(12px) saturate(160%)",
          WebkitBackdropFilter: "blur(12px) saturate(160%)",
          // 複数行の入力は 1 行の入力ではなく「面」なので、操作要素の角丸にしない。
          // control のままだと本文欄の左右が削れて、入力できる幅も狭く見える。
          "&.MuiInputBase-multiline": {
            borderRadius: radiusTokens.surface,
            padding: "10px 14px",
            alignItems: "flex-start",
          },
          "& .MuiOutlinedInput-notchedOutline": {
            border: "1px solid",
            borderColor: "var(--mui-palette-divider)",
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "var(--mui-palette-divider)",
          },
          // キーボードフォーカスの指標はこの枠。グローバルの :focus-visible 輪郭は
          // 内側の input には出さない (二重枠防止) ので、こちらを 2px にして確実に見えるようにする。
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            border: "2px solid",
            borderColor: "var(--mui-palette-primary-main)",
          },
          "& .MuiOutlinedInput-notchedOutline legend": { display: "none" },
        },
      },
    },
    MuiSelect: {
      styleOverrides: {
        icon: { color: "var(--mui-palette-text-secondary)" },
      },
    },
    MuiCheckbox: {
      styleOverrides: {
        root: {
          padding: 6,
          "& .MuiSvgIcon-root": { fontSize: 20, borderRadius: radiusTokens.control },
        },
      },
    },
    MuiSwitch: {
      styleOverrides: {
        root: { padding: 6 },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: {
          minHeight: 44,
          borderBottom: 0,
        },
        indicator: {
          height: 0,
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          minHeight: 44,
          minWidth: 0,
          paddingInline: 14,
          fontSize: 13.5,
          fontWeight: 500,
          // タブ名が縦に折り返されて切れるのを防ぐ (はみ出しはタブ側のスクロールで吸収)。
          whiteSpace: "nowrap",
          borderRadius: radiusTokens.control,
          color: "var(--mui-palette-text-secondary)",
          "&.Mui-selected": {
            color: "var(--mui-palette-text-primary)",
          },
          "&.Mui-focusVisible": {
            outline: "2px solid",
            outlineColor: "var(--mui-palette-primary-main)",
            outlineOffset: -2,
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          fontWeight: 500,
          height: 26,
          fontSize: 12,
          borderRadius: radiusTokens.small,
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: alpha("#ffffff", 0.4),
          backdropFilter: "blur(10px) saturate(160%)",
          color: "var(--mui-palette-text-primary)",
        },
        outlined: {
          backgroundColor: "transparent",
          borderColor: "var(--mui-palette-divider)",
        },
        sizeSmall: { height: 22, fontSize: 12 },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          ...glassSurface,
          borderRadius: radiusTokens.surface,
          alignItems: "center",
          backgroundColor: "var(--mui-palette-background-paper)",
          animation: "ocFadeUp 180ms ease-out both",
          "&.MuiAlert-standardError, &.MuiAlert-filledError": {
            borderColor: "var(--mui-palette-error-main)",
          },
          "&.MuiAlert-standardWarning, &.MuiAlert-filledWarning": {
            borderColor: "var(--mui-palette-warning-main)",
          },
          "&.MuiAlert-standardSuccess, &.MuiAlert-filledSuccess": {
            borderColor: "var(--mui-palette-success-main)",
          },
          "&.MuiAlert-standardInfo, &.MuiAlert-filledInfo": {
            borderColor: "var(--mui-palette-info-main)",
          },
        },
      },
    },
    MuiAvatar: {
      styleOverrides: {
        root: {
          fontWeight: 600,
          border: "1px solid",
          borderColor: "divider",
        },
      },
    },
    MuiBadge: {
      styleOverrides: {
        badge: {
          borderRadius: radiusTokens.small,
          boxShadow: "0 0 0 2px rgba(255, 255, 255, 0.7)",
        },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          borderRadius: radiusTokens.small,
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: "var(--mui-palette-background-paper)",
          backdropFilter: FROST,
          WebkitBackdropFilter: FROST,
          color: "var(--mui-palette-text-primary)",
          fontSize: 12,
          fontWeight: 500,
          boxShadow: dropShadow,
          animation: "ocGlassIn 140ms cubic-bezier(0.22, 1, 0.36, 1) both",
        },
        arrow: { color: "var(--mui-palette-background-paper)" },
      },
    },
    MuiFab: {
      styleOverrides: {
        primary: {
          boxShadow: dropShadow,
        },
      },
    },
    // 表: 見出しの下は太罫、行間は細罫。罫線が構造を持つ。
    MuiTableHead: {
      styleOverrides: {
        root: {
          backgroundColor: alpha("#ffffff", 0.28),
          "& .MuiTableCell-root": { borderBottom: borderTokens.strong },
        },
      },
    },
    MuiTable: {
      styleOverrides: {
        root: { borderCollapse: "collapse" },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { borderBottom: borderTokens.line },
      },
    },
  },
});
