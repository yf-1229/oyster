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

const ink = "#0a0a0a";
const mid = "#737373";
// ガラスの縁。明るい面では線を引かず (上流の clear glass も線を持たない)、
// 影と背景の屈折だけで奥行きを作る。
const rimLight = "rgba(11, 16, 20, 0.07)";
const rimDark = "rgba(255, 255, 255, 0.16)";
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
  background: { default: "transparent", paper: frostedLight },
  text: {
    primary: ink,
    secondary: mid,
    disabled: alpha(mid, 0.45),
  },
  divider: rimLight,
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
  background: { default: "transparent", paper: frostedDark },
  text: {
    primary: "#fafafa",
    secondary: "#a3a3a3",
    disabled: alpha("#fafafa", 0.34),
  },
  divider: rimDark,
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

/** 面のぼかし量。ガラスらしさはほぼこの値で決まる。 */
const FROST = "blur(20px) saturate(165%)";
const FROST_HEAVY = "blur(28px) saturate(175%)";
/** ガラス面の落ち影。上流の GlassCard と同じ 2 段の柔らかい影。 */
const dropShadow = "0 18px 40px rgba(11, 16, 20, 0.10), 0 2px 8px rgba(11, 16, 20, 0.06)";

/** glass 面の共通スタイル。`sx` から使えるように切り出してある。 */
export const glassSurface = {
  border: "1px solid",
  borderColor: "divider",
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
  shape: { borderRadius: 14 },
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
        // タッチ端末では操作対象を 44px 以上に拡げる (WCAG 2.5.5)。
        "@media (pointer: coarse)": {
          ".MuiIconButton-root": { padding: 12 },
          ".MuiCheckbox-root": { padding: 11 },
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
          borderRadius: 999,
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
          borderRadius: 999,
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
          borderRadius: 22,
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
          borderRadius: 26,
          border: "1px solid",
          borderColor: "divider",
          backgroundColor: "var(--mui-palette-background-paper)",
          backdropFilter: FROST_HEAVY,
          WebkitBackdropFilter: FROST_HEAVY,
          boxShadow: "0 40px 90px rgba(11, 16, 20, 0.22), 0 2px 10px rgba(11, 16, 20, 0.08)",
          animation: "ocGlassIn 180ms cubic-bezier(0.22, 1, 0.36, 1) both",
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
          borderRadius: 18,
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
          borderRadius: 12,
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
          borderRadius: 14,
          backgroundColor: alpha("#ffffff", 0.4),
          backdropFilter: "blur(12px) saturate(160%)",
          WebkitBackdropFilter: "blur(12px) saturate(160%)",
          "& .MuiOutlinedInput-notchedOutline": {
            border: "1px solid",
            borderColor: "var(--mui-palette-divider)",
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "var(--mui-palette-divider)",
          },
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            border: "1px solid",
            borderColor: "var(--mui-palette-text-primary)",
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
          "& .MuiSvgIcon-root": { fontSize: 20, borderRadius: 6 },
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
          borderRadius: 999,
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
          borderRadius: 999,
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
          borderRadius: 18,
          alignItems: "center",
          borderLeft: "3px solid",
          backgroundColor: "var(--mui-palette-background-paper)",
          animation: "ocFadeUp 180ms ease-out both",
          "&.MuiAlert-standardError, &.MuiAlert-filledError": {
            borderLeftColor: "var(--mui-palette-error-main)",
          },
          "&.MuiAlert-standardWarning, &.MuiAlert-filledWarning": {
            borderLeftColor: "var(--mui-palette-warning-main)",
          },
          "&.MuiAlert-standardSuccess, &.MuiAlert-filledSuccess": {
            borderLeftColor: "var(--mui-palette-success-main)",
          },
          "&.MuiAlert-standardInfo, &.MuiAlert-filledInfo": {
            borderLeftColor: "var(--mui-palette-info-main)",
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
          borderRadius: 999,
          boxShadow: "0 0 0 2px rgba(255, 255, 255, 0.7)",
        },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          borderRadius: 12,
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
    MuiTableHead: {
      styleOverrides: {
        root: { backgroundColor: alpha("#ffffff", 0.28) },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { borderColor: "var(--mui-palette-divider)" },
      },
    },
  },
});
