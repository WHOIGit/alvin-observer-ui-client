import { afterEach, describe, expect, test } from "vitest";
import { getHighlightConfig } from "../config";
import { shouldPropagateWsTraceContext } from "./imaging-client/connection-pool";
import {
  getObservabilityAttributes,
  getObservabilitySessionId,
  resetObservabilityContext,
  setObservabilityContext,
} from "./observability-context";

describe("observability-context and config", () => {
  const originalHighlightConfig = (window as { HIGHLIGHT_CONFIG?: unknown })
    .HIGHLIGHT_CONFIG;

  afterEach(() => {
    resetObservabilityContext();
    (window as { HIGHLIGHT_CONFIG?: unknown }).HIGHLIGHT_CONFIG =
      originalHighlightConfig;
  });

  test("tracks and resets highlight sessionId alongside station/dive/cruise", () => {
    expect(getObservabilitySessionId()).toBeNull();

    setObservabilityContext({
      station: "port",
      dive: "AL5393",
      cruise: "AT50-20",
      sessionId: "sess-abc-123",
    });
    expect(getObservabilitySessionId()).toBe("sess-abc-123");
    expect(getObservabilityAttributes()).toEqual({
      "alvin.station": "port",
      "alvin.dive": "AL5393",
      "alvin.cruise": "AT50-20",
    });

    setObservabilityContext({ station: "pilot" });
    expect(getObservabilitySessionId()).toBe("sess-abc-123");

    resetObservabilityContext();
    expect(getObservabilitySessionId()).toBeNull();
    expect(getObservabilityAttributes()).toEqual({});
  });

  test("getHighlightConfig and shouldPropagateWsTraceContext default to true while honoring false", () => {
    delete (window as { HIGHLIGHT_CONFIG?: unknown }).HIGHLIGHT_CONFIG;
    expect(getHighlightConfig().propagateWsTraceContext).toBe(true);
    expect(shouldPropagateWsTraceContext()).toBe(true);

    (window as { HIGHLIGHT_CONFIG?: unknown }).HIGHLIGHT_CONFIG = {
      enabled: true,
    };
    expect(getHighlightConfig().propagateWsTraceContext).toBe(true);
    expect(shouldPropagateWsTraceContext()).toBe(true);

    (window as { HIGHLIGHT_CONFIG?: unknown }).HIGHLIGHT_CONFIG = {
      enabled: true,
      propagateWsTraceContext: false,
    };
    expect(getHighlightConfig().propagateWsTraceContext).toBe(false);
    expect(shouldPropagateWsTraceContext()).toBe(false);
  });
});
