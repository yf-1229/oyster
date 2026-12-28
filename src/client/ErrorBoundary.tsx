import { Component, type ReactNode } from "react";
import { resolveInitialLocale, translate, type Locale, type MessageKey } from "../shared/i18n";
import { LOCALE_STORAGE_KEY } from "./i18n";

type Props = { children: ReactNode };
type State = { hasError: boolean };

/**
 * 本番でも描画例外で真っ白にならないための境界。
 * ThemeProvider の外でも描画できるよう、フォールバックは MUI を使わず素の HTML/CSS にする。
 * エラー詳細・スタックは画面に出さず console.error にのみ残す。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: unknown): void {
    console.error("ErrorBoundary caught an error", error, info);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return <ErrorFallback />;
  }
}

function fallbackLocale(): Locale {
  let saved: unknown = null;
  try {
    saved = localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // localStorage が使えない環境ではブラウザ言語にフォールバック。
  }
  return resolveInitialLocale(saved, navigator.languages?.[0] ?? navigator.language);
}

const ERROR_STYLES = `
  .oc-error-root {
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    box-sizing: border-box;
    font-family: "Inter", "Noto Sans JP", ui-sans-serif, system-ui, -apple-system, sans-serif;
    color: #0a0a0a;
  }
  .oc-error-card {
    width: 100%;
    max-width: 440px;
    padding: 32px 28px;
    border-radius: var(--oc-radius-surface);
    text-align: center;
    background: rgba(255, 255, 255, 0.62);
    -webkit-backdrop-filter: blur(20px);
    backdrop-filter: blur(20px);
    border: 1.5px solid var(--oc-border-strong, rgba(10, 10, 10, 0.24));
  }
  .dark .oc-error-card {
    background: rgba(13, 16, 22, 0.62);
    color: #fafafa;
    border-color: var(--oc-border-strong, rgba(255, 255, 255, 0.42));
  }
  .oc-error-card h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
  .oc-error-card p { margin: 0; font-size: 14px; line-height: 1.7; opacity: 0.75; }
  .oc-error-actions { display: flex; gap: 8px; justify-content: center; margin-top: 20px; flex-wrap: wrap; }
  .oc-error-actions button {
    border-radius: var(--oc-radius-control);
    padding: 10px 20px;
    font-size: 14px;
    font-weight: 500;
    font-family: inherit;
    cursor: pointer;
  }
  .oc-error-primary { border: none; background: #0a0a0a; color: #ffffff; }
  .dark .oc-error-primary { background: #fafafa; color: #0a0a0a; }
  .oc-error-secondary {
    background: transparent;
    color: inherit;
    border: 1.5px solid var(--oc-border-line, rgba(10, 10, 10, 0.26));
  }
  .dark .oc-error-secondary { border-color: var(--oc-border-line, rgba(255, 255, 255, 0.26)); }
`;

function ErrorFallback() {
  const locale = fallbackLocale();
  const t = (key: MessageKey) => translate(locale, key);
  return (
    <div className="oc-error-root" role="alert">
      <style>{ERROR_STYLES}</style>
      <div className="oc-error-card">
        <h1>{t("error.title")}</h1>
        <p>{t("error.body")}</p>
        <div className="oc-error-actions">
          <button type="button" className="oc-error-primary" onClick={() => window.location.reload()}>
            {t("error.reload")}
          </button>
          <button type="button" className="oc-error-secondary" onClick={() => window.location.assign("/")}>
            {t("error.goOverview")}
          </button>
        </div>
      </div>
    </div>
  );
}
