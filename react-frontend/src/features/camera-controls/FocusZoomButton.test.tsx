import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { FOCUS_CONTROLS, FOCUS_MODES, STATIONS, ZOOM_CONTROLS } from "../../lib/imaging-client";
import FocusZoomButton from "./FocusZoomButton.jsx";
import { ObservedCameraProvider } from "./ObservedCameraProvider";

afterEach(() => {
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

function setup(props: Record<string, unknown>) {
  vi.useFakeTimers();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    camHeartbeats: { [STATIONS.PORT]: { focus_mode: FOCUS_MODES.MANUAL } },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <FocusZoomButton
        activeFocusZoomButton={null}
        sendActiveFocusZoomButtonToParent={() => null}
        {...props}
      />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { client, ...view };
}

test("moves one stop and stops on short click", () => {
  const { client, getByRole } = setup({
    id: 1,
    buttonFunction: "focus",
    label: "Focus Near",
    controlOneStop: FOCUS_CONTROLS.NEAR_ONE_STOP,
    controlContinuous: FOCUS_CONTROLS.NEAR_CONTINUOUS,
  });
  const btn = getByRole("button", { name: "Focus Near" });

  fireEvent.mouseDown(btn);
  fireEvent.mouseUp(btn);

  const drive = client.station(STATIONS.PORT).camera(null).drive("focus");
  expect(drive.move).toHaveBeenCalledWith(FOCUS_CONTROLS.NEAR_ONE_STOP);
  expect(drive.stop).toHaveBeenCalledOnce();
});

test("drives continuously with speed while held and stops on release", () => {
  const { client, getByRole } = setup({
    id: 2,
    buttonFunction: "zoom",
    label: "Zoom In",
    controlOneStop: ZOOM_CONTROLS.TELEPHOTO_ONE_STOP,
    controlContinuous: ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS,
    continuousSpeed: 3,
  });
  const btn = getByRole("button", { name: "Zoom In" });
  const drive = client.station(STATIONS.PORT).camera(null).drive("zoom");

  fireEvent.mouseDown(btn);
  act(() => vi.advanceTimersByTime(500));

  expect(drive.move).toHaveBeenCalledWith(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 3);
  expect(drive.stop).not.toHaveBeenCalled();

  fireEvent.mouseUp(btn);
  expect(drive.stop).toHaveBeenCalledOnce();
});
