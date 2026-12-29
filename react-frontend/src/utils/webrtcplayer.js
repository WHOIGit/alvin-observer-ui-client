import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import { getObservabilityAttributes } from "../lib/observability-context";

// Possible values passed to the optional `onStatusChange` callback.
export const PLAYER_STATUS = {
  CONNECTING: "connecting",
  CONNECTED: "connected",
  RECONNECTING: "reconnecting",
  CLOSED: "closed",
};

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 10000;
// Wall-clock minus performance.now() drift (ms) while hidden that indicates
// the OS suspended the monotonic uptime clock for hardware sleep.
const DEEP_SLEEP_DRIFT_MS = 1000;
const ERROR_THROTTLE_MS = 10_000;

// Media-progress watchdog. The peer connection can stay "connected" at the
// ICE/transport level while zero frames actually decode (a frozen picture),
// which the connection-state handlers never see. Poll getStats() and force a
// reconnect when neither decoded frames nor received bytes advance. (Received
// bytes are checked too so a warm-but-unrendered stream — RTP still arriving,
// no <video> sink decoding it — isn't mistaken for a stall.)
export const STATS_POLL_MS = 2000;
export const STALL_LIMIT = 3; // consecutive idle polls (~6s) before reconnecting

export default class WebRtcPlayer {
  static server = "http://127.0.0.1:8083";
  static protocol = "whep";
  static urlTemplate = "/stream/{stream}/channel/{channel}/webrtc/whep";

  server = null;
  protocol = null;
  urlTemplate = null;
  stream = null;
  channel = null;

  webrtc = null;
  mediastream = null;

  // Reconnection / status state. The peer connection has no retry of its own,
  // so an ICE drop (common on a flaky shipboard/sub link) would otherwise
  // freeze the video forever. We watch the connection and re-offer with backoff.
  status = "idle";
  onStatusChange = null;
  closed = false;
  reconnectTimer = null;
  reconnectAttempts = 0;
  hiddenClock = null;
  outageSpan = null;
  outageStartedAt = 0;
  lastNegotiateErrorAt = -Infinity;
  lastPeerErrorAt = -Infinity;

  // Media-progress watchdog state.
  statsTimer = null;
  lastSample = null;
  stalledChecks = 0;

  constructor(stream, channel, { onStatusChange = null } = {}) {
    this.server = WebRtcPlayer.server;
    this.protocol = WebRtcPlayer.protocol;
    this.urlTemplate = WebRtcPlayer.urlTemplate;
    this.stream = stream;
    this.channel = channel;
    this.onStatusChange = onStatusChange;

    // One stable MediaStream for the player's lifetime: reconnects swap the
    // peer connection and its tracks, but consumers that attached this stream
    // keep rendering without re-wiring.
    this.mediastream = new MediaStream();

    window.addEventListener("pageshow", this.handlePageShow);
    window.addEventListener("pagehide", this.handlePageHide, true);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);

    this.play();
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    if (this.onStatusChange) {
      try {
        this.onStatusChange(status);
      } catch (_) {}
    }
  }

  // BFCache freezes JS while closing the underlying sockets; on restore,
  // RTCPeerConnection continues reporting "connected" until ICE times out.
  handlePageShow = (event) => {
    this.hiddenClock = null;
    if (!this.closed && event.persisted) {
      this.reconnectNow("bfcache_restored");
    }
  };

  // End in-flight outage spans in capture phase before OTel's pagehide flush.
  handlePageHide = (event) => {
    if (!event.persisted && this.outageSpan) {
      const now = Date.now();
      this.outageSpan.setAttributes({
        "outage.duration_ms": now - this.outageStartedAt,
        "webrtc.abandoned_reason": "pagehide",
      });
      this.outageSpan.setStatus({ code: SpanStatusCode.ERROR, message: "pagehide" });
      this.outageSpan.end(now);
      this.outageSpan = null;
    }
  };

  // Detect hardware sleep via wall-clock vs. monotonic uptime drift. If the
  // device stayed awake while hidden (drift ~0), leave the live connection
  // alone; if the OS put the hardware to sleep (pausing performance.now() and
  // tearing down sockets) for less than WebRTC's STUN timeout, RTCPeerConnection
  // still reports "connected" on wake and would otherwise wait for the stats
  // watchdog before reconnecting.
  handleVisibilityChange = () => {
    if (this.closed) return;
    const nowWall = Date.now();
    const nowPerf = performance.now();
    if (document.visibilityState === "hidden") {
      this.hiddenClock = { wall: nowWall, perf: nowPerf };
      return;
    }
    if (document.visibilityState === "visible" && this.hiddenClock) {
      const drift =
        nowWall - this.hiddenClock.wall - (nowPerf - this.hiddenClock.perf);
      this.hiddenClock = null;
      if (drift > DEEP_SLEEP_DRIFT_MS) {
        this.reconnectNow("deep_sleep_wake");
      }
    }
  };

  handleConnectionStateChange = () => {
    if (!this.webrtc) return;
    const state = this.webrtc.connectionState;
    if (state === "connected") {
      if (this.outageSpan) {
        const now = Date.now();
        const durationMs = now - this.outageStartedAt;
        this.outageSpan.setAttributes({
          "outage.duration_ms": durationMs,
          "webrtc.reconnect_attempts": this.reconnectAttempts,
        });
        this.outageSpan.setStatus({ code: SpanStatusCode.OK });
        this.outageSpan.end(now);
        this.outageSpan = null;
        H.track("webrtc.reconnected", {
          stream: this.stream,
          channel: this.channel,
          duration_ms: durationMs,
          reconnect_attempts: this.reconnectAttempts,
          ...getObservabilityAttributes(),
        });
      }
      this.reconnectAttempts = 0;
      this.lastNegotiateErrorAt = -Infinity;
      this.lastPeerErrorAt = -Infinity;
      this.setStatus(PLAYER_STATUS.CONNECTED);
    } else if (
      state === "failed" ||
      state === "disconnected" ||
      state === "closed"
    ) {
      this.scheduleReconnect("peer_disconnected");
      if (state === "failed") {
        this.reportPeerError(
          new Error(`RTCPeerConnection failed (${this.stream})`),
          "WebRTC peer connection failed",
          { connectionState: state }
        );
      }
    }
  };

  handleIceConnectionStateChange = () => {
    if (!this.webrtc) return;
    const state = this.webrtc.iceConnectionState;
    if (state === "failed" || state === "disconnected") {
      this.scheduleReconnect("ice_failed");
      if (state === "failed") {
        this.reportPeerError(
          new Error(`RTCPeerConnection ICE failed (${this.stream})`),
          "WebRTC peer connection failed",
          { iceConnectionState: state }
        );
      }
    }
  };

  handleIceCandidateError = (event) => {
    const code = event?.errorCode;
    const text = event?.errorText || "ICE candidate error";
    this.reportPeerError(
      new Error(`${text}${code != null ? ` (${code})` : ""}`),
      "WebRTC ICE candidate error",
      {
        ...(code != null ? { errorCode: String(code) } : {}),
        ...(event?.url ? { url: String(event.url) } : {}),
      }
    );
  };

  reportPeerError(err, contextMessage, extra = {}) {
    this.outageSpan?.recordException(err);
    const now = Date.now();
    if (now - this.lastPeerErrorAt >= ERROR_THROTTLE_MS) {
      this.lastPeerErrorAt = now;
      H.consumeError(err, contextMessage, {
        ...getObservabilityAttributes(),
        stream: String(this.stream ?? ""),
        ...extra,
      });
    }
  }

  // --- media-progress watchdog -------------------------------------------

  startStatsMonitor() {
    this.stopStatsMonitor();
    this.lastSample = null;
    this.stalledChecks = 0;
    if (typeof setInterval !== "function") return;
    this.statsTimer = setInterval(() => {
      void this.checkMediaProgress();
    }, STATS_POLL_MS);
  }

  stopStatsMonitor() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  async checkMediaProgress() {
    if (this.closed || !this.webrtc) return;
    // Only meaningful once the transport claims to be up.
    if (this.webrtc.connectionState !== "connected") return;
    if (typeof this.webrtc.getStats !== "function") return;

    let frames = null;
    let bytes = null;
    try {
      const report = await this.webrtc.getStats();
      report.forEach((stat) => {
        if (
          stat.type === "inbound-rtp" &&
          (stat.kind === "video" || stat.mediaType === "video")
        ) {
          if (typeof stat.framesDecoded === "number") frames = stat.framesDecoded;
          if (typeof stat.bytesReceived === "number") bytes = stat.bytesReceived;
        }
      });
    } catch (_) {
      return;
    }

    if (frames === null && bytes === null) return;
    const sample = { frames: frames ?? 0, bytes: bytes ?? 0 };

    // First sample just establishes a baseline.
    if (this.lastSample === null) {
      this.lastSample = sample;
      this.stalledChecks = 0;
      return;
    }

    const progressed =
      sample.frames > this.lastSample.frames ||
      sample.bytes > this.lastSample.bytes;
    this.lastSample = sample;

    if (progressed) {
      this.stalledChecks = 0;
      return;
    }

    this.stalledChecks += 1;
    if (this.stalledChecks >= STALL_LIMIT) {
      console.warn(
        `webRTC - media stalled for ${this.stream} (connected but no frames), reconnecting`
      );
      this.stopStatsMonitor();
      this.scheduleReconnect("media_watchdog_stalled");
    }
  }

  // -----------------------------------------------------------------------

  beginOutage(trigger) {
    if (this.outageSpan) return;
    this.outageStartedAt = Date.now();
    H.startManualSpan(
      "webrtc.outage",
      {
        startTime: this.outageStartedAt,
        attributes: {
          ...getObservabilityAttributes(),
          "webrtc.stream": this.stream ?? "",
          "webrtc.channel": this.channel ?? "",
          "webrtc.drop_trigger": trigger,
        },
      },
      (span) => {
        this.outageSpan = span;
      }
    );
    H.track("webrtc.disconnected", {
      stream: this.stream,
      channel: this.channel,
      trigger,
      ...getObservabilityAttributes(),
    });
  }

  scheduleReconnect(trigger = "unknown") {
    if (this.closed) return;
    this.beginOutage(trigger);
    if (this.reconnectTimer) return;

    this.stopStatsMonitor();
    this.setStatus(PLAYER_STATUS.RECONNECTING);
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** this.reconnectAttempts,
      RECONNECT_MAX_MS
    );
    this.reconnectAttempts += 1;
    console.warn(
      `webRTC - scheduling reconnect for ${this.stream} in ${delay}ms (attempt ${this.reconnectAttempts})`
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      this.teardownPeer();
      this.play();
    }, delay);
  }

  // Tear down and renegotiate immediately, bypassing any pending backoff
  // timer (used when the page wakes or returns from BFCache).
  reconnectNow(trigger = "unknown") {
    if (this.closed) return;
    this.beginOutage(trigger);
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.setStatus(PLAYER_STATUS.RECONNECTING);
    this.play();
  }

  // Close the current peer connection and release its tracks, keeping the
  // shared MediaStream object intact (used between reconnect attempts).
  teardownPeer() {
    this.stopStatsMonitor();
    if (this.mediastream) {
      this.mediastream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {}
        this.mediastream.removeTrack(track);
      });
    }
    if (!this.webrtc) return;
    const pc = this.webrtc;
    this.webrtc = null;
    try {
      pc.ontrack = null;
      pc.onremovetrack = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicecandidateerror = null;
      pc.close();
      // pc.close() does not fire icegatheringstatechange; wake any in-flight
      // waitForIceGatheringComplete(pc) so its webrtc.negotiate span can close.
      pc.dispatchEvent(new Event("icegatheringstatechange"));
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      H.consumeError(err, "WebRTC teardown failed", {
        ...getObservabilityAttributes(),
        stream: String(this.stream ?? ""),
      });
    }
  }

  getStreamUrl() {
    const template = this.urlTemplate
      .replaceAll("{stream}", this.stream ?? "")
      .replaceAll("{channel}", this.channel ?? "");
    return `${this.server}${template}`;
  }

  async play() {
    if (this.closed) return;

    // Always start from a clean peer connection so reconnect attempts don't
    // stack RTCPeerConnections or leave stale tracks attached.
    const isReconnect =
      this.status === PLAYER_STATUS.RECONNECTING || this.reconnectAttempts > 0;
    this.teardownPeer();
    this.setStatus(
      isReconnect ? PLAYER_STATUS.RECONNECTING : PLAYER_STATUS.CONNECTING
    );

    if (!this.mediastream) this.mediastream = new MediaStream();

    this.webrtc = new RTCPeerConnection({
      iceServers: [],
      sdpSemantics: "unified-plan",
    });

    this.webrtc.onnegotiationneeded = this.handleNegotiationNeeded.bind(this);
    this.webrtc.ontrack = this.handleTrack.bind(this);
    this.webrtc.onremovetrack = this.removeTrack.bind(this);
    this.webrtc.onconnectionstatechange = this.handleConnectionStateChange;
    this.webrtc.oniceconnectionstatechange = this.handleIceConnectionStateChange;
    this.webrtc.onicecandidateerror = this.handleIceCandidateError;

    this.webrtc.addTransceiver("video", {
      direction: "recvonly",
    });

    this.startStatsMonitor();
  }

  async waitForIceGatheringComplete(pc) {
    if (!pc || pc.iceGatheringState === "complete") {
      return;
    }

    await new Promise((resolve) => {
      const checkState = () => {
        if (this.webrtc !== pc || pc.iceGatheringState === "complete") {
          pc.removeEventListener("icegatheringstatechange", checkState);
          resolve();
        }
      };

      pc.addEventListener("icegatheringstatechange", checkState);
    });
  }

  handleNegotiationNeeded() {
    const pc = this.webrtc;
    if (!pc || this.closed) return Promise.resolve();

    return H.startSpan(
      "webrtc.negotiate",
      {
        attributes: {
          ...getObservabilityAttributes(),
          "webrtc.stream": this.stream ?? "",
          "webrtc.channel": this.channel ?? "",
          "webrtc.protocol": this.protocol ?? "",
        },
      },
      async (span) => {
        try {
          const offer = await pc.createOffer({
            offerToReceiveAudio: false,
            offerToReceiveVideo: true,
          });
          await pc.setLocalDescription(offer);
          await this.waitForIceGatheringComplete(pc);
          if (this.webrtc !== pc) {
            span.setAttribute("webrtc.negotiate_aborted", true);
            return;
          }

          const response = await this.sendOffer(pc.localDescription.sdp);
          if (this.webrtc !== pc) {
            span.setAttribute("webrtc.negotiate_aborted", true);
            return;
          }
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: "answer",
              sdp: response,
            })
          );
        } catch (error) {
          if (
            this.closed ||
            this.webrtc !== pc ||
            error?.name === "AbortError"
          ) {
            span.setAttribute("webrtc.negotiate_aborted", true);
            return;
          }
          // A failed signalling exchange (e.g. the stream server is down) never
          // produces an ICE state change, so reconnect must be driven from here.
          const err = error instanceof Error ? error : new Error(String(error));
          span.recordException(err);
          span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
          const now = Date.now();
          if (now - this.lastNegotiateErrorAt >= ERROR_THROTTLE_MS) {
            this.lastNegotiateErrorAt = now;
            H.consumeError(err, "WebRTC negotiation failed", {
              ...getObservabilityAttributes(),
              stream: String(this.stream ?? ""),
              protocol: String(this.protocol ?? ""),
            });
          }
          this.scheduleReconnect("signaling_failed");
        }
      }
    );
  }

  async sendOffer(sdp) {
    switch (this.protocol) {
      case "whep":
        return this.sendWhepOffer(sdp);
      case "rtsptoweb":
        return this.sendRtspToWebOffer(sdp);
      default:
        throw new Error(`Unsupported video stream protocol: ${this.protocol}`);
    }
  }

  async sendWhepOffer(sdp) {
    const response = await fetch(this.getStreamUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/sdp",
      },
      body: sdp,
    });
    const body = await response.text();

    if (!response.ok) {
      throw new Error(`WHEP request failed: ${response.status} ${body}`);
    }

    return body;
  }

  async sendRtspToWebOffer(sdp) {
    const formData = new FormData();
    formData.append("data", btoa(sdp));

    const response = await fetch(this.getStreamUrl(), {
      method: "POST",
      body: formData,
    });
    const body = await response.text();

    if (!response.ok) {
      throw new Error(`RTSPtoWeb request failed: ${response.status} ${body}`);
    }

    return atob(body);
  }

  notifyStreamUpdated() {
    this.mediastream?.dispatchEvent(new Event("addtrack"));
  }

  handleTrack(event) {
    if (!this.mediastream) return;
    const track = event.track;
    this.mediastream.addTrack(track);
    // Script-driven MediaStream.addTrack() does not fire a native `addtrack`
    // event. Notify <video> sinks both on attachment and when the first frame
    // unmutes the track so MobileSafari exits the `ended`/`paused` state left
    // behind by teardownPeer().
    this.notifyStreamUpdated();
    track.addEventListener(
      "unmute",
      () => {
        if (this.mediastream?.getTracks().includes(track)) {
          this.notifyStreamUpdated();
        }
      },
      { once: true }
    );
  }

  removeTrack(event) {
    if (this.mediastream) this.mediastream.removeTrack(event.track);
  }

  close() {
    this.closed = true;
    window.removeEventListener("pageshow", this.handlePageShow);
    window.removeEventListener("pagehide", this.handlePageHide, true);
    document.removeEventListener(
      "visibilitychange",
      this.handleVisibilityChange
    );
    if (this.outageSpan) {
      const now = Date.now();
      this.outageSpan.setAttributes({
        "outage.duration_ms": now - this.outageStartedAt,
        "webrtc.closed": true,
      });
      this.outageSpan.setStatus({ code: SpanStatusCode.ERROR, message: "closed" });
      this.outageSpan.end(now);
      this.outageSpan = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownPeer();
    this.mediastream = null;
    this.setStatus(PLAYER_STATUS.CLOSED);
  }

  static setServer(serv) {
    this.server = serv;
  }

  static setProtocol(protocol) {
    this.protocol = (protocol || "whep").toLowerCase();
  }

  static setUrlTemplate(urlTemplate) {
    this.urlTemplate =
      urlTemplate || "/stream/{stream}/channel/{channel}/webrtc/whep";
  }
}
