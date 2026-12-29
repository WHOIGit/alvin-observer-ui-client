import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { H } from "highlight.run";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "../lib/observability-context";
import HighlightErrorBoundary from "./HighlightErrorBoundary.jsx";

describe("HighlightErrorBoundary", () => {
  afterEach(() => {
    resetObservabilityContext();
    vi.restoreAllMocks();
  });

  test("reports render errors via H.consumeError, isolates siblings, and recovers on Retry", async () => {
    setObservabilityContext({ station: "pilot", dive: "AL5393" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    let shouldThrow = true;

    function FlakyControl() {
      if (shouldThrow) throw new Error("boom in controls");
      return <div>Controls healthy</div>;
    }

    render(
      <div>
        <HighlightErrorBoundary>
          <FlakyControl />
        </HighlightErrorBoundary>
        <iframe title="sealog" />
      </div>
    );

    expect(screen.getByRole("alert").textContent).toContain("UI encountered an error");
    expect(screen.getByRole("alert").textContent).toContain("boom in controls");
    expect(screen.getByTitle("sealog")).toBeTruthy();
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(consumeSpy.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(consumeSpy.mock.calls[0][1]).toBe("React ErrorBoundary");
    expect(consumeSpy.mock.calls[0][2]).toEqual(
      expect.objectContaining({
        "alvin.station": "pilot",
        "alvin.dive": "AL5393",
        componentStack: expect.stringContaining("FlakyControl"),
      })
    );

    shouldThrow = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("Controls healthy")).toBeTruthy();
  });
});
