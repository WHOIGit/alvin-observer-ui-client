import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createFakeImagingClient,
  STATION_SCENARIOS,
} from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import SetCaptureInterval from "./SetCaptureInterval.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

const realConsoleError = console.error;
const realConsoleWarn = console.warn;
let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // SetCaptureInterval initializes its MUI <Select> value to `null` before its
  // mount effect runs, which logs initial null/uncontrolled Select warnings;
  // forward any unexpected errors (including React act() warnings) untouched.
  consoleErrorSpy = vi
    .spyOn(console, "error")
    .mockImplementation((...args: unknown[]) => {
      const msg = args.map(String).join(" ");
      if (
        msg.includes("`value` prop on `input` should not be null") ||
        msg.includes("changing an uncontrolled input to be controlled")
      ) {
        return;
      }
      realConsoleError(...args);
    });
  consoleWarnSpy = vi
    .spyOn(console, "warn")
    .mockImplementation((...args: unknown[]) => {
      const msg = args.map(String).join(" ");
      if (msg.includes("MUI: You have provided an out-of-range value `null`")) {
        return;
      }
      realConsoleWarn(...args);
    });
});

afterEach(() => {
  cleanup();
  consoleErrorSpy.mockRestore();
  consoleWarnSpy.mockRestore();
});

test.each(STATION_SCENARIOS)(
  "starts capture interval with selected seconds ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: { camera: "cam-1", capture_interval: "0" },
      } as any,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SetCaptureInterval />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox"));
    const opt = await screen.findByRole("option", { name: "20 secs" });
    await user.click(opt);
    await user.click(getByText("Start"));

    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setCaptureInterval",
        value: "20",
      }),
    ]);
  },
);

test.each(STATION_SCENARIOS)(
  "stops capture interval by sending zero ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: { camera: "cam-1", capture_interval: "20" },
      } as any,
    });

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SetCaptureInterval />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByText("Stop"));

    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "setCaptureInterval",
        value: "0",
      }),
    ]);
  },
);
