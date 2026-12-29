import React from "react";
import { Box, Button, Typography } from "@mui/material";
import { H } from "highlight.run";
import { getObservabilityAttributes } from "../lib/observability-context";

export default class HighlightErrorBoundary extends React.Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    H.consumeError(
      error instanceof Error ? error : new Error(String(error)),
      "React ErrorBoundary",
      {
        ...getObservabilityAttributes(),
        componentStack: info?.componentStack ?? "",
      }
    );
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message =
      this.state.error instanceof Error
        ? this.state.error.message
        : String(this.state.error || "Unexpected error");

    return (
      <Box
        role="alert"
        sx={{
          bgcolor: "#1a1a1a",
          color: "#fff",
          p: 2,
          borderBottom: "1px solid #444",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
        }}
      >
        <Box>
          <Typography variant="subtitle2">
            {this.props.title ?? "UI encountered an error"}
          </Typography>
          <Typography variant="body2" sx={{ color: "#ccc" }}>
            {message}
          </Typography>
        </Box>
        <Box sx={{ display: "flex", gap: 1 }}>
          <Button variant="outlined" color="inherit" size="small" onClick={this.handleRetry}>
            Retry
          </Button>
          <Button
            variant="contained"
            color="error"
            size="small"
            onClick={() => window.location.reload()}
          >
            Reload
          </Button>
        </Box>
      </Box>
    );
  }
}
