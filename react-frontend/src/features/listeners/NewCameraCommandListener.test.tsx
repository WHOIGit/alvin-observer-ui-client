import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { COMMAND_KINDS, STATIONS } from "../../lib/imaging-client";
import NewCameraCommandListener from "./NewCameraCommandListener.jsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("routes configuration broadcasts into Redux", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PORT });
  renderWithProviders(<NewCameraCommandListener />, { store, client });

  const cameraArray = [{ camera: "c1", cam_name: "Brow", owner: STATIONS.PORT }];
  const inputArray = [{ label: "Brow", value: "input1" }];
  const outputArray = [{ label: "Port Rec", value: "output1" }];
  const station = client.station(STATIONS.PORT);

  act(() => {
    station.emit.cameraList(cameraArray);
    station.emit.routerInputs(inputArray);
    station.emit.routerOutputs(outputArray);
    station.emit.cameraSettings({
      ISO: ["100", "400"],
      SHU: ["1/30"],
      IRS: ["F2.8"],
      current_settings: { iso: "100" },
    });
  });

  const state = store.getState().cameraControls;
  expect(state.allCameras).toEqual(cameraArray);
  expect(state.routerInputs).toEqual(inputArray);
  expect(state.routerOutputs).toEqual(outputArray);
  expect(state.currentCamData).toEqual({
    ISO: ["100", "400"],
    SHU: ["1/30"],
    IRS: ["F2.8"],
    currentSettings: { iso: "100" },
  });
});

test("applies mirrored command results and skips high-frequency kinds", () => {
  const client = createMockImagingClient();
  const cameraArray = [{ camera: "c1", cam_name: "Brow", owner: STATIONS.PORT }];
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras: cameraArray as any,
    currentCamData: { currentSettings: { iso: "100" } } as any,
  });
  renderWithProviders(<NewCameraCommandListener />, { store, client });

  const station = client.station(STATIONS.PORT);
  const dispatchSpy = vi.spyOn(store, "dispatch");

  act(() => {
    station.camera("c1").panTilt({ distance: 10 }).resolve();
  });
  expect(dispatchSpy).not.toHaveBeenCalled();

  act(() => {
    station.selectCamera("c1").resolve();
    station.camera("c1").setIso("400").resolve();
  });

  expect(store.getState().cameraControls.activeCamera).toEqual(cameraArray[0]);
  expect(store.getState().cameraControls.currentCamData.currentSettings.iso).toBe("400");
});

test("leaves state untouched on a failed command result", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.STARBOARD,
    currentCamData: { currentSettings: { shu: "1/30" } } as any,
  });
  renderWithProviders(<NewCameraCommandListener />, { store, client });

  act(() => {
    client.station(STATIONS.STARBOARD).emit.commandResult({
      kind: COMMAND_KINDS.SET_SHUTTER,
      value: "1/60",
      isOk: false,
      eventId: "evt-err",
      receipt: { receipt: { status: "ERR" } },
    });
  });

  expect(store.getState().cameraControls.currentCamData.currentSettings.shu).toBe("1/30");
});
