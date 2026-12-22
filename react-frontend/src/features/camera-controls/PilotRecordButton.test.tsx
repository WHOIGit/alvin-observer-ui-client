import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import PilotRecordButton from "./PilotRecordButton.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

test.each([
  [STATIONS.PORT, /Record port Source/i, "cam-port"],
  [STATIONS.STARBOARD, /Record stbd Source/i, "cam-stbd"],
])("delegates record for %s on the pilot station", (station, label, expectedCam) => {
  vi.useFakeTimers();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    camHeartbeats: {
      [STATIONS.PORT]: { camera: "cam-port" },
      [STATIONS.STARBOARD]: { camera: "cam-stbd" },
    },
  });

  const { getByRole } = renderWithProviders(
    <ObservedCameraProvider station={station}>
      <PilotRecordButton />
    </ObservedCameraProvider>,
    { store, client },
  );

  fireEvent.click(getByRole("button", { name: label }));
  expect(client.station(STATIONS.PILOT).record).toHaveBeenCalledWith(
    expectedCam,
    { as: station },
  );
});

test("disables button when mirrored heartbeat reports no camera", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PILOT });

  const { getByRole } = renderWithProviders(
    <ObservedCameraProvider station={STATIONS.PORT}>
      <PilotRecordButton />
    </ObservedCameraProvider>,
    { store, client },
  );

  const btn = getByRole("button", { name: /Record port Source/i }) as HTMLButtonElement;
  expect(btn.disabled).toBe(true);
});
