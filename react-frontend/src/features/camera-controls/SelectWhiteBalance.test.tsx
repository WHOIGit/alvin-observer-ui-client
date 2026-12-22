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
import { STATIONS, WHITE_BALANCE_MODES } from "../../lib/imaging-client";
import SelectWhiteBalance from "./SelectWhiteBalance.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "invokes setWhiteBalance on the observed camera on select ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: { white_balance: WHITE_BALANCE_MODES.INDOOR },
      },
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectWhiteBalance showLabel={true} />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox"));
    await user.click(getByText(WHITE_BALANCE_MODES.AUTO));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setWhiteBalance",
        value: WHITE_BALANCE_MODES.AUTO,
      }),
    ]);
  },
);

test.each(STATION_SCENARIOS)(
  "invokes triggerOnePushWhiteBalance on button click in one-push mode ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: { white_balance: WHITE_BALANCE_MODES.ONE_PUSH },
      },
    });

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectWhiteBalance showLabel={true} />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByText("WB One Push"));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "triggerOnePushWhiteBalance",
      }),
    ]);
  },
);

test("renders with an empty selection when the camera reports no white balance", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    camHeartbeats: { [STATIONS.PILOT]: { white_balance: null } },
  });

  const { getByRole, queryByText } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectWhiteBalance showLabel={true} />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(getByRole("combobox")).toBeTruthy();
  // The one-push trigger only appears for ONE_PUSH modes.
  expect(queryByText("WB One Push")).toBe(null);
});
