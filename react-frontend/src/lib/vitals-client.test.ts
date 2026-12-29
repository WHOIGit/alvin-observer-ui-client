import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "./observability-context";

type Handler = (...args: any[]) => void;

const sockets: Array<{
  url: string;
  opts: any;
  handlers: Map<string, Set<Handler>>;
  ioHandlers: Map<string, Set<Handler>>;
  io: { on: ReturnType<typeof vi.fn> };
  disconnect: ReturnType<typeof vi.fn>;
  emit: (event: string, ...args: any[]) => void;
  emitIo: (event: string, ...args: any[]) => void;
}> = [];

vi.mock("socket.io-client", () => ({
  default: vi.fn((url: string, opts: any) => {
    const handlers = new Map<string, Set<Handler>>();
    const ioHandlers = new Map<string, Set<Handler>>();
    const socket = {
      url,
      opts,
      handlers,
      ioHandlers,
      io: {
        on: vi.fn((event: string, cb: Handler) => {
          if (!ioHandlers.has(event)) ioHandlers.set(event, new Set());
          ioHandlers.get(event)!.add(cb);
        }),
      },
      on: vi.fn((event: string, cb: Handler) => {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(cb);
      }),
      off: vi.fn((event: string, cb: Handler) => {
        handlers.get(event)?.delete(cb);
      }),
      disconnect: vi.fn(() => {
        for (const cb of handlers.get("disconnect") ?? []) {
          cb("io client disconnect");
        }
      }),
      emit(event: string, ...args: any[]) {
        for (const cb of handlers.get(event) ?? []) cb(...args);
      },
      emitIo(event: string, ...args: any[]) {
        for (const cb of ioHandlers.get(event) ?? []) cb(...args);
      },
    };
    sockets.push(socket);
    return socket;
  }),
}));

import {
  fetchHealthSnapshot,
  subscribeHealthSnapshot,
} from "./vitals-client";

interface RecordedSpan {
  name: string;
  startTime?: number;
  endTime?: number;
  attributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: Error[];
  ended: boolean;
}

function spyManualSpans() {
  const spans: RecordedSpan[] = [];
  vi.spyOn(H, "startManualSpan").mockImplementation(
    (name: string, optsOrCb: any, maybeCb?: any) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      const opts = typeof optsOrCb === "function" ? undefined : optsOrCb;
      const rec: RecordedSpan = {
        name,
        startTime: opts?.startTime,
        attributes: { ...(opts?.attributes ?? {}) },
        exceptions: [],
        ended: false,
      };
      spans.push(rec);
      return cb({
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
        end: (endTime?: number) => {
          rec.ended = true;
          rec.endTime = endTime;
        },
      });
    }
  );
  return spans;
}

const win = window as unknown as {
  WS_ENDPOINTS: Record<string, { server: string; path: string }>;
};
const savedEndpoints = win.WS_ENDPOINTS;

beforeEach(() => {
  sockets.length = 0;
  win.WS_ENDPOINTS = { ...savedEndpoints };
});

afterEach(() => {
  win.WS_ENDPOINTS = savedEndpoints;
  resetObservabilityContext();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("skips opening a socket when the vitals endpoint is unconfigured", () => {
  delete win.WS_ENDPOINTS.vitals;
  const unsub = subscribeHealthSnapshot(() => {});
  expect(sockets).toHaveLength(0);
  unsub();
});

test("shares the vitals socket across subscribers and disconnects on last release", () => {
  win.WS_ENDPOINTS.vitals = {
    server: "https://128.128.184.62",
    path: "/vitals/",
  };

  const receivedA: unknown[] = [];
  const receivedB: unknown[] = [];
  const unsubA = subscribeHealthSnapshot((doc: unknown) => receivedA.push(doc));
  const unsubB = subscribeHealthSnapshot((doc: unknown) => receivedB.push(doc));

  expect(sockets).toHaveLength(1);
  expect(sockets[0].url).toBe("https://128.128.184.62/health");
  expect(sockets[0].opts).toEqual({
    path: "/vitals/socket.io",
    transports: ["websocket"],
  });

  sockets[0].emit("HealthSnapshot", { overall: "ok" });
  expect(receivedA).toEqual([{ overall: "ok" }]);
  expect(receivedB).toEqual([{ overall: "ok" }]);

  unsubA();
  expect(sockets[0].disconnect).not.toHaveBeenCalled();

  unsubB();
  expect(sockets[0].disconnect).toHaveBeenCalledTimes(1);
});

test("fetchHealthSnapshot requests GET /health and returns null on non-OK", async () => {
  expect(await fetchHealthSnapshot("")).toBeNull();

  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ overall: "warn" }),
    } as Response)
    .mockResolvedValueOnce({
      ok: false,
    } as Response);

  expect(await fetchHealthSnapshot("https://128.128.184.62/vitals")).toEqual({
    overall: "warn",
  });
  expect(fetchSpy).toHaveBeenCalledWith(
    "https://128.128.184.62/vitals/health",
    { cache: "no-store", headers: { Accept: "application/json" } }
  );

  expect(
    await fetchHealthSnapshot("https://128.128.184.62/vitals")
  ).toBeNull();
});

test("traces websocket.outage across disconnect, throttled connect_error, and reconnect", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T01:00:00Z"));
  setObservabilityContext({ station: "pilot", dive: "AL5393" });
  win.WS_ENDPOINTS.vitals = {
    server: "https://128.128.184.62",
    path: "/vitals/",
  };

  const spans = spyManualSpans();
  const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
  const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});

  const unsub = subscribeHealthSnapshot(() => {});
  const sock = sockets[0];

  sock.emit("disconnect", "transport close");
  expect(spans).toHaveLength(1);
  expect(spans[0]).toMatchObject({
    name: "websocket.outage",
    ended: false,
    attributes: {
      "alvin.station": "pilot",
      "alvin.dive": "AL5393",
      "network.namespace": "/health",
      "alvin.api_version": "vitals",
      "websocket.disconnect_reason": "transport close",
    },
  });
  expect(trackSpy).toHaveBeenCalledWith("websocket.disconnected", {
    namespace: "/health",
    apiVersion: "vitals",
    reason: "transport close",
    "alvin.station": "pilot",
    "alvin.dive": "AL5393",
  });

  sock.emitIo("reconnect_attempt", 1);
  sock.emit("connect_error", new Error("ECONNREFUSED"));
  vi.advanceTimersByTime(3_000);
  sock.emitIo("reconnect_attempt", 2);
  sock.emit("connect_error", new Error("ECONNREFUSED again"));

  expect(spans[0].exceptions).toHaveLength(2);
  expect(consumeSpy).toHaveBeenCalledTimes(1);
  expect(consumeSpy).toHaveBeenCalledWith(
    expect.any(Error),
    "Socket.IO connect_error",
    {
      "alvin.station": "pilot",
      "alvin.dive": "AL5393",
      namespace: "/health",
      apiVersion: "vitals",
    }
  );

  vi.advanceTimersByTime(2_000);
  sock.emit("connect");

  expect(spans[0]).toMatchObject({
    ended: true,
    status: { code: SpanStatusCode.OK },
    attributes: {
      "outage.duration_ms": 5_000,
      "reconnect.attempts": 2,
    },
  });
  expect(trackSpy).toHaveBeenCalledWith("websocket.reconnected", {
    namespace: "/health",
    apiVersion: "vitals",
    duration_ms: 5_000,
    "alvin.station": "pilot",
    "alvin.dive": "AL5393",
  });

  unsub();
  expect(spans).toHaveLength(1);
});

test("closes open vitals outage span on non-persisted pagehide", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T01:00:00Z"));
  win.WS_ENDPOINTS.vitals = {
    server: "https://128.128.184.62",
    path: "/vitals/",
  };

  const spans = spyManualSpans();
  vi.spyOn(H, "track").mockImplementation(() => {});

  const unsub = subscribeHealthSnapshot(() => {});
  sockets[0].emit("disconnect", "ping timeout");
  vi.advanceTimersByTime(1_500);

  const hideEvt = new Event("pagehide") as PageTransitionEvent;
  Object.defineProperty(hideEvt, "persisted", { value: false });
  window.dispatchEvent(hideEvt);

  expect(spans[0]).toMatchObject({
    ended: true,
    status: { code: SpanStatusCode.ERROR, message: "pagehide" },
    attributes: {
      "outage.duration_ms": 1_500,
      "outage.abandoned_reason": "pagehide",
    },
  });

  unsub();
});
