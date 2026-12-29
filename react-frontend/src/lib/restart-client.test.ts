import { afterEach, expect, test, vi } from "vitest";
import { restartServer } from "./restart-client";

afterEach(() => {
  vi.restoreAllMocks();
});

test("issues a POST to the current host's /restart endpoint", async () => {
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({ ok: true, status: 200 } as Response);

  await restartServer();

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy).toHaveBeenCalledWith(
    `https://${globalThis.location.hostname}/restart`,
    {
      method: "POST",
    }
  );
});

test("allows overriding the target hostname", async () => {
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({ ok: true, status: 200 } as Response);

  await restartServer("128.128.184.62");

  expect(fetchSpy).toHaveBeenCalledWith("https://128.128.184.62/restart", {
    method: "POST",
  });
});

test("rejects on non-2xx responses", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: false,
    status: 500,
  } as Response);

  await expect(restartServer("128.128.184.62")).rejects.toThrow(/500/);
});
