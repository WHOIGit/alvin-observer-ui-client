import { H } from "highlight.run";
import { afterEach, describe, expect, test, vi } from "vitest";
import { STATIONS, ZOOM_CONTROLS, createImagingClient } from "./index";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "../observability-context";
import { resetInterceptor } from "../../../tests/ws-interceptor";

const TRACEPARENT_RE = /^00-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-0[0-3]$/;

describe("highlight.run + @opentelemetry/api global registry compatibility", () => {
  const origWorker = globalThis.Worker;
  const origCreateObjectURL = URL.createObjectURL;

  afterEach(() => {
    globalThis.Worker = origWorker;
    URL.createObjectURL = origCreateObjectURL;
    resetObservabilityContext();
    resetInterceptor();
    vi.restoreAllMocks();
  });

  test("real H.init() + unmocked @opentelemetry/api injects W3C traceparent and baggage", () => {
    // jsdom lacks Web Worker and URL.createObjectURL, which Highlight constructs on init.
    globalThis.Worker = class {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      postMessage() {}
      terminate() {}
      addEventListener() {}
      removeEventListener() {}
    } as unknown as typeof Worker;
    URL.createObjectURL ??= () => "blob:highlight-worker";

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 200 })
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    Object.defineProperty(navigator, "webdriver", {
      value: false,
      configurable: true,
    });

    (window as any).HIGHLIGHT_CONFIG = {
      enabled: true,
      projectId: "1",
      environment: "test",
      backendUrl: "http://127.0.0.1:9999/public",
      otlpEndpoint: "http://127.0.0.1:9999/otel",
      propagateWsTraceContext: true,
    };

    const initResult = H.init("1", {
      environment: "test",
      serviceName: "alvin-observer-ui-client",
      backendUrl: "http://127.0.0.1:9999/public",
      otlpEndpoint: "http://127.0.0.1:9999/otel",
      disableSessionRecording: true,
      disableBackgroundRecording: true,
      disableConsoleRecording: true,
      networkRecording: { enabled: false },
    });
    expect(initResult?.sessionSecureID).toBeTruthy();
    setObservabilityContext({ sessionId: initResult!.sessionSecureID });

    // Do NOT mock H.startManualSpan, context.active, or propagation.inject:
    // if @opentelemetry/api's minor version exceeds highlight.run's bundled
    // @opentelemetry/api (globalThis[Symbol.for("opentelemetry.js.api.1")]),
    // getGlobal() rejects the global registry and propagation.inject() no-ops.
    const client = createImagingClient({
      endpoints: {
        "1": { server: "http://127.0.0.1:9999", path: "/api/v1/" },
        "1.5": { server: "http://127.0.0.1:9999", path: "/api/v1.5/" },
      },
    });
    const cam = client.station(STATIONS.PORT).camera("port_patz");

    const discrete = cam.setIso("800");
    expect(discrete.payload._trace?.traceparent).toMatch(TRACEPARENT_RE);
    expect(discrete.payload._trace?.baggage).toBe(
      `highlight.session_id=${encodeURIComponent(initResult!.sessionSecureID)}`
    );

    const drive = cam.drive("zoom");
    const zoomCmd = drive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 2);
    expect(zoomCmd.payload._trace?.traceparent).toMatch(TRACEPARENT_RE);
    expect(zoomCmd.payload._trace?.baggage).toBe(
      `highlight.session_id=${encodeURIComponent(initResult!.sessionSecureID)}`
    );

    client.close();
  });
});
