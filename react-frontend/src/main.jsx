import { createRoot } from 'react-dom/client';
import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider, StyledEngineProvider } from "@mui/material/styles";
import { ThemeProvider as MuiStylesThemeProvider } from "@mui/styles";
import { Provider } from "react-redux";
import { H } from "highlight.run";
import App from "./App";
import { getHighlightConfig } from "./config";
import theme from "./theme";
import store from "./store";

const highlightConfig = getHighlightConfig();
if (highlightConfig.enabled) {
  H.init(highlightConfig.projectId, {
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
