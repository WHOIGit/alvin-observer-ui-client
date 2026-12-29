/**
 * Client for the host-level imaging server restart service.
 *
 * Separate from imaging-client: /restart is served by a host-side restart
 * service rather than the Suboptica imaging-control protocol.
 */

/**
 * Trigger a restart of the imaging server on the current host (or `hostname`
 * when overridden).
 */
export async function restartServer(
  hostname: string = globalThis.location.hostname
): Promise<void> {
  const response = await fetch(`https://${hostname}/restart`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`Restart failed: HTTP ${response.status}`);
  }
}
