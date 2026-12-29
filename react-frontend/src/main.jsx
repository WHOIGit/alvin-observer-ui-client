import { createRoot } from 'react-dom/client';
import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider, StyledEngineProvider } from "@mui/material/styles";
import { ThemeProvider as MuiStylesThemeProvider } from "@mui/styles";
import { Provider } from "react-redux";
import { H } from "highlight.run";
import App from "./App";
import { getHighlightConfig } from "./config";
import { setObservabilityContext } from "./lib/observability-context";
import theme from "./theme";
import store from "./store";

async function captureHighlightSessionId() {
  try {
    const details = await H.getSessionDetails?.();
    if (details?.sessionSecureID) {
      setObservabilityContext({ sessionId: details.sessionSecureID });
      return;
    }
  } catch (_) {
    /* session details unavailable; fall back to URL */
  }
  try {
    const url = await H.getSessionURL?.();
    if (typeof url !== "string") return;
    const marker = "/sessions/";
    const idx = url.indexOf(marker);
    if (idx === -1) return;
    const segments = url
      .slice(idx + marker.length)
      .split(/[?#]/)[0]
      .split("/")
      .filter(Boolean);
    const sessionId = segments[segments.length - 1];
    if (sessionId) {
      setObservabilityContext({ sessionId });
    }
  } catch (_) {
    /* session lookup is best-effort */
  }
}

const highlightConfig = getHighlightConfig();
if (highlightConfig.enabled) {
  const initResult = H.init(highlightConfig.projectId, {
    backendUrl: highlightConfig.backendUrl,
    otlpEndpoint: highlightConfig.otlpEndpoint,
    serviceName: "alvin-observer-ui-client",
    environment: highlightConfig.environment,
    privacySetting: "none",
    enableCanvasRecording: false,
    disableBackgroundRecording: false,
    tracingOrigins: true,
    networkRecording: {
      enabled: true,
      recordHeadersAndBody: true,
      urlBlocklist: ["/gaslight/"],
    },
  });
  if (initResult?.sessionSecureID) {
    setObservabilityContext({ sessionId: initResult.sessionSecureID });
  }
  void captureHighlightSessionId();
}

const root = createRoot(document.getElementById("root"));
root.render(
  <Provider store={store}>
    <StyledEngineProvider injectFirst>
      <ThemeProvider theme={theme}>
        <MuiStylesThemeProvider theme={theme}>
          <CssBaseline />
          <App />
        </MuiStylesThemeProvider>
      </ThemeProvider>
    </StyledEngineProvider>
  </Provider>
);
