import React, { useRef } from "react";
import { render } from "@testing-library/react";
import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useVideoStream } from "../features/camera-controls/WebRtcProvider";
import {
  resetObservabilityContext,
  setObservabilityContext,
} from "../lib/observability-context";
import WebRtcPlayer, { STALL_LIMIT, STATS_POLL_MS } from "./webrtcplayer";

class FakeRTCPeerConnection extends EventTarget {
  static instances: FakeRTCPeerConnection[] = [];
  connectionState = "new";
  iceConnectionState = "new";
  iceGatheringState = "complete";
  localDescription: { sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onicecandidateerror: ((e: any) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  ontrack: ((e: any) => void) | null = null;
  onremovetrack: ((e: any) => void) | null = null;
  stats: { framesDecoded?: number; bytesReceived?: number } | null = null;

  constructor() {
    super();
    FakeRTCPeerConnection.instances.push(this);
  }
  addTransceiver() {}
  close() {}
  createOffer() {
    return Promise.resolve({ type: "offer", sdp: "v=0-offer" });
  }
  setLocalDescription(offer: { sdp: string }) {
    this.localDescription = offer;
    return Promise.resolve();
  }
  setRemoteDescription() {
    return Promise.resolve();
  }
  getStats() {
    const map = new Map<string, any>();
    if (this.stats) {
      map.set("v", { type: "inbound-rtp", kind: "video", ...this.stats });
    }
    return Promise.resolve(map);
  }
  setConnectionState(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
  setIceState(state: string) {
    this.iceConnectionState = state;
    this.oniceconnectionstatechange?.();
  }
}

function recordSpans() {
  const spans: Array<{
    name: string;
    attributes: Record<string, unknown>;
    status?: { code: number; message?: string };
    ended: boolean;
  }> = [];
  const makeSpan = (name: string, options?: any) => {
    const rec = {
      name,
      attributes: { ...(options?.attributes ?? {}) },
      status: undefined as { code: number; message?: string } | undefined,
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
      recordException: () => {},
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
      return Promise.resolve(cb(span)).finally(() => span.end());
    }
  );
  return spans;
}

describe("WebRtcPlayer observability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRTCPeerConnection.instances = [];
    setObservabilityContext({ station: "port", dive: "AL5393" });
    vi.stubGlobal("RTCPeerConnection", FakeRTCPeerConnection as any);
    vi.stubGlobal("RTCSessionDescription", function (init: any) {
      return init;
    } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetObservabilityContext();
    vi.restoreAllMocks();
  });

  test.each([
    { trigger: "peer_disconnected", drop: (pc: FakeRTCPeerConnection) => pc.setConnectionState("failed") },
    { trigger: "ice_failed", drop: (pc: FakeRTCPeerConnection) => pc.setIceState("failed") },
  ])("records webrtc.outage across $trigger and recovery", ({ trigger, drop }) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    const trackSpy = vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = recordSpans();

    const player = new WebRtcPlayer("port_mon", "0");
    drop(FakeRTCPeerConnection.instances[0]);

    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      name: "webrtc.outage",
      ended: false,
      attributes: {
        "alvin.station": "port",
        "webrtc.stream": "port_mon",
        "webrtc.drop_trigger": trigger,
      },
    });
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(trackSpy).toHaveBeenCalledWith(
      "webrtc.disconnected",
      expect.objectContaining({ stream: "port_mon", trigger })
    );

    vi.advanceTimersByTime(1500);
    FakeRTCPeerConnection.instances[1].setConnectionState("connected");

    expect(spans[0]).toMatchObject({
      ended: true,
      status: { code: SpanStatusCode.OK },
      attributes: { "outage.duration_ms": 1500, "webrtc.reconnect_attempts": 1 },
    });
    player.close();
  });

  test("traces 6s media watchdog stall and WHEP signaling errors with throttling", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = recordSpans();

    const player = new WebRtcPlayer("port_mon", "0");
    const pc = FakeRTCPeerConnection.instances[0];
    pc.setConnectionState("connected");
    pc.stats = { framesDecoded: 10, bytesReceived: 1000 };

    await vi.advanceTimersByTimeAsync(STATS_POLL_MS); // baseline
    for (let i = 0; i < STALL_LIMIT; i++) {
      await vi.advanceTimersByTimeAsync(STATS_POLL_MS);
    }
    expect(spans[0]).toMatchObject({
      name: "webrtc.outage",
      attributes: { "webrtc.drop_trigger": "media_watchdog_stalled" },
    });

    // Simulate WHEP HTTP 500 twice within 10s throttle window -> reported once
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("down") })
    );
    await player.handleNegotiationNeeded();
    await player.handleNegotiationNeeded();

    const negSpans = spans.filter((s) => s.name === "webrtc.negotiate");
    expect(negSpans).toHaveLength(2);
    expect(negSpans[0].status).toEqual({
      code: SpanStatusCode.ERROR,
      message: "WHEP request failed: 500 down",
    });
    expect(consumeSpy).toHaveBeenCalledTimes(1);

    player.close();
  });

  test("reconnects immediately on BFCache pageshow(persisted=true) and ignores aborted WHEP offers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    vi.spyOn(H, "track").mockImplementation(() => {});
    const spans = recordSpans();

    const player = new WebRtcPlayer("port_mon", "0");
    FakeRTCPeerConnection.instances[0].setConnectionState("connected");

    // Aborted WHEP negotiation must not trigger consumeError or signaling_failed outage
    const abortErr = Object.assign(new Error("The operation was aborted."), {
      name: "AbortError",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(abortErr));
    await player.handleNegotiationNeeded();
    expect(consumeSpy).not.toHaveBeenCalled();
    expect(spans.find((s) => s.name === "webrtc.negotiate")?.attributes).toMatchObject({
      "webrtc.negotiate_aborted": true,
    });
    expect(spans.find((s) => s.name === "webrtc.outage")).toBeUndefined();

    // BFCache pageshow(persisted=true) triggers immediate bfcache_restored reconnect
    const showEvt = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(showEvt, "persisted", { value: true });
    window.dispatchEvent(showEvt);

    const outage = spans.find((s) => s.name === "webrtc.outage");
    expect(outage).toMatchObject({
      ended: false,
      attributes: { "webrtc.drop_trigger": "bfcache_restored" },
    });

    // Non-persisted pagehide closes the in-flight outage span so OTel flush can export it
    const hideEvt = new Event("pagehide") as PageTransitionEvent;
    Object.defineProperty(hideEvt, "persisted", { value: false });
    window.dispatchEvent(hideEvt);
    expect(outage).toMatchObject({
      ended: true,
      attributes: { "webrtc.abandoned_reason": "pagehide" },
    });

    player.close();
  });

  test("ends in-flight webrtc.negotiate span when torn down during ICE gathering", async () => {
    const spans = recordSpans();
    const player = new WebRtcPlayer("port_mon", "0");
    const pc = FakeRTCPeerConnection.instances[0];
    pc.iceGatheringState = "new";

    const pending = player.handleNegotiationNeeded();
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    expect(spans[0]).toMatchObject({ name: "webrtc.negotiate", ended: false });

    player.close();
    await pending;

    expect(spans[0]).toMatchObject({
      name: "webrtc.negotiate",
      ended: true,
      attributes: { "webrtc.negotiate_aborted": true },
    });
  });

  test("consumes RTCPeerConnection icecandidateerror and deduplicates back-to-back peer failures", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    vi.spyOn(H, "track").mockImplementation(() => {});
    recordSpans();

    const player = new WebRtcPlayer("port_mon", "0");
    const pc = FakeRTCPeerConnection.instances[0];

    pc.onicecandidateerror?.({
      errorCode: 701,
      errorText: "STUN host lookup error",
      url: "stun:local",
    });
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(consumeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: "STUN host lookup error (701)" }),
      "WebRTC ICE candidate error",
      expect.objectContaining({
        "alvin.station": "port",
        stream: "port_mon",
        errorCode: "701",
      })
    );

    // Advance past throttle window; simultaneous ICE + connectionState "failed"
    // on one drop emits a single H.consumeError.
    vi.advanceTimersByTime(10_000);
    pc.setIceState("failed");
    pc.setConnectionState("failed");
    expect(consumeSpy).toHaveBeenCalledTimes(2);

    player.close();
  });

  test("useVideoStream consumes HTMLVideoElement MediaErrors and resumes ended video on addtrack", () => {
    const consumeSpy = vi.spyOn(H, "consumeError").mockImplementation(() => {});
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play");
    const stream = new MediaStream();

    function TestSink() {
      const ref = useRef<HTMLVideoElement>(null);
      useVideoStream(ref, stream);
      return React.createElement("video", { id: "videoMain", ref });
    }

    const { container, unmount } = render(React.createElement(TestSink));
    const video = container.querySelector("video")!;
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Simulate MobileSafari ended/paused state after track removal, then addtrack recovery
    Object.defineProperty(video, "ended", { configurable: true, value: true });
    stream.dispatchEvent(new Event("addtrack"));
    expect(playSpy).toHaveBeenCalledTimes(2);

    // Simulate WebKit VideoToolbox decode error (MEDIA_ERR_DECODE = 3)
    Object.defineProperty(video, "error", {
      configurable: true,
      value: { code: 3, message: "VideoToolbox decode failed" },
    });
    video.dispatchEvent(new Event("error"));
    expect(consumeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: "VideoToolbox decode failed" }),
      "Video element error",
      expect.objectContaining({
        "alvin.station": "port",
        "alvin.dive": "AL5393",
        videoId: "videoMain",
        mediaErrorCode: "3",
      })
    );

    unmount();
    video.dispatchEvent(new Event("error"));
    expect(consumeSpy).toHaveBeenCalledTimes(1);
  });
});
