/**
 * Client for the alvin-vitals vehicle health service.
 *
 * Kept separate from imaging-client because alvin-vitals is an independent
 * backend service (/vitals/ Socket.IO + GET /health REST), distinct from the
 * imaging-control protocol.
 */

import socketIOClient from "socket.io-client";
import {
  HEALTH_SNAPSHOT_EVENT,
  VITALS_HEALTH_NAMESPACE,
  VITALS_REST_URL,
  VITALS_WS_APIVERSION,
} from "../config";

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

function acquireVitalsSocket() {
  const endpoint = getVitalsEndpoint();
  if (!endpoint) return null;

  const url = `${endpoint.server}${VITALS_HEALTH_NAMESPACE}`;
  const path = `${endpoint.path}socket.io`;
  const key = `${url}|${path}`;

  if (!sharedEntry || sharedEntry.key !== key) {
    if (sharedEntry) {
      try {
        sharedEntry.socket.disconnect();
      } catch (_) {
        /* best effort */
      }
    }
    const socket = socketIOClient(url, {
      path,
      transports: ["websocket"],
    });
    sharedEntry = { socket, refCount: 0, key };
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
