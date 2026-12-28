import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { cleanup, act } from "@testing-library/react";
import { storeCamHeartbeat } from "./cameraControlsSlice.js";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import { getSharedImagingClient, STATIONS } from "../../lib/imaging-client";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import Joystick from "./Joystick.jsx";

let rafCbs: Array<() => void> = [];
let stick = [0, 0];

function flushFrames(n: number) {
  for (let i = 0; i < n; i++) {
    const cbs = rafCbs;
    rafCbs = [];
    cbs.forEach((cb) => cb());
  }
}

beforeEach(() => {
  rafCbs = [];
  stick = [0, 0];
  (navigator as any).getGamepads = () => [{ axes: stick }];
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => rafCbs.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  getSharedImagingClient().close();
});

// Joystick renders null when the camera has no pan/tilt, but it is never
// unmounted, so disabling pan/tilt must end the active library drive and its
// 10 Hz keepalive.
test("disabling pan/tilt stops the gamepad pan/tilt keepalive", async () => {
  const h = createSocketIoHarness();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", hasPanTilt: true },
    } as any)
  );

  renderWithProviders(
    <ObservedCameraProvider>
      <Joystick />
    </ObservedCameraProvider>,
    { store }
  );
  await h.connected;
  act(() => window.dispatchEvent(new Event("gamepadconnected")));

  const setSpy = vi.spyOn(globalThis, "setInterval");
  const clearSpy = vi.spyOn(globalThis, "clearInterval");

  stick = [0.9, 0];
  act(() => flushFrames(1));

  expect(setSpy).toHaveBeenCalledTimes(1); // the keepalive started
  const spitterId = setSpy.mock.results[0].value;
  clearSpy.mockClear();

  // Camera switches to one with no pan/tilt while the stick is still deflected.
  act(() => {
    store.dispatch(
      storeCamHeartbeat({
        stationId: STATIONS.PORT,
        heartbeat: { camera: "cam-2", hasPanTilt: false },
      } as any)
    );
  });

  expect(clearSpy).toHaveBeenCalledWith(spitterId);

  // Holding the stick on subsequent frames must not start a new drive.
  setSpy.mockClear();
  act(() => flushFrames(2));
  expect(setSpy).not.toHaveBeenCalled();
});
