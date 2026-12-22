import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import {
  createFakeImagingClient,
  STATION_SCENARIOS,
} from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import {
  FOCUS_CONTROLS,
  FOCUS_MODES,
  STATIONS,
  ZOOM_CONTROLS,
} from "../../lib/imaging-client";
import RawFocusZoomButton from "./FocusZoomButton.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

const FocusZoomButton = RawFocusZoomButton as React.ComponentType<{
  id: string | number;
  buttonFunction: "focus" | "zoom";
  label: string;
  controlOneStop: string;
  controlContinuous: string;
  continuousSpeed?: number;
  activeFocusZoomButton: string | number | null;
  sendActiveFocusZoomButtonToParent: (
    id: string | number,
    active: string | number | null,
  ) => React.ReactNode;
}>;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => {
    vi.runOnlyPendingTimers();
  });
  cleanup();
  vi.useRealTimers();
});

test.each(STATION_SCENARIOS)(
  "drives step focus and stops on short click ($name)",
  (scenario) => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: {
          camera: "cam-1",
          focus_mode: FOCUS_MODES.MANUAL,
        },
      } as any,
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider>
        <FocusZoomButton
          id={1}
          buttonFunction="focus"
          label="Focus Near"
          controlOneStop={FOCUS_CONTROLS.NEAR_ONE_STOP}
          controlContinuous={FOCUS_CONTROLS.NEAR_CONTINUOUS}
          activeFocusZoomButton={null}
          sendActiveFocusZoomButtonToParent={() => null}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const btn = getByRole("button", { name: "Focus Near" });
    fireEvent.mouseDown(btn);
    fireEvent.mouseUp(btn);

    expect(client.station(scenario.stationId).drives).toEqual([
      {
        kind: "focus",
        cameraId: "cam-1",
        moves: [{ control: FOCUS_CONTROLS.NEAR_ONE_STOP }],
        stops: 1,
      },
    ]);
  },
);

test.each(STATION_SCENARIOS)(
  "drives continuous focus while held and stops on pointer release ($name)",
  (scenario) => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
      camHeartbeats: {
        [scenario.stationId]: {
          camera: "cam-1",
          focus_mode: FOCUS_MODES.MANUAL,
        },
      } as any,
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider>
        <FocusZoomButton
          id={2}
          buttonFunction="focus"
          label="Focus Near Hold"
          controlOneStop={FOCUS_CONTROLS.NEAR_ONE_STOP}
          controlContinuous={FOCUS_CONTROLS.NEAR_CONTINUOUS}
          activeFocusZoomButton={null}
          sendActiveFocusZoomButtonToParent={() => null}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const btn = getByRole("button", { name: "Focus Near Hold" });
    fireEvent.mouseDown(btn);
    act(() => {
      vi.advanceTimersByTime(600);
    });

    expect(client.station(scenario.stationId).drives).toEqual([
      {
        kind: "focus",
        cameraId: "cam-1",
        moves: [{ control: FOCUS_CONTROLS.NEAR_CONTINUOUS }],
        stops: 0,
      },
    ]);

    fireEvent.mouseUp(btn);

    expect(client.station(scenario.stationId).drives).toEqual([
      {
        kind: "focus",
        cameraId: "cam-1",
        moves: [{ control: FOCUS_CONTROLS.NEAR_CONTINUOUS }],
        stops: 1,
      },
    ]);
  },
);

test.each(STATION_SCENARIOS)(
  "drives continuous zoom with speed while held and stops on release ($name)",
  (scenario) => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: scenario.stationId as any,
      activeCamera: { camera: "cam-2", cam_name: "Cam 2" } as any,
      camHeartbeats: {
        [scenario.stationId]: {
          camera: "cam-2",
          focus_mode: FOCUS_MODES.AUTOFOCUS,
        },
      } as any,
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider>
        <FocusZoomButton
          id="zoomTele"
          buttonFunction="zoom"
          label="Tele"
          controlOneStop={ZOOM_CONTROLS.TELEPHOTO_ONE_STOP}
          controlContinuous={ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS}
          continuousSpeed={3}
          activeFocusZoomButton={null}
          sendActiveFocusZoomButtonToParent={() => null}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const btn = getByRole("button", { name: "Tele" });
    fireEvent.mouseDown(btn);
    act(() => {
      vi.advanceTimersByTime(600);
    });

    expect(client.station(scenario.stationId).drives).toEqual([
      {
        kind: "zoom",
        cameraId: "cam-2",
        moves: [{ control: ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, speed: 3 }],
        stops: 0,
      },
    ]);

    fireEvent.mouseUp(btn);

    expect(client.station(scenario.stationId).drives).toEqual([
      {
        kind: "zoom",
        cameraId: "cam-2",
        moves: [{ control: ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, speed: 3 }],
        stops: 1,
      },
    ]);
  },
);

test("disables focus button when camera is in autofocus mode", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT as any,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    camHeartbeats: {
      [STATIONS.PORT]: {
        camera: "cam-1",
        focus_mode: FOCUS_MODES.AUTOFOCUS,
      },
    } as any,
  });

  const { getByRole } = renderWithProviders(
    <ObservedCameraProvider>
      <FocusZoomButton
        id="focusNear"
        buttonFunction="focus"
        label="Focus Near"
        controlOneStop={FOCUS_CONTROLS.NEAR_ONE_STOP}
        controlContinuous={FOCUS_CONTROLS.NEAR_CONTINUOUS}
        activeFocusZoomButton={null}
        sendActiveFocusZoomButtonToParent={() => null}
      />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(
    (getByRole("button", { name: "Focus Near" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
