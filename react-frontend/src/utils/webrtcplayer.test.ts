import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import WebRtcPlayer, {
  PLAYER_STATUS,
  STALL_LIMIT,
} from "./webrtcplayer";

// jsdom has no WebRTC stack, so stand in just enough of it to exercise the
// reconnection / stall state machine without touching the network.
class FakeRTCPeerConnection extends EventTarget {
  static instances: FakeRTCPeerConnection[] = [];
  connectionState = "new";
  iceConnectionState = "new";
  iceGatheringState = "complete";
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  ontrack: ((e: any) => void) | null = null;
  onremovetrack: ((e: any) => void) | null = null;
  localDescription: { sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  closed = false;
  // configurable inbound-rtp stats for the media watchdog
  stats: { framesDecoded?: number; bytesReceived?: number } | null = null;

  constructor() {
    super();
    FakeRTCPeerConnection.instances.push(this);
  }

  addTransceiver() {}
  close() {
    this.closed = true;
  }
  createOffer() {
    return Promise.resolve({ type: "offer", sdp: "v=0-offer" });
  }
  setLocalDescription(offer: { sdp: string }) {
    this.localDescription = offer;
    return Promise.resolve();
  }
  setRemoteDescription(desc: { type: string; sdp: string }) {
    this.remoteDescription = desc;
    return Promise.resolve();
  }

  getStats() {
    const map = new Map<string, any>();
    if (this.stats) {
      map.set("inbound-video", {
        type: "inbound-rtp",
        kind: "video",
        ...this.stats,
      });
    }
    return Promise.resolve(map);
  }

  // test helper
  setConnectionState(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeRTCPeerConnection.instances = [];
  vi.stubGlobal("RTCPeerConnection", FakeRTCPeerConnection as any);
  vi.stubGlobal("RTCSessionDescription", function (init: any) {
    return init;
  } as any);
});

afterEach(() => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebRtcPlayer reconnection", () => {
  test("starts in connecting state and reports connected", () => {
    const statuses: string[] = [];
    const player = new WebRtcPlayer("stream", "0", {
      onStatusChange: (s) => statuses.push(s),
    });

    expect(player.status).toBe(PLAYER_STATUS.CONNECTING);

    FakeRTCPeerConnection.instances[0].setConnectionState("connected");
    expect(player.status).toBe(PLAYER_STATUS.CONNECTED);
    player.close();
  });

  test("reconnects with a fresh peer connection when the link fails", () => {
    const player = new WebRtcPlayer("stream", "0");
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);

    FakeRTCPeerConnection.instances[0].setConnectionState("failed");
    expect(player.status).toBe(PLAYER_STATUS.RECONNECTING);

    // Backoff timer elapses -> old PC torn down, new one created.
    vi.advanceTimersByTime(1000);
    expect(FakeRTCPeerConnection.instances).toHaveLength(2);
    expect(FakeRTCPeerConnection.instances[0].closed).toBe(true);
    player.close();
  });

  test("does not stack multiple reconnect timers for one outage", () => {
    const player = new WebRtcPlayer("stream", "0");
    const first = FakeRTCPeerConnection.instances[0];

    first.setConnectionState("failed");
    first.setConnectionState("disconnected");
    first.iceConnectionState = "failed";
    first.oniceconnectionstatechange?.();

    vi.advanceTimersByTime(1000);
    // Exactly one new connection, not three.
    expect(FakeRTCPeerConnection.instances).toHaveLength(2);
    player.close();
  });

  test("reconnects when media stalls despite a connected transport", async () => {
    const player = new WebRtcPlayer("stream", "0");
    const pc = FakeRTCPeerConnection.instances[0];
    pc.setConnectionState("connected");

    // Frames advancing: stays healthy.
    pc.stats = { framesDecoded: 10, bytesReceived: 1000 };
    await vi.advanceTimersByTimeAsync(2000); // baseline sample
    pc.stats = { framesDecoded: 25, bytesReceived: 2000 };
    await vi.advanceTimersByTimeAsync(2000); // progressed
    expect(player.status).toBe(PLAYER_STATUS.CONNECTED);

    // Freeze: identical counters every poll -> stall after STALL_LIMIT polls.
    for (let i = 0; i < STALL_LIMIT; i++) {
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(player.status).toBe(PLAYER_STATUS.RECONNECTING);

    await vi.advanceTimersByTimeAsync(1000); // backoff -> fresh PC
    expect(FakeRTCPeerConnection.instances).toHaveLength(2);
    player.close();
  });

  test("a stream that receives bytes but no frames is not treated as stalled", async () => {
    const player = new WebRtcPlayer("stream", "0");
    const pc = FakeRTCPeerConnection.instances[0];
    pc.setConnectionState("connected");

    // framesDecoded never moves (no sink decoding), but bytes keep arriving.
    let bytes = 1000;
    pc.stats = { framesDecoded: 0, bytesReceived: bytes };
    for (let i = 0; i < STALL_LIMIT + 3; i++) {
      bytes += 500;
      pc.stats = { framesDecoded: 0, bytesReceived: bytes };
      await vi.advanceTimersByTimeAsync(2000);
    }

    expect(player.status).toBe(PLAYER_STATUS.CONNECTED);
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);
    player.close();
  });

  test("close() stops further reconnection", () => {
    const player = new WebRtcPlayer("stream", "0");
    const first = FakeRTCPeerConnection.instances[0];

    first.setConnectionState("failed");
    player.close();

    vi.advanceTimersByTime(10000);
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);
    expect(player.status).toBe(PLAYER_STATUS.CLOSED);
  });

  test("reconnects immediately on BFCache pageshow(persisted=true)", () => {
    const player = new WebRtcPlayer("stream", "0");
    const first = FakeRTCPeerConnection.instances[0];
    first.setConnectionState("connected");

    // Non-persisted pageshow (initial load) leaves the connected peer alone.
    const initialShow = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(initialShow, "persisted", { value: false });
    window.dispatchEvent(initialShow);
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);

    // Restoring from BFCache tears down and reconnects immediately without
    // waiting for ICE timeout or the reconnect backoff timer.
    const bfcacheShow = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(bfcacheShow, "persisted", { value: true });
    window.dispatchEvent(bfcacheShow);

    expect(first.closed).toBe(true);
    expect(FakeRTCPeerConnection.instances).toHaveLength(2);
    expect(player.status).toBe(PLAYER_STATUS.RECONNECTING);
    player.close();
  });

  test("ignores late SDP responses and errors from superseded peers", async () => {
    const player = new WebRtcPlayer("stream", "0");

    let resolveFirstFetch!: (res: any) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
    );

    const pendingNegotiation = player.handleNegotiationNeeded();
    for (let i = 0; i < 6 && !resolveFirstFetch; i++) {
      await Promise.resolve();
    }

    // Reconnect replaces `first` with `second` while `first`'s WHEP POST is in flight.
    player.reconnectNow();
    const second = FakeRTCPeerConnection.instances[1];

    resolveFirstFetch({
      ok: true,
      status: 200,
      text: () => Promise.resolve("v=0-stale-answer"),
    });
    await pendingNegotiation;

    expect(second.remoteDescription).toBeNull();
    expect(player.reconnectTimer).toBeNull();
    player.close();
  });

  test("dispatches addtrack on shared MediaStream when replacement tracks attach and unmute", () => {
    const player = new WebRtcPlayer("stream", "0");
    const pc = FakeRTCPeerConnection.instances[0];
    let addTrackEvents = 0;
    player.mediastream.addEventListener("addtrack", () => {
      addTrackEvents += 1;
    });

    const track = Object.assign(new EventTarget(), { stop: vi.fn() });
    pc.ontrack?.({ track });
    expect(addTrackEvents).toBe(1);

    track.dispatchEvent(new Event("unmute"));
    expect(addTrackEvents).toBe(2);
    player.close();
  });

  test("reconnects immediately on wake after deep hardware sleep drift while leaving brief locks untouched", () => {
    let perfNow = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => perfNow);
    vi.setSystemTime(new Date("2026-09-18T12:00:00Z"));

    const player = new WebRtcPlayer("stream", "0");
    const first = FakeRTCPeerConnection.instances[0];
    first.setConnectionState("connected");

    // Hidden without hardware sleep: wall clock and performance.now() advance together -> untouched.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.setSystemTime(Date.now() + 15_000);
    perfNow += 15_000;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);

    // Hardware sleep while hidden (performance.now() paused relative to wall clock):
    // reconnects immediately on wake without waiting for the stats watchdog.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.setSystemTime(Date.now() + 34_000);
    perfNow += 18_000;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(first.closed).toBe(true);
    expect(FakeRTCPeerConnection.instances).toHaveLength(2);
    player.close();
  });

  test("sets cache: no-store on WHEP and RTSPtoWeb SDP offer fetches", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, text: async () => "v=0-answer" })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => btoa("v=0-answer"),
      });
    vi.stubGlobal("fetch", fetchMock);

    const player = new WebRtcPlayer("stream", "0");
    await player.sendWhepOffer("v=0-offer");
    await player.sendRtspToWebOffer("v=0-offer");

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      cache: "no-store",
    });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "POST",
      cache: "no-store",
    });
    player.close();
  });
});
