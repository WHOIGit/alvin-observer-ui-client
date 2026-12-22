import { afterEach, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import RecorderHeartbeatListener from "./RecorderHeartbeatListener.jsx";

afterEach(cleanup);

test("stores recorder heartbeats for the observer's own side", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.STARBOARD });
  renderWithProviders(<RecorderHeartbeatListener />, { store, client });

  act(() => {
    client.station(STATIONS.STARBOARD).emit.recorderHeartbeat({
      eventId: "evt-1",
      camera: "Cam 1",
      isRecording: true,
      filename: "clip_0042.mov",
    });
  });

  expect(store.getState().cameraControls.recorderHeartbeatData).toEqual({
    camera: "Cam 1",
    isRecording: true,
    filename: "clip_0042.mov",
  });
});

test("subscribes nowhere when ownStationId is null", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: null });
  renderWithProviders(<RecorderHeartbeatListener />, { store, client });

  for (const id of [STATIONS.PORT, STATIONS.STARBOARD, STATIONS.PILOT]) {
    expect(client.station(id).pinCount).toBe(0);
  }
});
