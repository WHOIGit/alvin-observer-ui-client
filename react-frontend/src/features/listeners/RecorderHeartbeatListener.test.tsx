import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import RecorderHeartbeatListener from "./RecorderHeartbeatListener.jsx";

afterEach(() => {
  cleanup();
});

test("stores normalized recorder heartbeats for the observer's own side", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.STARBOARD });
  renderWithProviders(<RecorderHeartbeatListener />, { store, client });

  act(() => {
    client.station(STATIONS.STARBOARD).emitRecorderHeartbeat({
      camera: "Cam 1",
      isRecording: true,
      filename: "clip_0042.mov",
    });
  });

  expect(store.getState().cameraControls.recorderHeartbeatData).toMatchObject({
    camera: "Cam 1",
    isRecording: true,
    filename: "clip_0042.mov",
  });
});

test("subscribes nowhere when ownStationId is null", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: null });
  renderWithProviders(<RecorderHeartbeatListener />, { store, client });

  expect(client.station(STATIONS.PORT).pinCount).toBe(0);
  expect(client.station(STATIONS.STARBOARD).pinCount).toBe(0);
  expect(client.station(STATIONS.PILOT).pinCount).toBe(0);
});

test("skips redundant dispatches when only eventId changes and unpins on unmount", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.STARBOARD });
  const dispatchSpy = vi.spyOn(store, "dispatch");
  const starboard = client.station(STATIONS.STARBOARD);

  const { unmount } = renderWithProviders(<RecorderHeartbeatListener />, {
    store,
    client,
  });
  expect(starboard.pinCount).toBe(1);

  act(() => {
    starboard.emitRecorderHeartbeat({
      eventId: "rec-1",
      camera: "Cam 1",
      isRecording: true,
      filename: "clip_0042.mov",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(1);

  act(() => {
    starboard.emitRecorderHeartbeat({
      eventId: "rec-2",
      camera: "Cam 1",
      isRecording: true,
      filename: "clip_0042.mov",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(1);

  act(() => {
    starboard.emitRecorderHeartbeat({
      eventId: "rec-3",
      camera: "Cam 1",
      isRecording: false,
      filename: "none",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(2);
  expect(store.getState().cameraControls.recorderHeartbeatData).toMatchObject({
    isRecording: false,
    filename: "none",
  });

  unmount();
  expect(starboard.pinCount).toBe(0);
});
