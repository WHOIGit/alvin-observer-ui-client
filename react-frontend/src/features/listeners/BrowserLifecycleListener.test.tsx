import React from "react";
import { render } from "@testing-library/react";
import { H } from "highlight.run";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "../../lib/observability-context";
import BrowserLifecycleListener from "./BrowserLifecycleListener.jsx";

function spyManualSpans() {
  const spans: Array<{
    name: string;
    options: any;
    attributes: Record<string, unknown>;
    ended: boolean;
    endTime?: unknown;
  }> = [];

  vi.spyOn(H, "startManualSpan").mockImplementation(
    (name: string, optionsOrCb: any, maybeCb?: any) => {
      const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
      const options = typeof optionsOrCb === "function" ? {} : optionsOrCb;
      const rec = {
        name,
        options,
        attributes: { ...(options?.attributes ?? {}) },
        ended: false,
        endTime: undefined as unknown,
      };
      const fakeSpan = {
        setAttribute: (k: string, v: unknown) => {
          rec.attributes[k] = v;
        },
        setAttributes: (attrs: Record<string, unknown>) => {
          Object.assign(rec.attributes, attrs);
        },
        end: (endTime?: unknown) => {
          rec.ended = true;
          rec.endTime = endTime;
        },
      };
      spans.push(rec);
      return cb(fakeSpan);
    }
  );
  return spans;
}

describe("BrowserLifecycleListener", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-18T12:00:00Z"));
    window.sessionStorage.clear();
    setObservabilityContext({ station: "port", dive: "AL5393" });
  });

  afterEach(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    window.sessionStorage.clear();
    vi.useRealTimers();
    resetObservabilityContext();
    vi.restoreAllMocks();
  });

  test("records browser.tab_hidden span across hidden->visible and tracks lifecycle events", () => {
    const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = spyManualSpans();
    const { unmount } = render(<BrowserLifecycleListener />);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(spans).toHaveLength(1);
    expect(spans[0].name).toBe("browser.tab_hidden");
    expect(spans[0].ended).toBe(false);

    vi.advanceTimersByTime(4500);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(spans[0].ended).toBe(true);
    expect(spans[0].attributes).toMatchObject({
      "alvin.station": "port",
      "alvin.dive": "AL5393",
      hidden_duration_ms: 4500,
    });

    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("freeze"));
    document.dispatchEvent(new Event("resume"));

    expect(trackSpy).toHaveBeenCalledWith(
      "browser.offline",
      expect.objectContaining({ "alvin.station": "port" })
    );
    expect(trackSpy).toHaveBeenCalledWith(
      "browser.online",
      expect.objectContaining({ "alvin.station": "port" })
    );
    expect(trackSpy).toHaveBeenCalledWith(
      "browser.freeze",
      expect.objectContaining({ "alvin.station": "port" })
    );
    expect(trackSpy).toHaveBeenCalledWith(
      "browser.resume",
      expect.objectContaining({ "alvin.station": "port" })
    );

    unmount();
  });

  test("emits backdated device.sleep_detected span when wall clock jumps past threshold", () => {
    const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = spyManualSpans();
    const { unmount } = render(<BrowserLifecycleListener />);

    const sleepStart = Date.now();
    // Simulate iPad deep sleep: wall clock advances 30s while performance.now() only advances 2s
    vi.setSystemTime(sleepStart + 30_000);
    vi.advanceTimersByTime(2000);

    const sleepSpan = spans.find((s) => s.name === "device.sleep_detected");
    expect(sleepSpan).toBeDefined();
    expect(sleepSpan!.options.startTime).toBe(sleepStart);
    expect(sleepSpan!.ended).toBe(true);
    expect(sleepSpan!.endTime).toBe(sleepStart + 32_000);
    expect(sleepSpan!.attributes).toMatchObject({
      "alvin.station": "port",
      "sleep.duration_ms": 32_000,
      "sleep.monotonic_ms": 2000,
      "sleep.deep_ms": 30_000,
    });
    expect(trackSpy).toHaveBeenCalledWith(
      "device.sleep_detected",
      expect.objectContaining({
        duration_ms: 32_000,
        monotonic_ms: 2000,
        deep_sleep_ms: 30_000,
      })
    );

    unmount();
  });

  test("detects device sleep immediately on visibility restore without double-counting on next tick", () => {
    const spans = spyManualSpans();
    const { unmount } = render(<BrowserLifecycleListener />);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    const sleepStart = Date.now();
    vi.setSystemTime(sleepStart + 25_000);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    const sleepSpans = spans.filter((s) => s.name === "device.sleep_detected");
    expect(sleepSpans).toHaveLength(1);
    expect(sleepSpans[0].attributes["sleep.duration_ms"]).toBe(25_000);

    // Subsequent 2s interval tick must not re-emit a duplicate sleep span
    vi.advanceTimersByTime(2000);
    expect(spans.filter((s) => s.name === "device.sleep_detected")).toHaveLength(1);

    unmount();
  });

  test("does not emit device.sleep_detected when background tab freezes timers while device stays awake", () => {
    let perfNow = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => perfNow);
    const spans = spyManualSpans();
    const { unmount } = render(<BrowserLifecycleListener />);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    // Simulate 22s tab switch on an awake iPad: timers didn't tick, so wall clock
    // and performance.now() both jump by 22s (drift = 0).
    vi.setSystemTime(Date.now() + 22_000);
    perfNow += 22_000;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(spans.filter((s) => s.name === "browser.tab_hidden")).toHaveLength(1);
    expect(spans.filter((s) => s.name === "device.sleep_detected")).toHaveLength(0);

    unmount();
  });

  test("distinguishes manual reload (pagehide persisted=false) from OS eviction while hidden", () => {
    const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = spyManualSpans();

    // Case 1: Manual reload -> pagehide(persisted=false) fires BEFORE visibilitychange(hidden)
    const first = render(<BrowserLifecycleListener />);
    const hideEvt = new Event("pagehide") as PageTransitionEvent;
    Object.defineProperty(hideEvt, "persisted", { value: false });
    window.dispatchEvent(hideEvt);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    first.unmount();

    expect(window.sessionStorage.getItem("alvin.hidden_state")).toBeNull();

    // Next mount after manual reload does NOT emit browser.tab_evicted_while_hidden
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { type: "reload" } as any,
    ]);
    const second = render(<BrowserLifecycleListener />);
    expect(
      spans.find((s) => s.name === "browser.tab_evicted_while_hidden")
    ).toBeUndefined();
    expect(trackSpy).toHaveBeenCalledWith(
      "browser.manual_reload",
      expect.objectContaining({ "alvin.station": "port" })
    );

    // Case 2: Tab goes hidden (no pagehide), OS evicts backgrounded tab, browser reloads on reopen
    const hiddenAt = Date.now();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(window.sessionStorage.getItem("alvin.hidden_state")).not.toBeNull();
    second.unmount();

    vi.setSystemTime(hiddenAt + 37_000);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    const third = render(<BrowserLifecycleListener />);

    const evictedSpan = spans.find(
      (s) => s.name === "browser.tab_evicted_while_hidden"
    );
    expect(evictedSpan).toBeDefined();
    expect(evictedSpan!.options.startTime).toBe(hiddenAt);
    expect(evictedSpan!.endTime).toBe(hiddenAt + 37_000);
    expect(evictedSpan!.attributes).toMatchObject({
      "alvin.station": "port",
      hidden_duration_ms: 37_000,
    });
    // Read-once: sessionStorage marker is immediately cleared on mount
    expect(window.sessionStorage.getItem("alvin.hidden_state")).toBeNull();

    third.unmount();
  });
});
