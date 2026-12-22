import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ENCODER_KEYS } from "../../config.js";
import { STATIONS } from "../../lib/imaging-client";
import { ObservedCameraProvider } from "../camera-controls/ObservedCameraProvider";
import { WebRtcProvider } from "../camera-controls/WebRtcProvider";
import RouterControlContainer from "./RouterControlContainer.jsx";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => {
    vi.runOnlyPendingTimers();
  });
  cleanup();
  vi.useRealTimers();
});

test("renders and invokes restart and reboot controls for every configured encoder", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
  });

  const { getByRole } = renderWithProviders(
    <WebRtcProvider>
      <ObservedCameraProvider>
        <RouterControlContainer />
      </ObservedCameraProvider>
    </WebRtcProvider>,
    { store, client },
  );

  const encoders = Object.values(ENCODER_KEYS);
  expect(encoders.length).toBeGreaterThan(0);

  for (const encoder of encoders) {
    const restartBtn = getByRole("button", {
      name: `Restart encoder ${encoder}`,
    });
    const rebootBtn = getByRole("button", { name: `Reboot ${encoder}` });

    fireEvent.click(restartBtn);
    expect(client.restartEncoder).toHaveBeenCalledWith(encoder);

    fireEvent.click(rebootBtn);
    expect(client.rebootEncoder).toHaveBeenCalledWith(encoder);
  }
});

test("stops all recordings on the pilot station", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });

  const { getByRole } = renderWithProviders(
    <WebRtcProvider>
      <ObservedCameraProvider>
        <RouterControlContainer />
      </ObservedCameraProvider>
    </WebRtcProvider>,
    { store, client },
  );

  fireEvent.click(getByRole("button", { name: "Stop All Recordings" }));

  expect(client.station(STATIONS.PILOT).commands).toEqual([
    expect.objectContaining({
      stationId: STATIONS.PILOT,
      method: "stopRecording",
      options: { activeCamera: "cam-1" },
    }),
  ]);
});

test("takes a selected router route on the pilot station", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    routerInputs: [
      { label: "Input 1", value: "in-1" },
      { label: "Input 2", value: "in-2" },
    ] as any,
    routerOutputs: [
      { label: "Output 1", value: "out-1" },
      { label: "Output 2", value: "out-2" },
    ] as any,
  });

  const { getByRole } = renderWithProviders(
    <WebRtcProvider>
      <ObservedCameraProvider>
        <RouterControlContainer />
      </ObservedCameraProvider>
    </WebRtcProvider>,
    { store, client },
  );

  const takeButton = getByRole("button", { name: "TAKE" }) as HTMLButtonElement;
  expect(takeButton.disabled).toBe(true);

  fireEvent.click(getByRole("button", { name: "Input 2" }));
  expect(takeButton.disabled).toBe(true);

  fireEvent.click(getByRole("button", { name: "Output 1" }));
  expect(takeButton.disabled).toBe(false);

  fireEvent.click(takeButton);

  expect(client.station(STATIONS.PILOT).commands).toEqual([
    expect.objectContaining({
      stationId: STATIONS.PILOT,
      method: "takeRoute",
      value: { input: "in-2", output: "out-1" },
      context: { activeCamera: "cam-1" },
    }),
  ]);
  expect(takeButton.disabled).toBe(true);
});
