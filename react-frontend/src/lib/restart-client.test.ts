import { afterEach, expect, test, vi } from "vitest";
import { restartServer } from "./restart-client";

afterEach(() => {
  vi.restoreAllMocks();
});

test("issues a no-cors GET to the current host's /restart endpoint", async () => {
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({} as Response);

  await restartServer();

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy).toHaveBeenCalledWith(
    `https://${globalThis.location.hostname}/restart`,
    {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
    }
  );
});

test("allows overriding the target hostname", async () => {
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({} as Response);

  await restartServer("128.128.184.62");

  expect(fetchSpy).toHaveBeenCalledWith("https://128.128.184.62/restart", {
    method: "GET",
    mode: "no-cors",
    cache: "no-store",
  });
});
