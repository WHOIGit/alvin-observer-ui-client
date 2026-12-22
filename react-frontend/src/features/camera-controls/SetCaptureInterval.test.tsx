import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import SetCaptureInterval from "./SetCaptureInterval.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

const realError = console.error;
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((...args) => {
    if (args.join(" ").includes("act(")) realError(...args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

function setup(captureInterval: string) {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    camHeartbeats: { [STATIONS.PORT]: { capture_interval: captureInterval } },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <SetCaptureInterval />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { cam: client.station(STATIONS.PORT).camera(null), ...view };
}

test("sets selected capture interval on Start", async () => {
  const user = userEvent.setup();
  const { cam, getByRole } = setup("0");

  await user.click(getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: "20 secs" }));
  await user.click(getByRole("button", { name: "Start" }));

  expect(cam.setCaptureInterval).toHaveBeenCalledWith("20");
});

test("stops capture interval with 0 on Stop", async () => {
  const user = userEvent.setup();
  const { cam, getByRole } = setup("20");

  await user.click(getByRole("button", { name: "Stop" }));

  expect(cam.setCaptureInterval).toHaveBeenCalledWith("0");
});
