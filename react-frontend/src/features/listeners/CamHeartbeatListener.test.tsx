import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { FOCUS_MODES, STATIONS } from "../../lib/imaging-client";
import CamHeartbeatListener from "./CamHeartbeatListener.jsx";

afterEach(() => {
  cleanup();
});

test("feeds the observer's own heartbeat into its station's slot", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PORT });
  renderWithProviders(<CamHeartbeatListener />, { store, client });

  act(() => {
    client.station(STATIONS.PORT).emitCamHeartbeat({
      camera: "cam-1",
      focus_mode: FOCUS_MODES.MANUAL,
    });
  });

  expect(store.getState().cameraControls.camHeartbeats.P).toMatchObject({
    camera: "cam-1",
    focus_mode: FOCUS_MODES.MANUAL,
  });
});

test.each([STATIONS.PORT, STATIONS.STARBOARD])(
  "pilot mirror of station %s routes into its slot",
  (stationId) => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({ ownStationId: STATIONS.PILOT });
    renderWithProviders(<CamHeartbeatListener station={stationId} />, {
      store,
      client,
    });

    act(() => {
      client.station(stationId).emitCamHeartbeat({ camera: "cam-1" });
    });

    expect(
      store.getState().cameraControls.camHeartbeats[stationId]
    ).toMatchObject({ camera: "cam-1" });
    // The pilot's own slot is untouched by mirror traffic.
    expect(store.getState().cameraControls.camHeartbeats.PL).toBeUndefined();
    expect(client.station(STATIONS.PILOT).pinCount).toBe(0);
  }
);

test("subscribes nowhere when ownStationId is null and no station prop is passed", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: null });
  renderWithProviders(<CamHeartbeatListener />, { store, client });

  expect(client.station(STATIONS.PORT).pinCount).toBe(0);
  expect(client.station(STATIONS.STARBOARD).pinCount).toBe(0);
  expect(client.station(STATIONS.PILOT).pinCount).toBe(0);
});

test("skips redundant dispatches when only eventId or timestamp change and unpins on unmount", () => {
  const client = createFakeImagingClient();
  const store = makeCameraControlsStore({ ownStationId: STATIONS.PORT });
  const dispatchSpy = vi.spyOn(store, "dispatch");
  const port = client.station(STATIONS.PORT);

  const { unmount } = renderWithProviders(<CamHeartbeatListener />, {
    store,
    client,
  });
  expect(port.pinCount).toBe(1);

  act(() => {
    port.emitCamHeartbeat({
      eventId: "hb-1",
      timestamp: "2026-01-01T00:00:00.000Z",
      camera: "cam-1",
      iso: "100",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(1);

  act(() => {
    port.emitCamHeartbeat({
      eventId: "hb-2",
      timestamp: "2026-01-01T00:00:05.000Z",
      camera: "cam-1",
      iso: "100",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(1);

  act(() => {
    port.emitCamHeartbeat({
      eventId: "hb-3",
      timestamp: "2026-01-01T00:00:10.000Z",
      camera: "cam-1",
      iso: "400",
    });
  });
  expect(dispatchSpy).toHaveBeenCalledTimes(2);
  expect(store.getState().cameraControls.camHeartbeats.P).toMatchObject({
    camera: "cam-1",
    iso: "400",
  });

  unmount();
  expect(port.pinCount).toBe(0);
});
