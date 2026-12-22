import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { COMMAND_KINDS, STATIONS } from "../../lib/imaging-client";
import NewCameraCommandListener from "./NewCameraCommandListener.jsx";

afterEach(() => {
  cleanup();
});

test("routes configuration broadcasts into Redux", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PORT });
  const { unmount } = renderWithProviders(<NewCameraCommandListener />, {
    store,
    client,
  });

  const port = client.station(STATIONS.PORT);
  const cameraArray = [{ camera: "c1", cam_name: "Cam 1", owner: "port" as const }];
  const inputArray = [{ label: "Cam 1", value: "input1" }];
  const outputArray = [{ label: "Port Rec", value: "output1" }];

  act(() => {
    port.emitCameraList(cameraArray);
    port.emitRouterInputs(inputArray);
    port.emitRouterOutputs(outputArray);
    port.emitCameraSettings({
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
  expect(state.currentCamData).toMatchObject({
    ISO: ["100", "400"],
    SHU: ["1/30"],
    IRS: ["F2.8"],
    currentSettings: expect.objectContaining({ iso: "100" }),
  });

  unmount();
  expect(port.pinCount).toBe(0);
});

test("successful command results apply to the live camera state", () => {
  const client = createFakeImagingClient();
  const cameraArray = [{ camera: "c1", cam_name: "Cam 1", owner: "port" as const }];
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras: cameraArray as any,
    currentCamData: { currentSettings: { iso: "100" } } as any,
  });
  renderWithProviders(<NewCameraCommandListener />, { store, client });

  const station = client.station(STATIONS.PORT);
  const selectRecord = station.selectCamera("c1");
  const isoRecord = station.camera("c1").setIso("400");

  act(() => {
    selectRecord.resolve();
    isoRecord.resolve();
  });

  expect(store.getState().cameraControls.activeCamera).toEqual(cameraArray[0]);
  expect(
    store.getState().cameraControls.currentCamData.currentSettings.iso
  ).toBe("400");
});

test("a failed command result leaves state untouched", async () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.STARBOARD,
    currentCamData: { currentSettings: { shu: "1/30" } } as any,
  });
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

  try {
    renderWithProviders(<NewCameraCommandListener />, { store, client });

    const station = client.station(STATIONS.STARBOARD);
    const shutter = station.camera("c1").setShutter("1/60");

    act(() => {
      shutter.reject("ERR");
    });

    await expect(shutter).rejects.toThrow();
    expect(
      store.getState().cameraControls.currentCamData.currentSettings.shu
    ).toBe("1/30");
  } finally {
    logSpy.mockRestore();
  }
});

test("filters out high-frequency non-mirrored OK commands at the source while delivering failed receipts", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    currentCamData: { currentSettings: { iso: "100" } } as any,
  });
  const dispatchSpy = vi.spyOn(store, "dispatch");
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

  try {
    renderWithProviders(<NewCameraCommandListener />, { store, client });

    const station = client.station(STATIONS.PORT);
    const okPanTilt = station
      .camera("c1")
      .panTilt({ actionType: "move", position: { x: 10, y: 20 } });

    act(() => {
      okPanTilt.resolve();
    });

    // Filtered by commandResultAppliesToState before reaching Redux.
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();

    const failedPanTilt = station
      .camera("c1")
      .panTilt({ actionType: "move", position: { x: 30, y: 40 } });

    act(() => {
      failedPanTilt.reject("ERR");
    });

    // Failures of any kind bypass the filter so they get logged.
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      "ERROR Received from AIS",
      COMMAND_KINDS.PAN_TILT,
      expect.objectContaining({
        receipt: expect.objectContaining({ status: "ERR" }),
      })
    );
  } finally {
    logSpy.mockRestore();
  }
});
