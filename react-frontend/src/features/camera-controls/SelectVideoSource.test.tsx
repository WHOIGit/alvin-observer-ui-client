import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { NEW_CAMERA_COMMAND_EVENT } from "../../config.js";
import { ACTIONS, getSharedImagingClient, STATIONS } from "../../lib/imaging-client";
import { SOCKET_USER_SCENARIOS } from "../../../tests/socket-user-scenarios";
import SelectVideoSource from "./SelectVideoSource.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import { renderWithProviders } from "../../../tests/renderWithProviders";

afterEach(() => {
  cleanup();
  getSharedImagingClient().close();
});

test.each(SOCKET_USER_SCENARIOS)(
  "emits camera change payload on select ($name)",
  async (scenario) => {
    const user = userEvent.setup();
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
    });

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
          owner: scenario.namespace,
        },
      },
      videoSourceEnabled: true,
    });

    const { getByRole, getByText } = renderWithProviders(
      <ObservedCameraProvider>
        <SelectVideoSource />
      </ObservedCameraProvider>,
      {
        store,
      },
    );

    await h.connected;
    await user.click(getByRole("combobox", { name: /Video Source/i }));
    await user.click(getByText("Cam 2"));

    const { namespace, args } = await h.gotCmd;
    expect(namespace).toBe(scenario.namespace);
    expect(args[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: "cam-1",
      command: scenario.cameraCommand,
      action: { name: ACTIONS.videoSource, value: "cam-2" },
    });
  },
);

test("re-enables controls when unmounted while a camera change is pending", async () => {
  const user = userEvent.setup();
  const h = createSocketIoHarness((h, expectEmit) => {
    h.gotCmd = expectEmit(NEW_CAMERA_COMMAND_EVENT);
  });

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
    { store },
  );

  await h.connected;
  await user.click(view.getByRole("combobox", { name: /Video Source/i }));
  await user.click(view.getByText("Cam 2"));
  await h.gotCmd;

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(false);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(false);

  view.unmount();

  expect(store.getState().cameraControls.videoSourceEnabled).toBe(true);
  expect(store.getState().cameraControls.recordControlsEnabled).toBe(true);

  const remounted = renderWithProviders(
    <ObservedCameraProvider>
      <SelectVideoSource />
    </ObservedCameraProvider>,
    { store },
  );
  expect(
    remounted.getByRole("combobox", { name: /Video Source/i }).getAttribute("aria-disabled"),
  ).not.toBe("true");
});
