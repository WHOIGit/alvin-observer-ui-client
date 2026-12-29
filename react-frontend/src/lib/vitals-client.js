/**
 * Client for the alvin-vitals vehicle health service.
 *
 * Kept separate from imaging-client because alvin-vitals is an independent
 * backend service (/vitals/ Socket.IO + GET /health REST), distinct from the
 * imaging-control protocol.
 */

import socketIOClient from "socket.io-client";
import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import {
  HEALTH_SNAPSHOT_EVENT,
  VITALS_HEALTH_NAMESPACE,
  VITALS_REST_URL,
  VITALS_WS_APIVERSION,
} from "../config";
import { getObservabilityAttributes } from "./observability-context";

const CONNECT_ERROR_THROTTLE_MS = 10_000;

let sharedEntry = null;

function getVitalsEndpoint() {
  return globalThis.WS_ENDPOINTS?.[VITALS_WS_APIVERSION] ?? null;
}

export function getVitalsRestUrl() {
  return globalThis.VITALS_URL ?? VITALS_REST_URL ?? null;
}

export function isVitalsConfigured() {
  return Boolean(getVitalsEndpoint() || getVitalsRestUrl());
}

function createVitalsSocketEntry(url, path, key) {
  const socket = socketIOClient(url, {
    path,
    transports: ["websocket"],
  });

  let outageSpan = null;
  let outageStartedAt = 0;
  let reconnectAttempts = 0;
  let lastErrorAt = -Infinity;

  const closeOutage = (reason = "closed") => {
    if (!outageSpan) return;
    const now = Date.now();
    outageSpan.setAttributes({
      "outage.duration_ms": now - outageStartedAt,
      "outage.abandoned_reason": reason,
    });
    outageSpan.setStatus({ code: SpanStatusCode.ERROR, message: reason });
    outageSpan.end(now);
    outageSpan = null;
  };

  const onPageHide = (event) => {
    if (!event.persisted) {
      closeOutage("pagehide");
    }
  };
  window.addEventListener("pagehide", onPageHide, true);

  const dispose = () => {
    window.removeEventListener("pagehide", onPageHide, true);
    closeOutage("closed");
  };

  socket.on("disconnect", (reason) => {
    if (reason === "io client disconnect") return;
    H.track("websocket.disconnected", {
      namespace: VITALS_HEALTH_NAMESPACE,
      apiVersion: VITALS_WS_APIVERSION,
      reason: String(reason),
      ...getObservabilityAttributes(),
    });
    if (!outageSpan) {
      outageStartedAt = Date.now();
      reconnectAttempts = 0;
      H.startManualSpan(
        "websocket.outage",
        {
          startTime: outageStartedAt,
          attributes: {
            ...getObservabilityAttributes(),
            "network.namespace": VITALS_HEALTH_NAMESPACE,
            "alvin.api_version": VITALS_WS_APIVERSION,
            "websocket.disconnect_reason": String(reason),
          },
        },
        (span) => {
          outageSpan = span;
        }
      );
    }
  });

  socket.io?.on?.("reconnect_attempt", (attempt) => {
    reconnectAttempts = attempt;
  });

  socket.on("connect_error", (err) => {
    const error = err instanceof Error ? err : new Error(String(err));
    outageSpan?.recordException(error);
    const now = Date.now();
    if (now - lastErrorAt >= CONNECT_ERROR_THROTTLE_MS) {
      lastErrorAt = now;
      H.consumeError(error, "Socket.IO connect_error", {
        ...getObservabilityAttributes(),
        namespace: VITALS_HEALTH_NAMESPACE,
        apiVersion: VITALS_WS_APIVERSION,
      });
    }
  });

  socket.on("connect", () => {
    lastErrorAt = -Infinity;
    if (!outageSpan) return;
    const now = Date.now();
    const durationMs = now - outageStartedAt;
    outageSpan.setAttributes({
      "outage.duration_ms": durationMs,
      "reconnect.attempts": reconnectAttempts,
    });
    outageSpan.setStatus({ code: SpanStatusCode.OK });
    outageSpan.end(now);
    outageSpan = null;
    H.track("websocket.reconnected", {
      namespace: VITALS_HEALTH_NAMESPACE,
      apiVersion: VITALS_WS_APIVERSION,
      duration_ms: durationMs,
      ...getObservabilityAttributes(),
    });
  });

  return { socket, refCount: 0, key, dispose };
}

function acquireVitalsSocket() {
  const endpoint = getVitalsEndpoint();
  if (!endpoint) return null;

  const url = `${endpoint.server}${VITALS_HEALTH_NAMESPACE}`;
  const path = `${endpoint.path}socket.io`;
  const key = `${url}|${path}`;

  if (!sharedEntry || sharedEntry.key !== key) {
    if (sharedEntry) {
      sharedEntry.dispose();
      try {
        sharedEntry.socket.disconnect();
      } catch (_) {
        /* best effort */
      }
    }
    sharedEntry = createVitalsSocketEntry(url, path, key);
  }

  const entry = sharedEntry;
  entry.refCount += 1;
  let released = false;

  return {
    socket: entry.socket,
    release() {
      if (released) return;
      released = true;
      if (sharedEntry !== entry) return;
      entry.refCount -= 1;
      if (entry.refCount <= 0) {
        sharedEntry = null;
        entry.dispose();
        try {
          entry.socket.disconnect();
        } catch (_) {
          /* best effort */
        }
      }
    },
  };
}

export function subscribeHealthSnapshot(callback) {
  const acquired = acquireVitalsSocket();
  if (!acquired) return () => {};

  const { socket, release } = acquired;
  socket.on(HEALTH_SNAPSHOT_EVENT, callback);
  return () => {
    try {
      socket.off(HEALTH_SNAPSHOT_EVENT, callback);
    } catch (_) {
      /* socket may already be gone */
    }
    release();
  };
}

export async function fetchHealthSnapshot(baseUrl = getVitalsRestUrl()) {
  if (!baseUrl) return null;
  const res = await fetch(`${baseUrl}/health`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  return res.json();
}
