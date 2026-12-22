import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createFakeImagingClient,
  STATION_SCENARIOS,
} from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { EXPOSURE_MODES, STATIONS } from "../../lib/imaging-client";
import SelectShutterMode from "./SelectShutterMode.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "invokes setShutter on the observed camera when a shutter option is selected ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      currentCamData: { SHU: ["1/60", "1/120", "1/240"] },
      camHeartbeats: {
        [scenario.stationId]: {
          exposure: EXPOSURE_MODES.MANUAL,
          shutter: "1/60",
        },
      },
      exposureControlsEnabled: true,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectShutterMode />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox"));
    await user.click(getByText("Shutter: 1/120"));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setShutter",
        value: "1/120",
      }),
    ]);
  },
);

test.each([EXPOSURE_MODES.AUTO, EXPOSURE_MODES.IRIS_PRIORITY])(
  "disables the shutter selector in %s exposure mode",
  (exposure) => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PORT,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      currentCamData: { SHU: ["1/60", "1/120", "1/240"] },
      camHeartbeats: {
        [STATIONS.PORT]: { exposure, shutter: "1/60" },
      },
      exposureControlsEnabled: true,
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectShutterMode />
      </ObservedCameraProvider>,
      { store, client },
    );

    expect(getByRole("combobox").getAttribute("aria-disabled")).toBe("true");
  },
);

test("renders nothing when camera heartbeat or settings data is null", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    currentCamData: null,
    camHeartbeats: {
      [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, shutter: "1/60" },
    },
  });

  const { container } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectShutterMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(container.firstChild).toBe(null);
});
