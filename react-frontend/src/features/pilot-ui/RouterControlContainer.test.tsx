import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ENCODER_KEYS } from "../../config.js";
import { STATIONS } from "../../lib/imaging-client";
import { ObservedCameraProvider } from "../camera-controls/ObservedCameraProvider";
import RouterControlContainer from "./RouterControlContainer.jsx";

afterEach(() => {
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    routerInputs: [{ label: "Input 1", value: "in-1" }] as any,
    routerOutputs: [{ label: "Output 1", value: "out-1" }] as any,
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <RouterControlContainer />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { client, pilot: client.station(STATIONS.PILOT), ...view };
}

test("renders and invokes restart and reboot controls for every configured encoder", () => {
  const { client, getByRole } = setup();
  const encoders = Object.values(ENCODER_KEYS);
  expect(encoders.length).toBeGreaterThan(0);

  for (const encoder of encoders) {
    fireEvent.click(getByRole("button", { name: `Restart encoder ${encoder}` }));
    expect(client.restartEncoder).toHaveBeenCalledWith(encoder);

    fireEvent.click(getByRole("button", { name: `Reboot ${encoder}` }));
    expect(client.rebootEncoder).toHaveBeenCalledWith(encoder);
  }
});

test("stops all recordings and routes selected input and output on TAKE", () => {
  const { pilot, getByRole } = setup();

  fireEvent.click(getByRole("button", { name: "Stop All Recordings" }));
  expect(pilot.stopRecording).toHaveBeenCalledWith();

  fireEvent.click(getByRole("button", { name: "Input 1" }));
  fireEvent.click(getByRole("button", { name: "Output 1" }));
  fireEvent.click(getByRole("button", { name: "TAKE" }));
  expect(pilot.takeRoute).toHaveBeenCalledWith("in-1", "out-1");
});
