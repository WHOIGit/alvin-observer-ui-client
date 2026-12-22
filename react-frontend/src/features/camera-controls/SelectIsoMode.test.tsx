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
import SelectIsoMode from "./SelectIsoMode.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "invokes setIso on the observed camera when an ISO option is selected ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      currentCamData: { ISO: ["100", "200", "400"] },
      camHeartbeats: {
        [scenario.stationId]: { exposure: EXPOSURE_MODES.MANUAL, iso: "100" },
      },
      exposureControlsEnabled: true,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectIsoMode />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox"));
    await user.click(getByText("ISO: 400"));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setIso",
        value: "400",
      }),
    ]);
  },
);

test.each([
  EXPOSURE_MODES.AUTO,
  EXPOSURE_MODES.SHUTTER_PRIORITY,
  EXPOSURE_MODES.IRIS_PRIORITY,
])("disables the ISO selector in %s exposure mode", (exposure) => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    currentCamData: { ISO: ["100", "200", "400"] },
    camHeartbeats: {
      [STATIONS.PORT]: { exposure, iso: "100" },
    },
    exposureControlsEnabled: true,
  });

  const { getByRole } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIsoMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(getByRole("combobox").getAttribute("aria-disabled")).toBe("true");
});

test("disables the ISO selector while exposure controls are locked", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    currentCamData: { ISO: ["100", "200", "400"] },
    camHeartbeats: {
      [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, iso: "100" },
    },
    exposureControlsEnabled: false,
  });

  const { getByRole } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIsoMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(getByRole("combobox").getAttribute("aria-disabled")).toBe("true");
});

test("renders nothing when camera heartbeat or settings data is null", () => {
  const client = createFakeImagingClient();

  const withoutHeartbeat = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    currentCamData: { ISO: ["100", "200", "400"] },
    camHeartbeats: {},
  });
  const firstView = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIsoMode />
    </ObservedCameraProvider>,
    { store: withoutHeartbeat, client },
  );
  expect(firstView.container.firstChild).toBe(null);

  const withoutCamData = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    currentCamData: null,
    camHeartbeats: {
      [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, iso: "100" },
    },
  });
  const secondView = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIsoMode />
    </ObservedCameraProvider>,
    { store: withoutCamData, client },
  );
  expect(secondView.container.firstChild).toBe(null);
});
