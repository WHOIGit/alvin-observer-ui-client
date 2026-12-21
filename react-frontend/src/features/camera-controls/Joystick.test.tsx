import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { NEW_CAMERA_COMMAND_EVENT } from "../../config.js";
import { ACTIONS, getSharedImagingClient, STATIONS } from "../../lib/imaging-client";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import { storeCamHeartbeat } from "./cameraControlsSlice.js";

let latestNippleProps: any = null;
const mockDestroy = vi.fn();

vi.mock("react-nipple", () => ({
  default: (props: any) => {
    latestNippleProps = props;
    React.useEffect(() => {
      props.onCreated?.({ destroy: mockDestroy });
    }, []);
    return <div data-testid="mock-nipple" />;
  },
}));

import Joystick from "./Joystick.jsx";

afterEach(() => {
  latestNippleProps = null;
  mockDestroy.mockClear();
  cleanup();
  getSharedImagingClient().close();
});

test("stops an active pan/tilt gesture when unmounted", async () => {
  let expectEmitFn!: (event: string) => Promise<any>;
  const h = createSocketIoHarness((_h, expectEmit) => {
    expectEmitFn = expectEmit;
  });

  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", hasPanTilt: true },
    } as any),
  );

  const view = render(
    <Provider store={store}>
      <ObservedCameraProvider>
        <Joystick />
      </ObservedCameraProvider>
    </Provider>,
  );

  await h.connected;
  await view.findByTestId("mock-nipple");

  const firstEmit = expectEmitFn(NEW_CAMERA_COMMAND_EVENT);
  const secondEmit = expectEmitFn(NEW_CAMERA_COMMAND_EVENT);

  vi.useFakeTimers();
  try {
    latestNippleProps.onStart(
      { type: "start" },
      { position: { x: 500, y: 400 } },
    );
    latestNippleProps.onMove(
      { type: "move" },
      {
        position: { x: 560, y: 380 },
        distance: 63.2,
        angle: { radian: 0.32, degree: 18.4 },
        direction: { x: "right", y: "up", angle: "right" },
      },
    );

    view.unmount();

    const startMsg = await firstEmit;
    expect(startMsg.args[0].action).toMatchObject({
      name: ACTIONS.panTilt,
      value: { actionType: "start", position: { x: 500, y: 400 } },
    });

    const endMsg = await secondEmit;
    expect(endMsg.args[0].action).toMatchObject({
      name: ACTIONS.panTilt,
      value: { actionType: "end", position: { x: 560, y: 380 } },
    });
    expect(mockDestroy).toHaveBeenCalledTimes(1);

    let extraSent = false;
    expectEmitFn(NEW_CAMERA_COMMAND_EVENT).then(() => {
      extraSent = true;
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(extraSent).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
