import { H } from "highlight.run";
import { SpanStatusCode, context, propagation } from "@opentelemetry/api";
import { toSocketIo } from "@mswjs/socket.io-binding";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  EXPOSURE_MODES,
  STATIONS,
  ZOOM_CONTROLS,
  createImagingClient,
} from "./index";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "../observability-context";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { getInterceptor, resetInterceptor } from "../../../tests/ws-interceptor";

interface RecordedSpan {
  name: string;
  attributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: Error[];
  ended: boolean;
}

function recordSpans() {
  const spans: RecordedSpan[] = [];
  const makeSpan = (name: string, options?: any) => {
    const rec: RecordedSpan = {
      name,
      attributes: { ...(options?.attributes ?? {}) },
      exceptions: [],
      ended: false,
    };
    spans.push(rec);
    return {
      setAttribute: (k: string, v: unknown) => {
        rec.attributes[k] = v;
      },
      setAttributes: (attrs: Record<string, unknown>) => {
        Object.assign(rec.attributes, attrs);
      },
      setStatus: (s: { code: number; message?: string }) => {
        rec.status = s;
      },
      recordException: (e: Error) => {
        rec.exceptions.push(e);
      },
      end: () => {
        rec.ended = true;
      },
    };
  };

  vi.spyOn(H, "startManualSpan").mockImplementation(
    (name: string, optsOrCb: any, maybeCb?: any) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      const opts = typeof optsOrCb === "function" ? undefined : optsOrCb;
      return cb(makeSpan(name, opts));
    }
  );
  vi.spyOn(H, "startSpan").mockImplementation(
    (name: string, optsOrCb: any, maybeCb?: any) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      const opts = typeof optsOrCb === "function" ? undefined : optsOrCb;
      const span = makeSpan(name, opts);
      try {
        const out = cb(span);
        return out && typeof out.finally === "function"
          ? out.finally(() => span.end())
          : (span.end(), out);
      } catch (err) {
        span.end();
        throw err;
      }
    }
  );
  return spans;
}

describe("imaging-client observability", () => {
  beforeEach(() => {
    setObservabilityContext({ station: "port", dive: "AL5393" });
    (window as any).HIGHLIGHT_CONFIG = {
      enabled: false,
      propagateWsTraceContext: false,
    };
  });

  afterEach(() => {
    resetObservabilityContext();
    resetInterceptor();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("traces discrete OK and ERR commands, pilot delegation, and gates traceparent", async () => {
    const spans = recordSpans();
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    const injectSpy = vi
      .spyOn(propagation, "inject")
      .mockImplementation((ctx, carrier: any) => {
        carrier.traceparent = "00-1234-5678-01";
        const sid = propagation.getBaggage(ctx)?.getEntry("highlight.session_id")?.value;
        if (sid) carrier.baggage = `highlight.session_id=${sid}`;
      });

    let expectCmd!: () => Promise<any>;
    const h = createSocketIoHarness((_h, expectEmit) => {
      expectCmd = () => expectEmit("newCameraCommand");
    });

    const client = createImagingClient();
    const release = client.station(STATIONS.PORT).acquire();
    await h.connected;

    // 1. OK command (_trace disabled when propagateWsTraceContext is false)
    const p1 = expectCmd();
    const cmd1 = client
      .station(STATIONS.PORT)
      .camera("port_brow_4k")
      .setExposureMode(EXPOSURE_MODES.MANUAL);
    const wire1 = (await p1).args[0];
    expect(wire1).not.toHaveProperty("_trace");
    expect(wire1).not.toHaveProperty("traceparent");
    h.emit({ event: "newCameraCommand", namespace: "/port" } as any, {
      eventId: cmd1.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    await cmd1;

    expect(spans[0]).toMatchObject({
      name: "imaging.command.setExposureMode",
      ended: true,
      status: { code: SpanStatusCode.OK },
      attributes: {
        "alvin.station": "port",
        "alvin.target.station": "port",
        "alvin.dive": "AL5393",
        "alvin.camera.id": "port_brow_4k",
        "alvin.command.action": "EXP",
        "alvin.command.value": "MAN",
      },
    });

    // 2. ERR receipt reports H.consumeError even on unawaited fire-and-forget call
    //    + delegated pilot command tags actor vs target station + traceparent/baggage enabled
    setObservabilityContext({ station: "pilot", sessionId: "sess-pilot-42" });
    (window as any).HIGHLIGHT_CONFIG.propagateWsTraceContext = true;
    const pilot = client.station(STATIONS.PILOT);
    await new Promise<void>((resolve) => {
      const unsub = pilot.onConnectionStatus(({ status }) => {
        if (status === "connected") {
          queueMicrotask(() => {
            unsub();
            resolve();
          });
        }
      });
    });
    const releasePilot = pilot.acquire();
    const p2 = expectCmd();
    const cmd2 = pilot.record("port_brow_4k", { as: STATIONS.PORT });
    const wire2 = (await p2).args[0];
    expect(wire2._trace).toEqual({
      traceparent: "00-1234-5678-01",
      baggage: "highlight.session_id=sess-pilot-42",
    });
    expect(wire2).not.toHaveProperty("traceparent");
    expect(injectSpy).toHaveBeenCalled();

    h.emit({ event: "newCameraCommand", namespace: "/pilot" } as any, {
      eventId: cmd2.eventId,
      receipt: { command: "COVP", status: "ERR" },
    });
    await expect(cmd2).rejects.toThrow("Camera command record failed: ERR");

    expect(spans[1]).toMatchObject({
      name: "imaging.command.record",
      ended: true,
      status: { code: SpanStatusCode.ERROR },
      attributes: {
        "alvin.station": "pilot",
        "alvin.target.station": "port",
      },
    });
    expect(consumeSpy).toHaveBeenCalledWith(
      expect.any(Error),
      "Camera command failed",
      expect.objectContaining({ station: "pilot", targetStation: "port", status: "ERR" })
    );

    releasePilot();
    release();
    client.close();
  });

  test("groups continuous startPanTilt and drive holds into single flat gesture spans", async () => {
    vi.useFakeTimers();
    const spans = recordSpans();
    const client = createImagingClient();
    const cam = client.station(STATIONS.PORT).camera("port_patz");

    const pt = cam.startPanTilt({ actionType: "start", position: { x: 1, y: 2 } });
    vi.advanceTimersByTime(350); // 3 x 100ms keepalives
    pt.end({ actionType: "end", position: { x: 1, y: 2 } });

    const drive = cam.drive("zoom");
    drive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 3);
    drive.stop();
    vi.advanceTimersByTime(20);

    expect(spans.map((s) => s.name)).toEqual([
      "imaging.gesture.panTilt",
      "imaging.gesture.zoom",
    ]);
    expect(spans[0]).toMatchObject({
      ended: true,
      attributes: { "alvin.gesture.tick_count": 5, "alvin.gesture.error_count": 0 },
    });
    expect(spans[1]).toMatchObject({
      ended: true,
      attributes: { "alvin.gesture.tick_count": 2, "alvin.gesture.error_count": 0 },
    });

    client.close();
  });

  test("closes unacknowledged command spans on 15s timeout and 256-cap eviction", () => {
    vi.useFakeTimers();
    const spans = recordSpans();
    const client = createImagingClient();
    const cam = client.station(STATIONS.PORT).camera("port_brow_4k");

    cam.setIso("400");
    expect(spans[0].ended).toBe(false);
    vi.advanceTimersByTime(15_000);
    expect(spans[0]).toMatchObject({
      ended: true,
      status: { code: SpanStatusCode.ERROR },
      attributes: { "alvin.command.abandoned_reason": "timeout" },
    });

    for (let i = 0; i < 257; i++) cam.setShutter("1/60");
    expect(spans[1]).toMatchObject({
      ended: true,
      attributes: { "alvin.command.abandoned_reason": "evicted" },
    });

    client.close();
  });

  test("traces v1.5 encoder REST errors", async () => {
    const spans = recordSpans();
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("busy", { status: 409 })
    );

    const client = createImagingClient();
    await expect(client.restartEncoder("port_mon_enc")).rejects.toThrow("HTTP 409");
    expect(spans[0]).toMatchObject({
      name: "imaging.encoder.restart_encoder",
      ended: true,
      status: { code: SpanStatusCode.ERROR },
    });
    expect(consumeSpy).toHaveBeenCalledWith(
      expect.any(Error),
      "Encoder restart_encoder failed",
      {
        "alvin.station": "port",
        "alvin.dive": "AL5393",
        encoder: "port_mon_enc",
        action: "restart_encoder",
      }
    );

    client.close();
  });

  test("records websocket.outage span across unexpected disconnect and reconnect", async () => {
    const spans = recordSpans();
    const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
    let wsClient!: { close(): void };
    getInterceptor().on("connection", (conn) => {
      wsClient = conn.client;
    });
    createSocketIoHarness();

    const client = createImagingClient();
    const statuses: string[] = [];
    const unsub = client
      .station(STATIONS.PORT)
      .onConnectionStatus(({ status }) => statuses.push(status));
    await vi.waitFor(() => expect(statuses).toEqual(["connected"]));

    wsClient.close();
    await vi.waitFor(
      () => expect(statuses).toEqual(["connected", "disconnected", "connected"]),
      { timeout: 4000 }
    );

    const outage = spans.find((s) => s.name === "websocket.outage");
    expect(outage).toMatchObject({
      ended: true,
      status: { code: SpanStatusCode.OK },
      attributes: {
        "network.namespace": "/port",
        "alvin.api_version": "1",
      },
    });
    expect(trackSpy).toHaveBeenCalledWith(
      "websocket.disconnected",
      expect.objectContaining({ namespace: "/port" })
    );
    expect(trackSpy).toHaveBeenCalledWith(
      "websocket.reconnected",
      expect.objectContaining({ namespace: "/port" })
    );

    unsub();
    client.close();
  });

  test("injects _trace carrier across discrete commands and continuous gestures", () => {
    vi.useFakeTimers();
    recordSpans();
    setObservabilityContext({ sessionId: "sess-gesture-99" });
    (window as any).HIGHLIGHT_CONFIG.propagateWsTraceContext = true;

    const injected: Array<{ sessionId?: string; carrier: Record<string, unknown> }> = [];
    vi.spyOn(propagation, "inject").mockImplementation((ctx, carrier: any) => {
      const sid = propagation.getBaggage(ctx)?.getEntry("highlight.session_id")?.value;
      carrier.traceparent = "00-aaaa-bbbb-01";
      if (sid) carrier.baggage = `highlight.session_id=${sid}`;
      injected.push({ sessionId: sid, carrier });
    });

    const client = createImagingClient();
    const cam = client.station(STATIONS.PORT).camera("port_patz");

    const discrete = cam.setIso("800");
    expect(discrete.payload._trace).toEqual({
      traceparent: "00-aaaa-bbbb-01",
      baggage: "highlight.session_id=sess-gesture-99",
    });

    const pt = cam.startPanTilt({ actionType: "start", position: { x: 1, y: 2 } });
    vi.advanceTimersByTime(100);
    pt.end({ actionType: "end", position: { x: 1, y: 2 } });

    const drive = cam.drive("zoom");
    const zoomCmd = drive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 2);
    drive.stop();
    vi.advanceTimersByTime(20);

    expect(zoomCmd.payload._trace).toEqual({
      traceparent: "00-aaaa-bbbb-01",
      baggage: "highlight.session_id=sess-gesture-99",
    });
    expect(injected.length).toBe(6);
    expect(injected.every((item) => item.sessionId === "sess-gesture-99")).toBe(true);

    // Pre-existing highlight.session_id baggage is preserved rather than overwritten.
    const preCtx = propagation.setBaggage(
      context.active(),
      propagation.createBaggage({
        "highlight.session_id": { value: "sess-existing" },
      })
    );
    const activeSpy = vi.spyOn(context, "active").mockReturnValue(preCtx);
    try {
      const cmd = cam.setShutter("1/125");
      expect(cmd.payload._trace?.baggage).toBe("highlight.session_id=sess-existing");
    } finally {
      activeSpy.mockRestore();
    }

    client.close();
  });

  test("passes highlightSessionId via Socket.IO auth callback only when propagation and sessionId are active", async () => {
    const seenAuth: Array<Record<string, unknown>> = [];
    getInterceptor().on("connection", (conn: any) => {
      const io = toSocketIo(conn);
      io.setAuthorizer((_nsp, auth) => {
        seenAuth.push(auth);
        return true;
      });
    });

    // 1. Enabled + sessionId present -> sends highlightSessionId
    setObservabilityContext({ sessionId: "sess-ws-1" });
    (window as any).HIGHLIGHT_CONFIG.propagateWsTraceContext = true;
    const client1 = createImagingClient();
    const statuses1: string[] = [];
    const unsub1 = client1
      .station(STATIONS.PORT)
      .onConnectionStatus(({ status }) => statuses1.push(status));
    await vi.waitFor(() => expect(statuses1).toEqual(["connected"]));
    unsub1();
    client1.close();

    // 2. Disabled propagation -> sends empty auth even with sessionId set
    (window as any).HIGHLIGHT_CONFIG.propagateWsTraceContext = false;
    const client2 = createImagingClient();
    const statuses2: string[] = [];
    const unsub2 = client2
      .station(STATIONS.STARBOARD)
      .onConnectionStatus(({ status }) => statuses2.push(status));
    await vi.waitFor(() => expect(statuses2).toEqual(["connected"]));
    unsub2();
    client2.close();

    // 3. Enabled propagation + no sessionId -> sends empty auth
    resetObservabilityContext();
    (window as any).HIGHLIGHT_CONFIG.propagateWsTraceContext = true;
    const client3 = createImagingClient();
    const statuses3: string[] = [];
    const unsub3 = client3
      .station(STATIONS.PILOT)
      .onConnectionStatus(({ status }) => statuses3.push(status));
    await vi.waitFor(() => expect(statuses3).toEqual(["connected"]));
    unsub3();
    client3.close();

    expect(seenAuth).toEqual([
      { highlightSessionId: "sess-ws-1" },
      {},
      {},
    ]);
  });
});
