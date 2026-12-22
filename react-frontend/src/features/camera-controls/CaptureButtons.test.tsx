import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import CaptureButtons from "./CaptureButtons.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

const ALL_CAMERAS = [
  { camera: "cam-1", cam_name: "Cam 1" },
  { camera: "cam-2", cam_name: "Cam 2" },
] as any;

afterEach(() => {
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

function setup(overrides: Record<string, unknown> = {}) {
  vi.useFakeTimers();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras: ALL_CAMERAS,
    activeCamera: ALL_CAMERAS[1],
    camHeartbeats: { [STATIONS.PORT]: { focus_mode: "AF" } },
    videoSourceEnabled: true,
    ...overrides,
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <CaptureButtons />
    </ObservedCameraProvider>,
    { store, client },
  );
  const station = client.station(STATIONS.PORT);
  return { client, station, cam: station.camera("cam-2"), store, view };
}

test("records active camera and unlocks video source when recordingStarted fires", () => {
  const { station, store, view } = setup();

  fireEvent.click(view.getByRole("button", { name: "Record Source" }));

  expect(station.record).toHaveBeenCalledWith("cam-2");
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => station.emit.recordingStarted("Cam 1"));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => station.emit.recordingStarted("Cam 2"));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);
});

test("confirms recording started when recordingStarted reports camera ID", () => {
  const { station, store, view } = setup();

  fireEvent.click(view.getByRole("button", { name: "Record Source" }));

  expect(station.record).toHaveBeenCalledWith("cam-2");
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => station.emit.recordingStarted("cam-1"));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => station.emit.recordingStarted("cam-2"));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);
});

test("flags recorder error and unlocks video source when confirmation times out", () => {
  const { store, view } = setup();

  fireEvent.click(view.getByRole("button", { name: "Record Source" }));
  act(() => vi.advanceTimersByTime(12000));

  expect(store.getState().cameraControls.recorderResponseError).toBe(true);
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
});

test("captures still image and disables video source until capture timer finishes", () => {
  const { cam, store, view } = setup();

  fireEvent.click(view.getByRole("button", { name: "Still Img Capture" }));

  expect(cam.captureStill).toHaveBeenCalledWith();
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => vi.advanceTimersByTime(2000));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
});

test.each([
  ["null telemetry", {}],
  ["focus_mode fault", { [STATIONS.PORT]: { faults: { focus_mode: true } } }],
])("does not render with %s", (_label, camHeartbeats) => {
  const { view } = setup({ camHeartbeats });

  expect(view.queryByRole("button", { name: "Record Source" })).toBeNull();
  expect(view.queryByRole("button", { name: "Still Img Capture" })).toBeNull();
});

test.each(["Still Img Capture", "Record Source"])(
  "restores videoSourceEnabled when unmounted during %s",
  (buttonLabel) => {
    const { store, view } = setup();

    fireEvent.click(view.getByRole("button", { name: buttonLabel }));
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

    view.unmount();
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  },
);
