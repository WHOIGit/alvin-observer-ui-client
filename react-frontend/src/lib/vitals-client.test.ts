import { afterEach, beforeEach, expect, test, vi } from "vitest";

const sockets: Array<{
  url: string;
  opts: any;
  handlers: Map<string, Set<(...args: any[]) => void>>;
  disconnect: ReturnType<typeof vi.fn>;
}> = [];

vi.mock("socket.io-client", () => ({
  default: vi.fn((url: string, opts: any) => {
    const handlers = new Map<string, Set<(...args: any[]) => void>>();
    const socket = {
      url,
      opts,
      handlers,
      on: vi.fn((event: string, cb: (...args: any[]) => void) => {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(cb);
      }),
      off: vi.fn((event: string, cb: (...args: any[]) => void) => {
        handlers.get(event)?.delete(cb);
      }),
      disconnect: vi.fn(),
    };
    sockets.push(socket);
    return socket;
  }),
}));

import {
  fetchHealthSnapshot,
  subscribeHealthSnapshot,
} from "./vitals-client";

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

  for (const cb of sockets[0].handlers.get("HealthSnapshot") ?? []) {
    cb({ overall: "ok" });
  }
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
