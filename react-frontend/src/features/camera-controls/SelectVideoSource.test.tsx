import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { changeActiveCamera, storeCamHeartbeat } from "./cameraControlsSlice.js";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectVideoSource, { NON_OWNER_UNLOCK_DELAY_MS } from "./SelectVideoSource.jsx";

afterEach(cleanup);

const ALL_CAMERAS = [
  { camera: "cam-1", cam_name: "Cam 1", owner: STATIONS.PORT },
  { camera: "cam-2", cam_name: "Cam 2", owner: STATIONS.STARBOARD },
] as any;

function setupVideoSource() {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras: ALL_CAMERAS,
    activeCamera: ALL_CAMERAS[0],
    camHeartbeats: {
      [STATIONS.PORT]: { camera: "cam-1", owner: STATIONS.PORT },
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
  return { ...view, client, station: client.station(STATIONS.PORT), store };
}

test("selects the chosen camera on the observed station", async () => {
  const user = userEvent.setup();
  const { client, getByRole, getByText } = setupVideoSource();

  await user.click(getByRole("combobox", { name: /Video Source/i }));
  await user.click(getByText("Cam 2"));

  expect(client.station(STATIONS.PORT).selectCamera).toHaveBeenCalledWith("cam-2");
});

test("re-enables controls when unmounted while a camera change is pending", async () => {
  const user = userEvent.setup();
  const { client, store, getByRole, getByText, unmount } = setupVideoSource();

  await user.click(getByRole("combobox", { name: /Video Source/i }));
  await user.click(getByText("Cam 2"));

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

  unmount();

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);

  const remounted = renderWithProviders(
    <ObservedCameraProvider>
      <SelectVideoSource />
    </ObservedCameraProvider>,
    { store, client },
  );
  expect(
    remounted.getByRole("combobox", { name: /Video Source/i }).getAttribute("aria-disabled"),
  ).not.toBe("true");
});

test("delays re-enabling record controls only when switching to an unowned camera", async () => {
  const user = userEvent.setup();
  const { station, store, getByRole, getByText } = setupVideoSource();

  // Switching owned -> unowned holds recordControlsEnabled for NON_OWNER_UNLOCK_DELAY_MS.
  await user.click(getByRole("combobox", { name: /Video Source/i }));
  await user.click(getByText("Cam 2"));

  vi.useFakeTimers();
  try {
    await act(async () => {
      station.selectCamera.mock.results[0].value.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
    expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NON_OWNER_UNLOCK_DELAY_MS);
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
        heartbeat: { camera: "cam-2", owner: STATIONS.STARBOARD },
      } as any),
    );
  });

  // Switching unowned -> owned unlocks recordControlsEnabled immediately on resolve.
  await user.click(getByRole("combobox", { name: /Video Source/i }));
  await user.click(getByText("Cam 1"));

  await act(async () => {
    const cmd = station.selectCamera.mock.results[1].value;
    cmd.resolve();
    await cmd;
  });

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);
});
