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
import { FOCUS_MODES } from "../../lib/imaging-client";
import { storeCamHeartbeat } from "./cameraControlsSlice.js";
import FocusModeButton from "./FocusModeButton.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "toggles focus from AF to MF ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { focus_mode: FOCUS_MODES.AUTOFOCUS },
      } as any),
    );

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <FocusModeButton />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByText(/Focus/i));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setFocusMode",
        value: FOCUS_MODES.MANUAL,
      }),
    ]);
  },
);

test.each(STATION_SCENARIOS)(
  "toggles focus from MF to AF ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { focus_mode: FOCUS_MODES.MANUAL },
      } as any),
    );

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <FocusModeButton />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByText(/Focus/i));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setFocusMode",
        value: FOCUS_MODES.AUTOFOCUS,
      }),
    ]);
  },
);
