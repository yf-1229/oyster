import Box from "@mui/material/Box";
import CssBaseline from "@mui/material/CssBaseline";
import "./glass.css";
import { ThemeProvider } from "@mui/material/styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ConfirmProvider } from "./confirm";
import { ErrorBoundary } from "./ErrorBoundary";
import { LocaleProvider } from "./i18n";
import { SiteFooter } from "./SiteFooter";
import { theme } from "./theme";

const root = createRoot(document.getElementById("root")!);

const tree = (
  <ErrorBoundary>
    <StrictMode>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <ConfirmProvider>
          <LocaleProvider>
            <Box sx={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
              <Box sx={{ flexGrow: 1 }}>
                <App />
              </Box>
              <SiteFooter />
            </Box>
          </LocaleProvider>
        </ConfirmProvider>
      </ThemeProvider>
    </StrictMode>
  </ErrorBoundary>
);

const preview = import.meta.env.DEV && new URLSearchParams(window.location.search).has("preview");

// ファネルの訪問段階。初回ロードで 1 回だけ送り、失敗しても UI は止めない。
if (!preview) {
  void fetch("/api/funnel/site-visit", {
    method: "POST",
    credentials: "same-origin",
  }).catch(() => undefined);
}

if (preview) {
  const { installPreviewFixtures, runPreviewAutomation } = await import("./preview");
  installPreviewFixtures();
  const requestedMode = new URLSearchParams(window.location.search).get("mode");
  if (requestedMode === "dark" || requestedMode === "light") {
    localStorage.setItem("mui-mode", requestedMode);
  }
  window.addEventListener("error", (event) => {
    const el = document.getElementById("root");
    if (el) el.textContent = `ERROR: ${event.message}`;
  });
  window.addEventListener("unhandledrejection", (event) => {
    const el = document.getElementById("root");
    if (el) el.textContent = `REJECT: ${String((event as PromiseRejectionEvent).reason)}`;
  });
  root.render(tree);
  void runPreviewAutomation();
} else {
  root.render(tree);
}
