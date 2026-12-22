import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import {
  createFakeImagingClient,
  STATION_SCENARIOS,
} from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { FOCUS_MODES, STATIONS } from "../../lib/imaging-client";
import CaptureButtons from "./CaptureButtons.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import { storeCamHeartbeat } from "./cameraControlsSlice.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test.each(STATION_SCENARIOS)(
  "records active camera source and locks video source selection on click ($name)",
  (scenario) => {
    const client = createFakeImagingClient();

    const allCameras = [
      { camera: "cam-1", cam_name: "Cam 1" },
      { camera: "cam-2", cam_name: "Cam 2" },
    ] as any;
    const activeCamera = allCameras[1];

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      allCameras,
      activeCamera,
      videoSourceEnabled: true,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { camera: "cam-2", focus_mode: FOCUS_MODES.AUTOFOCUS },
      } as any),
    );

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>,
      { store, client },
    );

    fireEvent.click(getByText("Record Source"));

    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        method: "record",
        value: "cam-2",
        options: undefined,
      }),
    ]);
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);
  },
);

test.each(STATION_SCENARIOS)(
  "captures still image and locks video source until capture timer completes ($name)",
  (scenario) => {
    const client = createFakeImagingClient();

    const activeCamera = { camera: "cam-1", cam_name: "Cam 1" } as any;
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      allCameras: [activeCamera],
      activeCamera,
      videoSourceEnabled: true,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { camera: "cam-1", focus_mode: FOCUS_MODES.AUTOFOCUS },
      } as any),
    );

    const { getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>,
      { store, client },
    );

    fireEvent.click(getByText("Still Img Capture"));

    expect(client.station(scenario.stationId).commands).toEqual([
      expect.objectContaining({
        stationId: scenario.stationId,
        cameraId: "cam-1",
        method: "captureStill",
        options: undefined,
      }),
    ]);
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

    act(() => {
      vi.runOnlyPendingTimers();
    });

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  },
);

test("does not render when camera telemetry is uninitialized", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
  });

  const { queryByText } = renderWithProviders(
    <ObservedCameraProvider>
      <CaptureButtons />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(queryByText("Record Source")).toBeNull();
  expect(queryByText("Still Img Capture")).toBeNull();
});

test("does not render when focus_mode fault is reported", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: {
        camera: "cam-1",
        focus_mode: null,
        faults: { focus_mode: true },
      },
    } as any),
  );

  const { queryByText } = renderWithProviders(
    <ObservedCameraProvider>
      <CaptureButtons />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(queryByText("Record Source")).toBeNull();
  expect(queryByText("Still Img Capture")).toBeNull();
});

test.each(["Still Img Capture", "Record Source"])(
  "clears timers and restores video source selection when unmounted during %s",
  (buttonLabel) => {
    const client = createFakeImagingClient();

    const allCameras = [{ camera: "cam-1", cam_name: "Cam 1" }] as any;
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PORT as any,
      allCameras,
      activeCamera: allCameras[0],
      videoSourceEnabled: true,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: STATIONS.PORT,
        heartbeat: { camera: "cam-1", focus_mode: FOCUS_MODES.AUTOFOCUS },
      } as any),
    );

    const view = renderWithProviders(
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>,
      { store, client },
    );

    fireEvent.click(view.getByText(buttonLabel));
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

    view.unmount();

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);

    act(() => {
      vi.runAllTimers();
    });
    expect(store.getState().cameraControls.recorderResponseError).toBe(false);
  },
);

test("confirms pending record only when matching camera starts recording", () => {
  const client = createFakeImagingClient();

  const allCameras = [{ camera: "cam-1", cam_name: "Cam 1" }] as any;
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
    allCameras,
    activeCamera: allCameras[0],
    videoSourceEnabled: true,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", focus_mode: FOCUS_MODES.AUTOFOCUS },
    } as any),
  );

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <CaptureButtons />
    </ObservedCameraProvider>,
    { store, client },
  );

  fireEvent.click(view.getByText("Record Source"));
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => {
    client.station(STATIONS.PORT).emitRecordingStarted("Other Cam");
  });
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  act(() => {
    client.station(STATIONS.PORT).emitRecordingStarted("Cam 1");
  });

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);

  act(() => {
    vi.runAllTimers();
  });
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);
});
