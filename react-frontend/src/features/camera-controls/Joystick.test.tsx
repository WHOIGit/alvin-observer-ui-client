import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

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
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    camHeartbeats: { [STATIONS.PORT]: { camera: "cam-1", hasPanTilt: true } },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <Joystick />
    </ObservedCameraProvider>,
    { store, client },
  );
  act(() => vi.advanceTimersByTime(100));
  return { cam: client.station(STATIONS.PORT).camera("cam-1"), view };
}

test("drives pan/tilt and synthesizes stop on mid-gesture unmount", () => {
  const { cam, view } = setup();
  expect(view.getByTestId("mock-nipple")).toBeTruthy();

  latestNippleProps.onStart({ type: "start" }, { position: { x: 500, y: 400 } });
  expect(cam.startPanTilt).toHaveBeenCalledWith(
    expect.objectContaining({ actionType: "start", position: { x: 500, y: 400 } }),
  );

  const move = { position: { x: 560, y: 380 }, distance: 63.2 };
  latestNippleProps.onMove({ type: "move" }, move);
  expect(cam.lastPanTiltDrive?.update).toHaveBeenCalledWith(
    expect.objectContaining({ actionType: "move", ...move }),
  );

  view.unmount();
  expect(cam.lastPanTiltDrive?.end).toHaveBeenCalledOnce();
  expect(cam.lastPanTiltDrive?.end).toHaveBeenCalledWith();
  expect(mockDestroy).toHaveBeenCalledOnce();
});

test("passes end move to end(move) on normal gesture end", () => {
  const { cam, view } = setup();
  latestNippleProps.onStart({ type: "start" }, { position: { x: 500, y: 400 } });
  latestNippleProps.onEnd({ type: "end" }, { position: { x: 500, y: 400 } });

  expect(cam.lastPanTiltDrive?.end).toHaveBeenCalledWith(
    expect.objectContaining({ actionType: "end", position: { x: 500, y: 400 } }),
  );
  view.unmount();
  expect(cam.lastPanTiltDrive?.end).toHaveBeenCalledOnce();
});
