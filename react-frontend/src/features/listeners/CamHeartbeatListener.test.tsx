import { afterEach, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import CamHeartbeatListener from "./CamHeartbeatListener.jsx";

afterEach(cleanup);

test("feeds the observer's own heartbeat into its station's slot", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PORT });
  renderWithProviders(<CamHeartbeatListener />, { store, client });

  act(() => {
    client.station(STATIONS.PORT).emit.camHeartbeat({
      camera: "cam-1",
      focus_mode: "MF",
    });
  });

  expect(store.getState().cameraControls.camHeartbeats.P).toMatchObject({
    camera: "cam-1",
    focus_mode: "MF",
  });
});

test.each([STATIONS.PORT, STATIONS.STARBOARD])(
  "pilot mirror of station %s routes into its slot",
  (stationId) => {
    const client = createMockImagingClient();
    const store = makeCameraControlsStore({ ownStationId: STATIONS.PILOT });
    renderWithProviders(<CamHeartbeatListener station={stationId} />, {
      store,
      client,
    });

    act(() => {
      client.station(stationId).emit.camHeartbeat({ camera: "some_cam" });
    });

    expect(
      store.getState().cameraControls.camHeartbeats[stationId]
    ).toMatchObject({ camera: "some_cam" });
    expect(store.getState().cameraControls.camHeartbeats.PL).toBeUndefined();
  }
);

test("subscribes nowhere when ownStationId is unset and no station is given", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: null });
  renderWithProviders(<CamHeartbeatListener />, { store, client });

  for (const id of [STATIONS.PORT, STATIONS.STARBOARD, STATIONS.PILOT]) {
    expect(client.station(id).pinCount).toBe(0);
  }
});
