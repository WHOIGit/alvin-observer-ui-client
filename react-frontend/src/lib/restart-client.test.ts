import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import { afterEach, expect, test, vi } from "vitest";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "./observability-context";
import { restartServer } from "./restart-client";

afterEach(() => {
  resetObservabilityContext();
  vi.restoreAllMocks();
});

test("issues a no-cors GET to the current host's /restart endpoint and traces span", async () => {
  setObservabilityContext({ station: "pilot", dive: "AL5393" });
  const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
  let spanName = "";
  let spanAttrs: Record<string, unknown> = {};
  let spanEnded = false;
  vi.spyOn(H, "startSpan").mockImplementation(
    (name: string, optsOrCb: any, maybeCb?: any) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      const opts = typeof optsOrCb === "function" ? undefined : optsOrCb;
      spanName = name;
      spanAttrs = { ...(opts?.attributes ?? {}) };
      const out = cb({
        setAttribute: (k: string, v: unknown) => {
          spanAttrs[k] = v;
        },
        recordException: () => {},
        setStatus: () => {},
      });
      return Promise.resolve(out).finally(() => {
        spanEnded = true;
      });
    }
  );
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({} as Response);

  await restartServer();

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy).toHaveBeenCalledWith(
    `https://${globalThis.location.hostname}/restart`,
    {
      method: "GET",
      mode: "no-cors",
    }
  );
  expect(trackSpy).toHaveBeenCalledWith("imaging.server.restart", {
    "alvin.station": "pilot",
    "alvin.dive": "AL5393",
  });
  expect(spanName).toBe("imaging.server.restart");
  expect(spanEnded).toBe(true);
  expect(spanAttrs).toMatchObject({
    "alvin.station": "pilot",
    "alvin.dive": "AL5393",
    "server.address": globalThis.location.hostname,
  });
});

test("allows overriding the target hostname", async () => {
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({} as Response);

  await restartServer("128.128.184.62");

  expect(fetchSpy).toHaveBeenCalledWith("https://128.128.184.62/restart", {
    method: "GET",
    mode: "no-cors",
  });
});

test("records span error and reports H.consumeError when restart fetch fails", async () => {
  setObservabilityContext({ station: "pilot", dive: "AL5393" });
  const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
  let recordedStatus: { code: number; message?: string } | undefined;
  const recordedExceptions: Error[] = [];
  vi.spyOn(H, "startSpan").mockImplementation(
    (_name: string, optsOrCb: any, maybeCb?: any) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return cb({
        setAttribute: () => {},
        recordException: (e: Error) => recordedExceptions.push(e),
        setStatus: (s: { code: number; message?: string }) => {
          recordedStatus = s;
        },
      });
    }
  );
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Load failed"));

  await expect(restartServer("128.128.184.62")).rejects.toThrow("Load failed");

  expect(recordedExceptions).toHaveLength(1);
  expect(recordedStatus).toEqual({
    code: SpanStatusCode.ERROR,
    message: "Load failed",
  });
  expect(consumeSpy).toHaveBeenCalledWith(
    expect.any(TypeError),
    "Imaging server restart failed",
    {
      "alvin.station": "pilot",
      "alvin.dive": "AL5393",
      hostname: "128.128.184.62",
    }
  );
});
