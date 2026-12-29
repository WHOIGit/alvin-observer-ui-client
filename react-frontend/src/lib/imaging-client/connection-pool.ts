/**
 * Shared Socket.IO connection pool, keyed by `${apiVersion}:${namespace}` so
 * the same namespace name can coexist on different backend API versions.
 *
 * This is the only module in the application that may import socket.io-client.
 */

import socketIOClient from "socket.io-client";
import type { Socket } from "socket.io-client";
import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import type { Span } from "@opentelemetry/api";
import {
  getObservabilityAttributes,
  getObservabilitySessionId,
} from "../observability-context";
import { EVENTS } from "./protocol";
import type { WsEndpoints } from "./types";

const CONNECT_ERROR_THROTTLE_MS = 10_000;

export function shouldPropagateWsTraceContext(): boolean {
  return (
    (globalThis as { HIGHLIGHT_CONFIG?: { propagateWsTraceContext?: boolean } })
      .HIGHLIGHT_CONFIG?.propagateWsTraceContext !== false
  );
}

interface PoolEntry {
  socket: Socket;
  refCount: number;
  key: string;
  dispose: () => void;
}

export interface ConnectionPool {
  /**
   * Returns the pooled socket for a namespace, creating it (with refCount 0)
   * if absent. Used for emitting outside a held reference; the entry is
   * adopted by the next acquire() for the same namespace.
   */
  get(namespace?: string, apiVersion?: string): Socket;
  /** Returns the pooled socket only if one currently exists. */
  peek(namespace?: string, apiVersion?: string): Socket | null;
  /**
   * Returns the pooled socket plus a release function. When the last
   * reference is released the connection sends the historical ICS good-bye
   * and disconnects.
   */
  acquire(namespace?: string, apiVersion?: string): { socket: Socket; release: () => void };
  /**
   * Hard teardown: disconnect every pooled socket regardless of reference
   * count, without the good-bye. Outstanding releases become no-ops.
   */
  closeAll(): void;
}

export function createConnectionPool(getEndpoints: () => WsEndpoints): ConnectionPool {
  const pool = new Map<string, PoolEntry>();

  function getOrCreate(namespace: string, apiVersion: string): PoolEntry {
    const key = `${apiVersion}:${namespace}`;
    let entry = pool.get(key);
    if (!entry) {
      const endpoints = getEndpoints();
      const endpoint = endpoints ? endpoints[apiVersion] : undefined;
      if (!endpoint) {
        throw new Error(`No WS_ENDPOINTS entry for API version ${apiVersion}`);
      }
      const socket = socketIOClient(endpoint.server + namespace, {
        path: endpoint.path + "socket.io",
        transports: ["websocket"],
        auth: (cb) => {
          const sid = shouldPropagateWsTraceContext()
            ? getObservabilitySessionId()
            : null;
          cb(sid ? { highlightSessionId: sid } : {});
        },
      });

      let outageSpan: Span | null = null;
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

      const onPageHide = (event: PageTransitionEvent) => {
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
          namespace,
          apiVersion,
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
                "network.namespace": namespace,
                "alvin.api_version": apiVersion,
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
            namespace,
            apiVersion,
          });
        }
      });

      socket.on("connect", () => {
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
        lastErrorAt = -Infinity;
        H.track("websocket.reconnected", {
          namespace,
          apiVersion,
          duration_ms: durationMs,
          ...getObservabilityAttributes(),
        });
      });

      entry = { socket, refCount: 0, key, dispose };
      pool.set(key, entry);
    }
    return entry;
  }

  return {
    get(namespace = "/", apiVersion = "1") {
      return getOrCreate(namespace, apiVersion).socket;
    },

    peek(namespace = "/", apiVersion = "1") {
      return pool.get(`${apiVersion}:${namespace}`)?.socket ?? null;
    },

    acquire(namespace = "/", apiVersion = "1") {
      const entry = getOrCreate(namespace, apiVersion);
      entry.refCount += 1;

      let released = false;
      const release = () => {
        if (released) return;
        released = true;

        // The pool may have been hard-closed since this was acquired.
        if (pool.get(entry.key) !== entry) return;

        entry.refCount -= 1;
        if (entry.refCount <= 0) {
          pool.delete(entry.key);
          entry.dispose();

          // Good bye message to server is a historical part of the ICS
          // protocol, sent before the transport goes down.
          try {
            const client = namespace.startsWith("/")
              ? namespace.slice(1)
              : namespace;
            entry.socket.emit(EVENTS.disconnectEvent, { client });
          } catch (_) {
            /* best effort */
          }

          entry.socket.disconnect();
        }
      };

      return { socket: entry.socket, release };
    },

    closeAll() {
      for (const entry of pool.values()) {
        entry.dispose();
        try {
          entry.socket.disconnect();
        } catch (_) {
          /* best effort */
        }
      }
      pool.clear();
    },
  };
}
