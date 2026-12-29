/**
 * Client for the host-level imaging server restart service.
 *
 * Separate from imaging-client: /restart is served by a host-side restart
 * service rather than the Suboptica imaging-control protocol.
 */

import { H } from "highlight.run";
import { SpanStatusCode } from "@opentelemetry/api";
import { getObservabilityAttributes } from "./observability-context";

/**
 * Trigger a fire-and-forget restart of the imaging server on the current host
 * (or `hostname` when overridden). The request is opaque (`no-cors`) and
 * resolves without a readable response.
 */
export async function restartServer(
  hostname: string = globalThis.location.hostname
): Promise<void> {
  const attrs = getObservabilityAttributes();
  H.track("imaging.server.restart", attrs);
  return H.startSpan(
    "imaging.server.restart",
    {
      attributes: {
        ...attrs,
        "server.address": hostname,
      },
    },
    async (span) => {
      try {
        const res = await fetch(`https://${hostname}/restart`, {
          method: "GET",
          mode: "no-cors",
        });
        if (res && typeof res.status === "number" && res.status >= 400) {
          throw new Error(`Restart request failed: HTTP ${res.status}`);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          span?.setAttribute("http.aborted", true);
          throw err;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        span?.recordException(error);
        span?.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
        H.consumeError(error, "Imaging server restart failed", {
          ...attrs,
          hostname,
        });
        throw error;
      }
    }
  );
}
