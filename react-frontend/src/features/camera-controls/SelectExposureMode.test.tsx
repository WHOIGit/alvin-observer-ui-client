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
import SelectExposureMode from "./SelectExposureMode.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "invokes setExposureMode on the observed camera when a mode is selected ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      camHeartbeats: {
        [scenario.stationId]: {
          exposure: EXPOSURE_MODES.AUTO,
          isControllable: true,
          camera: "cam-1",
          owner: scenario.owner,
        },
      },
      allCameras: [{ camera: "cam-1", cam_name: "Cam 1" }],
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectExposureMode showLabel="horizontal" />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox"));
    await user.click(getByText("Manual"));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setExposureMode",
        value: EXPOSURE_MODES.MANUAL,
      }),
    ]);
    expect(store.getState().cameraControls.exposureControlsEnabled).toBe(false);
  },
);

test("hides the control when the camera reports a driver fault", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    camHeartbeats: {
      [STATIONS.PORT]: {
        exposure: null,
        isControllable: true,
        camera: "cam-1",
        owner: "port",
        faults: { exposure: true },
      },
    },
    allCameras: [{ camera: "cam-1", cam_name: "Cam 1" }],
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });

  const { container } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectExposureMode showLabel="horizontal" />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(container.firstChild).toBe(null);
});

test("hides the control when the station does not own or cannot control the camera", () => {
  const client = createFakeImagingClient();

  const nonOwnerStore = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    camHeartbeats: {
      [STATIONS.PORT]: {
        exposure: EXPOSURE_MODES.AUTO,
        isControllable: true,
        camera: "cam-1",
        owner: "stbd",
      },
    },
    allCameras: [{ camera: "cam-1", cam_name: "Cam 1" }],
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });

  const nonOwnerView = renderWithProviders(
    <ObservedCameraProvider>
      <SelectExposureMode showLabel="horizontal" />
    </ObservedCameraProvider>,
    { store: nonOwnerStore, client },
  );
  expect(nonOwnerView.container.firstChild).toBe(null);

  const uncontrollableStore = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    camHeartbeats: {
      [STATIONS.PORT]: {
        exposure: EXPOSURE_MODES.AUTO,
        isControllable: false,
        camera: "cam-1",
        owner: "port",
      },
    },
    allCameras: [{ camera: "cam-1", cam_name: "Cam 1" }],
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });

  const uncontrollableView = renderWithProviders(
    <ObservedCameraProvider>
      <SelectExposureMode showLabel="horizontal" />
    </ObservedCameraProvider>,
    { store: uncontrollableStore, client },
  );
  expect(uncontrollableView.container.firstChild).toBe(null);
});
