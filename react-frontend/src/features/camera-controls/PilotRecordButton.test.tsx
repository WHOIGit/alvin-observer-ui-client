import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import type { StationId } from "../../lib/imaging-client";
import PilotRecordButton from "./PilotRecordButton.jsx";
import { ObservedCameraProvider as RawObservedCameraProvider } from "./ObservedCameraProvider";

const ObservedCameraProvider = RawObservedCameraProvider as React.ComponentType<{
  station?: StationId | string | null;
  children?: React.ReactNode;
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

const MIRROR_STATIONS = [
  {
    station: STATIONS.PORT,
    label: /Record port Source/i,
    expectedCamera: "cam-1",
  },
  {
    station: STATIONS.STARBOARD,
    label: /Record stbd Source/i,
    expectedCamera: "cam-2",
  },
] as const;

test.each(MIRROR_STATIONS)(
  "delegates record command on pilot station with observer override ($station)",
  ({ station, label, expectedCamera }) => {
    const client = createFakeImagingClient({ enforcePinning: true });

    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PILOT,
      camHeartbeats: {
        [STATIONS.PORT]: { camera: "cam-1" },
        [STATIONS.STARBOARD]: { camera: "cam-2" },
      } as any,
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider station={station}>
        <PilotRecordButton />
      </ObservedCameraProvider>,
      { store, client },
    );

    const pilotStation = client.station(STATIONS.PILOT);
    const mirroredStation = client.station(station);
    expect(pilotStation.pinCount).toBe(1);
    expect(mirroredStation.pinCount).toBe(1);

    fireEvent.click(getByRole("button", { name: label }));

    expect(pilotStation.commands).toEqual([
      expect.objectContaining({
        stationId: STATIONS.PILOT,
        method: "record",
        value: expectedCamera,
        options: { as: station },
      }),
    ]);
    expect(mirroredStation.commands).toEqual([]);
  },
);

test.each(MIRROR_STATIONS)(
  "disables button when mirrored station has not reported a camera ($station)",
  ({ station, label }) => {
    const client = createFakeImagingClient({ enforcePinning: true });
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PILOT,
      camHeartbeats: {},
    });

    const { getByRole } = renderWithProviders(
      <ObservedCameraProvider station={station}>
        <PilotRecordButton />
      </ObservedCameraProvider>,
      { store, client },
    );

    const btn = getByRole("button", { name: label }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(client.commands).toEqual([]);
  },
);
