import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import {
  storeCamHeartbeat,
} from "./cameraControlsSlice.js";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { emitTo, makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { NEW_CAMERA_COMMAND_EVENT } from "../../config.js";
import { ACTIONS, getSharedImagingClient, STATIONS } from "../../lib/imaging-client";
import { SOCKET_USER_SCENARIOS } from "../../../tests/socket-user-scenarios";
import CaptureButtons from "./CaptureButtons.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  // Unmount React trees created with render()
  cleanup();
  getSharedImagingClient().close();
});

test.each(SOCKET_USER_SCENARIOS)(
  "emits a record source command on click ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
    });

    const allCameras = [
      { camera: "cam-1", cam_name: "Cam 1" },
      { camera: "cam-2", cam_name: "Cam 2" },
    ] as any;
    const activeCamera = allCameras[1];
    const recorderHeartbeatData = {
      isRecording: true,
      camera: "Cam 1",
      filename: "rec-file-001",
    } as any;

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
      allCameras,
      activeCamera,
      recorderHeartbeatData,
    });

    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { focus_mode: "AF" },
      } as any),
    );

    const { getByText } = render(
      <Provider store={store}>
        <ObservedCameraProvider>
          <CaptureButtons />
        </ObservedCameraProvider>
      </Provider>,
    );

    await h.connected;
    // The library resolves the record command's previousCamera from the
    // recorder heartbeat (display name) and the camera list.
    emitTo(h, scenario.namespace, "RecorderHeartbeat", {
      camera: "Cam 1",
      recording: "true",
      filename: "rec-file-001",
    });
    emitTo(h, scenario.namespace, NEW_CAMERA_COMMAND_EVENT, {
      camera_array: allCameras,
    });
    await user.click(getByText("Record Source"));

    const { namespace, args } = await h.gotCmd;
    expect(namespace).toBe(scenario.namespace);
    expect(args[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: "cam-1",
      command: scenario.cameraCommand,
      oldCamera: "cam-1",
      action: {
        name: ACTIONS.recordSource,
        value: activeCamera.camera,
      },
    });
  },
);

test.each(SOCKET_USER_SCENARIOS)(
  "emits a still image capture command on click ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
    });

    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: scenario.stationId,
        heartbeat: { focus_mode: "AF" },
      } as any),
    );

    const { getByText } = render(
      <Provider store={store}>
        <ObservedCameraProvider>
          <CaptureButtons />
        </ObservedCameraProvider>
      </Provider>,
    );

    await h.connected;
    await user.click(getByText("Still Img Capture"));

    const { namespace, args } = await h.gotCmd;
    expect(namespace).toBe(scenario.namespace);
    expect(args[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: null,
      command: scenario.cameraCommand,
      action: {
        name: ACTIONS.stillImageCapture,
        value: {
          imgTransferChecked: false,
          interval: 0,
        },
      },
    });
  },
);

test("does not render if camera is not initialized", async () => {
  // Initialize the Redux store but we do NOT set the focus mode, so the camera
  // should remain in an 'uninitialized' state.
  const store = makeCameraControlsStore({});

  const { getByText } = render(
    <Provider store={store}>
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>
    </Provider>,
  );

  // The buttons don't appear so we can't find them
  expect(() => getByText("Record Source")).toThrow();
  expect(() => getByText("Still Img Capture")).toThrow();
});

test.each(["Still Img Capture", "Record Source"])(
  "re-enables video source selection when unmounted during %s",
  async (buttonLabel) => {
    const user = userEvent.setup();
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
    });

    const allCameras = [{ camera: "cam-1", cam_name: "Cam 1" }] as any;
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PORT,
      allCameras,
      activeCamera: allCameras[0],
      videoSourceEnabled: true,
    });
    store.dispatch(
      storeCamHeartbeat({
        stationId: STATIONS.PORT,
        heartbeat: { focus_mode: "AF" },
      } as any),
    );

    const view = render(
      <Provider store={store}>
        <ObservedCameraProvider>
          <CaptureButtons />
        </ObservedCameraProvider>
      </Provider>,
    );

    await h.connected;
    await user.click(view.getByText(buttonLabel));
    await h.gotCmd;

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

    view.unmount();

    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  },
);

test("confirms recording started when recorder heartbeat reports camera ID", async () => {
  const user = userEvent.setup();
  const h = createSocketIoHarness((h, expectEmit) => {
    h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
  });

  const allCameras = [
    { camera: "cam-1", cam_name: "Cam 1" },
    { camera: "cam-2", cam_name: "Cam 2" },
  ] as any;
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras,
    activeCamera: allCameras[0],
    videoSourceEnabled: true,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { focus_mode: "AF" },
    } as any),
  );

  const view = render(
    <Provider store={store}>
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>
    </Provider>,
  );

  await h.connected;
  await user.click(view.getByText("Record Source"));
  await h.gotCmd;
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  await act(async () => {
    emitTo(h, "/port", "RecorderHeartbeat", {
      camera: "cam-2",
      recording: "true",
      filename: "1",
    });
  });
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  await act(async () => {
    emitTo(h, "/port", "RecorderHeartbeat", {
      camera: "cam-1",
      recording: "true",
      filename: "2",
    });
  });

  await vi.waitFor(() => {
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  });
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);
});

test("confirms recording started when recorder heartbeat reports legacy camera name", async () => {
  const user = userEvent.setup();
  const h = createSocketIoHarness((h, expectEmit) => {
    h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
  });

  const allCameras = [{ camera: "cam-1", cam_name: "Cam 1" }] as any;
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras,
    activeCamera: allCameras[0],
    videoSourceEnabled: true,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { focus_mode: "AF" },
    } as any),
  );

  const view = render(
    <Provider store={store}>
      <ObservedCameraProvider>
        <CaptureButtons />
      </ObservedCameraProvider>
    </Provider>,
  );

  await h.connected;
  await user.click(view.getByText("Record Source"));
  await h.gotCmd;
  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);

  await act(async () => {
    emitTo(h, "/port", "RecorderHeartbeat", {
      camera: "Cam 1",
      recording: "true",
      filename: "rec-file-001",
    });
  });

  await vi.waitFor(() => {
    expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  });
  expect(store.getState().cameraControls.recorderResponseError).toBe(false);
});
