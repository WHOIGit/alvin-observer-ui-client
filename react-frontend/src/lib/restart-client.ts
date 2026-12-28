/**
 * Client for the host-level imaging server restart service.
 *
 * Separate from imaging-client: /restart is served by a host-side restart
 * service rather than the Suboptica imaging-control protocol.
 */

/**
 * Trigger a fire-and-forget restart of the imaging server on the current host
 * (or `hostname` when overridden). The request is opaque (`no-cors`) and
 * resolves without a readable response.
 */
export async function restartServer(
  hostname: string = globalThis.location.hostname
): Promise<void> {
  await fetch(`https://${hostname}/restart`, {
    method: "GET",
    mode: "no-cors",
    cache: "no-store",
  });
}
