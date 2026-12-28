import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { ThemeProvider as MuiStylesThemeProvider } from "@mui/styles";

const restartServerMock = vi.fn(() => Promise.resolve());
vi.mock("../../lib/restart-client", () => ({
  restartServer: () => restartServerMock(),
}));

import RestartButton from "./RestartButton";

const theme = createTheme();

function renderRestartButton() {
  return render(
    <ThemeProvider theme={theme}>
      <MuiStylesThemeProvider theme={theme}>
        <RestartButton />
      </MuiStylesThemeProvider>
    </ThemeProvider>
  );
}

let rafQueue: Map<number, FrameRequestCallback>;
let nextRafId: number;
let savedLocation: Location;
let reloadMock: ReturnType<typeof vi.fn>;

function flushAnimationFrames() {
  const callbacks = Array.from(rafQueue.values());
  rafQueue.clear();
  callbacks.forEach((cb) => cb(performance.now()));
}

function advanceHoldMs(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
    flushAnimationFrames();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));
  restartServerMock.mockClear();

  rafQueue = new Map();
  nextRafId = 1;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafQueue.delete(id);
  });

  savedLocation = window.location;
  reloadMock = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...savedLocation, reload: reloadMock },
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: savedLocation,
  });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("tapping via touch shows the 'PRESS & HOLD' nudge without restarting and auto-hides after 10s", () => {
  renderRestartButton();
  const btn = screen.getByRole("button", { name: "Hold 5 seconds to restart" });
  const hint = screen.getByText("PRESS & HOLD", { selector: "div" });

  // Hidden initially.
  expect(hint.getAttribute("aria-hidden")).toBe("true");
  expect(hint.style.opacity).toBe("0");

  // Non-passive touchstart cancels synthetic compatibility mouse events on MobileSafari.
  const touchStart = new Event("touchstart", { bubbles: true, cancelable: true });
  act(() => {
    btn.dispatchEvent(touchStart);
  });
  expect(touchStart.defaultPrevented).toBe(true);

  advanceHoldMs(120);

  act(() => {
    fireEvent.touchEnd(window);
  });

  expect(restartServerMock).not.toHaveBeenCalled();
  expect(hint.getAttribute("aria-hidden")).toBe("false");
  expect(hint.style.opacity).toBe("1");

  // Remains visible before the 10s timeout, then fades out at 10s.
  act(() => {
    vi.advanceTimersByTime(9900);
  });
  expect(hint.style.opacity).toBe("1");

  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(hint.getAttribute("aria-hidden")).toBe("true");
  expect(hint.style.opacity).toBe("0");
});

test("a short mouse click shows 'PRESS & HOLD' and a new press immediately dismisses it", () => {
  renderRestartButton();
  const btn = screen.getByRole("button", { name: "Hold 5 seconds to restart" });
  const hint = screen.getByText("PRESS & HOLD", { selector: "div" });

  act(() => {
    fireEvent.mouseDown(btn, { button: 0 });
  });
  advanceHoldMs(800);
  act(() => {
    fireEvent.mouseUp(window);
  });

  expect(restartServerMock).not.toHaveBeenCalled();
  expect(hint.style.opacity).toBe("1");

  // Pressing again clears the lingering nudge immediately.
  act(() => {
    fireEvent.mouseDown(btn, { button: 0 });
  });
  expect(hint.style.opacity).toBe("0");

  act(() => {
    fireEvent.mouseUp(window);
  });
});

test("ignores non-primary mouse buttons", () => {
  renderRestartButton();
  const btn = screen.getByRole("button", { name: "Hold 5 seconds to restart" });
  const hint = screen.getByText("PRESS & HOLD", { selector: "div" });

  act(() => {
    fireEvent.mouseDown(btn, { button: 2 });
    fireEvent.mouseUp(window);
  });

  expect(hint.style.opacity).toBe("0");
  expect(restartServerMock).not.toHaveBeenCalled();
});

test("stays below MUI drawer z-index at rest and only elevates above modal z-index once armed", () => {
  renderRestartButton();
  const btn = screen.getByRole("button", { name: "Hold 5 seconds to restart" });
  const hint = screen.getByText("PRESS & HOLD", { selector: "div" });

  // At rest: auto z-index on button; hint uses theme.zIndex.appBar (< drawer).
  expect(window.getComputedStyle(btn).zIndex).toBe("auto");
  expect(Number(window.getComputedStyle(hint).zIndex)).toBe(theme.zIndex.appBar);
  expect(Number(window.getComputedStyle(hint).zIndex)).toBeLessThan(
    theme.zIndex.drawer
  );

  act(() => {
    fireEvent.mouseDown(btn, { button: 0 });
  });

  // Unarmed (< 3.5s): still auto z-index.
  advanceHoldMs(2000);
  expect(window.getComputedStyle(btn).zIndex).toBe("auto");

  // Armed (>= 3.5s): elevates above redOverlay (modal - 1) and sparks (modal).
  advanceHoldMs(1600);
  expect(Number(window.getComputedStyle(btn).zIndex)).toBe(
    theme.zIndex.modal + 1
  );

  // Releasing just shy of 5s (at 4.9s) aborts, restores resting z-index, and nudges.
  advanceHoldMs(1300);
  act(() => {
    fireEvent.mouseUp(window);
  });
  expect(restartServerMock).not.toHaveBeenCalled();
  expect(window.getComputedStyle(btn).zIndex).toBe("auto");
  expect(hint.style.opacity).toBe("1");
});

test("holding the full 5 seconds charges and fires restartServer on release without nudging", async () => {
  renderRestartButton();
  const btn = screen.getByRole("button", { name: "Hold 5 seconds to restart" });
  const hint = screen.getByText("PRESS & HOLD", { selector: "div" });

  const touchStart = new Event("touchstart", { bubbles: true, cancelable: true });
  act(() => {
    btn.dispatchEvent(touchStart);
  });

  // Held past 5s: charged, but must wait for release before firing.
  advanceHoldMs(5100);
  expect(restartServerMock).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.touchEnd(window);
  });

  expect(restartServerMock).toHaveBeenCalledTimes(1);
  expect(reloadMock).toHaveBeenCalledTimes(1);
  expect(hint.style.opacity).toBe("0");
});
