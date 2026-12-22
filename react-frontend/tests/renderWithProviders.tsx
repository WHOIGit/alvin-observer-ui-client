import React, { ReactElement } from "react";
import { render, RenderOptions } from "@testing-library/react";
import { Provider } from "react-redux";
import type { Store } from "@reduxjs/toolkit";
import { StyledEngineProvider, ThemeProvider, createTheme } from "@mui/material/styles";
import { ThemeProvider as MuiStylesThemeProvider } from "@mui/styles";
import { ImagingClientProvider } from "../src/hooks/useImagingClient";
import type { ImagingClient } from "../src/lib/imaging-client";

type Options = {
  store: Store;
  theme?: any;
  client?: ImagingClient;
} & Omit<RenderOptions, "wrapper">;

export function renderWithProviders(
  ui: ReactElement,
  { store, theme, client, ...options }: Options,
) {
  const muiTheme = theme ?? createTheme();
  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const content = client ? (
      <ImagingClientProvider client={client}>{children}</ImagingClientProvider>
    ) : (
      children
    );
    return (
      <Provider store={store}>
        <StyledEngineProvider injectFirst>
          <ThemeProvider theme={muiTheme}>
            <MuiStylesThemeProvider theme={muiTheme}>{content}</MuiStylesThemeProvider>
          </ThemeProvider>
        </StyledEngineProvider>
      </Provider>
    );
  };

  return render(ui, { wrapper: Wrapper, ...options });
}
