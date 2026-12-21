import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ENCODER_KEYS } from "../../config.js";
import { getSharedImagingClient, STATIONS } from "../../lib/imaging-client";
import { ObservedCameraProvider } from "../camera-controls/ObservedCameraProvider";
import { WebRtcProvider } from "../camera-controls/WebRtcProvider";
import RouterControlContainer from "./RouterControlContainer.jsx";

afterEach(() => {
  cleanup();
  getSharedImagingClient().close();
});

test("renders encoder actions for each configured encoder", async () => {
  const h = createSocketIoHarness();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
  });

  const { getByRole } = renderWithProviders(
    <WebRtcProvider>
      <ObservedCameraProvider>
        <RouterControlContainer />
      </ObservedCameraProvider>
    </WebRtcProvider>,
    { store },
  );

  await h.connected;

  const encoders = Object.values(ENCODER_KEYS);
  expect(encoders.length).toBeGreaterThan(0);
  for (const encoder of encoders) {
    expect(
      getByRole("button", { name: `Restart encoder ${encoder}` }),
    ).toBeTruthy();
    expect(getByRole("button", { name: `Reboot ${encoder}` })).toBeTruthy();
  }
});
