import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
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

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  latestNippleProps = null;
  mockDestroy.mockClear();
  cleanup();
  vi.useRealTimers();
});

test("records start, move updates, and end for a complete pan/tilt gesture", () => {
  const client = createFakeImagingClient({ enforcePinning: true });
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", hasPanTilt: true },
    } as any),
  );

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <Joystick />
    </ObservedCameraProvider>,
    { store, client },
  );

  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(view.getByTestId("mock-nipple")).toBeTruthy();

  const moveSample = {
    position: { x: 560, y: 380 },
    distance: 63.2,
    angle: { radian: 0.32, degree: 18.4 },
    direction: { x: "right", y: "up", angle: "right" },
  };

  latestNippleProps.onStart(
    { type: "start" },
    { position: { x: 500, y: 400 } },
  );
  latestNippleProps.onMove({ type: "move" }, moveSample);
  latestNippleProps.onEnd(
    { type: "end" },
    { position: { x: 500, y: 400 }, distance: 0 },
  );

  expect(client.station(STATIONS.PORT).panTiltDrives).toEqual([
    {
      cameraId: "cam-1",
      startMove: {
        actionType: "start",
        position: { x: 500, y: 400 },
        distance: undefined,
        angle: undefined,
        direction: undefined,
      },
      updates: [
        {
          actionType: "move",
          ...moveSample,
        },
      ],
      endMove: {
        actionType: "end",
        position: { x: 500, y: 400 },
        distance: 0,
        angle: undefined,
        direction: undefined,
      },
      ended: true,
      canceled: false,
    },
  ]);
});

test("stops an active pan/tilt gesture and releases pins when unmounted", () => {
  const client = createFakeImagingClient({ enforcePinning: true });
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", hasPanTilt: true },
    } as any),
  );

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <Joystick />
    </ObservedCameraProvider>,
    { store, client },
  );

  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(view.getByTestId("mock-nipple")).toBeTruthy();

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

  const portStation = client.station(STATIONS.PORT);
  expect(portStation.panTiltDrives[0]?.ended).toBe(false);

  view.unmount();

  expect(portStation.panTiltDrives).toEqual([
    {
      cameraId: "cam-1",
      startMove: expect.objectContaining({
        actionType: "start",
        position: { x: 500, y: 400 },
      }),
      updates: [
        expect.objectContaining({
          actionType: "move",
          position: { x: 560, y: 380 },
        }),
      ],
      endMove: {
        actionType: "end",
        position: { x: 560, y: 380 },
      },
      ended: true,
      canceled: false,
    },
  ]);
  expect(mockDestroy).toHaveBeenCalledTimes(1);
  expect(portStation.pinCount).toBe(0);
});

test("stops an active pan/tilt gesture and unmounts widget when hasPanTilt becomes false", () => {
  const client = createFakeImagingClient({ enforcePinning: true });
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
  });
  store.dispatch(
    storeCamHeartbeat({
      stationId: STATIONS.PORT,
      heartbeat: { camera: "cam-1", hasPanTilt: true },
    } as any),
  );

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <Joystick />
    </ObservedCameraProvider>,
    { store, client },
  );

  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(view.getByTestId("mock-nipple")).toBeTruthy();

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

  act(() => {
    store.dispatch(
      storeCamHeartbeat({
        stationId: STATIONS.PORT,
        heartbeat: { camera: "cam-1", hasPanTilt: false },
      } as any),
    );
  });

  const portStation = client.station(STATIONS.PORT);
  expect(portStation.panTiltDrives).toEqual([
    expect.objectContaining({
      cameraId: "cam-1",
      endMove: {
        actionType: "end",
        position: { x: 560, y: 380 },
      },
      ended: true,
      canceled: false,
    }),
  ]);
  expect(mockDestroy).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId("mock-nipple")).toBeNull();
});
