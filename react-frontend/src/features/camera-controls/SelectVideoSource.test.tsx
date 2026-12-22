import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createFakeImagingClient,
  STATION_SCENARIOS,
} from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import SelectVideoSource, { NON_OWNER_UNLOCK_DELAY_MS } from "./SelectVideoSource.jsx";
import { changeActiveCamera, storeCamHeartbeat } from "./cameraControlsSlice.js";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  cleanup();
});

test.each(STATION_SCENARIOS)(
  "invokes selectCamera with the active camera context on select ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const client = createFakeImagingClient();

    const allCameras = [
      { camera: "cam-1", cam_name: "Cam 1" },
      { camera: "cam-2", cam_name: "Cam 2" },
    ] as any;

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      allCameras,
      activeCamera: allCameras[0],
      camHeartbeats: {
        [scenario.stationId]: {
          camera: "cam-1",
          owner: scenario.owner,
        },
      },
      videoSourceEnabled: true,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectVideoSource />
      </ObservedCameraProvider>,
      { store, client },
    );

    await user.click(getByRole("combobox", { name: /Video Source/i }));
    await user.click(getByText("Cam 2"));

    expect(client.commands).toHaveLength(1);
    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: null,
        method: "selectCamera",
        value: "cam-2",
        context: { activeCamera: "cam-1" },
      }),
    ]);
  },
);

test("re-enables controls when unmounted while a camera change is pending", async () => {
  const user = userEvent.setup();
  const client = createFakeImagingClient();

  const allCameras = [
    { camera: "cam-1", cam_name: "Cam 1" },
    { camera: "cam-2", cam_name: "Cam 2" },
  ] as any;

  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    allCameras,
    activeCamera: allCameras[0],
    videoSourceEnabled: true,
    recordControlsEnabled: true,
  });

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <SelectVideoSource />
    </ObservedCameraProvider>,
    { store, client },
  );

  await user.click(view.getByRole("combobox", { name: /Video Source/i }));
  await user.click(view.getByText("Cam 2"));

  expect(client.station(STATIONS.PILOT).commands).toHaveLength(1);
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

  view.unmount();

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);

  const remounted = renderWithProviders(
    <ObservedCameraProvider>
      <SelectVideoSource />
    </ObservedCameraProvider>,
    { store, client },
  );
  expect(
    remounted
      .getByRole("combobox", { name: /Video Source/i })
      .getAttribute("aria-disabled"),
  ).not.toBe("true");
});

test("delays re-enabling record controls only when switching to an unowned camera", async () => {
  const user = userEvent.setup();
  const client = createFakeImagingClient();
  const station = client.station(STATIONS.PORT);

  const allCameras = [
    { camera: "cam-1", cam_name: "Cam 1", owner: "port" },
    { camera: "cam-2", cam_name: "Cam 2", owner: "stbd" },
  ] as any;

  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras,
    activeCamera: allCameras[0],
    camHeartbeats: {
      [STATIONS.PORT]: { camera: "cam-1", owner: "port" },
    },
    videoSourceEnabled: true,
    recordControlsEnabled: true,
  });

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <SelectVideoSource />
    </ObservedCameraProvider>,
    { store, client },
  );

  // Switching owned -> unowned holds recordControlsEnabled for NON_OWNER_UNLOCK_DELAY_MS.
  await user.click(view.getByRole("combobox", { name: /Video Source/i }));
  await user.click(view.getByText("Cam 2"));
  expect(station.commands).toHaveLength(1);

  vi.useFakeTimers();
  try {
    await act(async () => {
      station.commands[0].command.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
    expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NON_OWNER_UNLOCK_DELAY_MS - 1);
    });
    expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);
  } finally {
    vi.useRealTimers();
  }

  act(() => {
    store.dispatch(changeActiveCamera({ camera: "cam-2" }));
    store.dispatch(
      storeCamHeartbeat({
        stationId: STATIONS.PORT,
        heartbeat: { camera: "cam-2", owner: "stbd" },
      } as any),
    );
  });

  // Switching unowned -> owned re-enables recordControlsEnabled immediately on settlement.
  await user.click(view.getByRole("combobox", { name: /Video Source/i }));
  await user.click(view.getByText("Cam 1"));
  expect(station.commands).toHaveLength(2);
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

  await act(async () => {
    station.commands[1].command.resolve();
  });

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);
});
