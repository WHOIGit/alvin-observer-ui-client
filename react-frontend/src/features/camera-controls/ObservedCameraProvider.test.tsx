import { afterEach, describe, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import type { CameraHandle, Station, StationId } from "../../lib/imaging-client";
import {
  ObservedCameraProvider as RawObservedCameraProvider,
  useObservedCamera,
  useObservedStation,
  useOwnStation,
} from "./ObservedCameraProvider";
import {
  changeActiveCamera,
  storeCamHeartbeat,
} from "./cameraControlsSlice.js";

const ObservedCameraProvider = RawObservedCameraProvider as React.ComponentType<{
  station?: StationId | string | null;
  children?: React.ReactNode;
}>;

afterEach(() => {
  cleanup();
});

interface CapturedContext {
  observedStation: Station | null;
  observedCamera: CameraHandle | null;
  ownStation?: Station | null;
}

function Probe({
  capture,
  includeOwnStation = false,
}: {
  capture: (ctx: CapturedContext) => void;
  includeOwnStation?: boolean;
}) {
  const observedStation = useObservedStation();
  const observedCamera = useObservedCamera();
  capture({ observedStation, observedCamera });
  return includeOwnStation ? <OwnStationProbe capture={capture} /> : null;
}

function OwnStationProbe({
  capture,
}: {
  capture: (ctx: CapturedContext) => void;
}) {
  const observedStation = useObservedStation();
  const observedCamera = useObservedCamera();
  const ownStation = useOwnStation();
  capture({ observedStation, observedCamera, ownStation });
  return null;
}

describe("ObservedCameraProvider", () => {
  test("throws when hooks are called outside ObservedCameraProvider", () => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PORT as any,
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    function Orphan() {
      useObservedStation();
      return null;
    }

    try {
      expect(() =>
        renderWithProviders(<Orphan />, { store, client }),
      ).toThrow(/require an <ObservedCameraProvider> ancestor/);
    } finally {
      errorSpy.mockRestore();
    }
  });

  test("supplies null handles and pins no station when ownStationId is unset", () => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({ ownStationId: null });
    const captured: CapturedContext[] = [];

    renderWithProviders(
      <ObservedCameraProvider>
        <Probe
          includeOwnStation
          capture={(ctx) => {
            captured.push(ctx);
          }}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const latest = captured[captured.length - 1];
    expect(latest).toEqual({
      observedStation: null,
      observedCamera: null,
      ownStation: null,
    });
    expect(client.station(STATIONS.PORT).pinCount).toBe(0);
    expect(client.station(STATIONS.STARBOARD).pinCount).toBe(0);
    expect(client.station(STATIONS.PILOT).pinCount).toBe(0);
  });

  test("pins ownStationId on mount, curries activeCamera onto camera.id, updates on camera switch, and releases pin on unmount", () => {
    const client = createFakeImagingClient();
    const allCameras = [
      { camera: "cam-1", cam_name: "Cam 1", owner: "port" },
      { camera: "cam-2", cam_name: "Cam 2", owner: "port" },
    ];
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PORT as any,
      allCameras: allCameras as any,
      activeCamera: allCameras[0] as any,
    });

    const captured: CapturedContext[] = [];
    const view = renderWithProviders(
      <ObservedCameraProvider>
        <Probe
          capture={(ctx) => {
            captured.push(ctx);
          }}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const portStation = client.station(STATIONS.PORT);
    expect(portStation.pinCount).toBe(1);
    let latest = captured[captured.length - 1];
    expect(latest.observedStation?.id).toBe(STATIONS.PORT);
    expect(latest.observedCamera?.id).toBe("cam-1");

    latest.observedCamera!.setIso("400");

    act(() => {
      store.dispatch(changeActiveCamera({ camera: "cam-2" }));
    });

    latest = captured[captured.length - 1];
    expect(latest.observedCamera?.id).toBe("cam-2");
    latest.observedCamera!.setIso("800");

    expect(portStation.commands).toEqual([
      expect.objectContaining({
        method: "setIso",
        cameraId: "cam-1",
        value: "400",
      }),
      expect.objectContaining({
        method: "setIso",
        cameraId: "cam-2",
        value: "800",
      }),
    ]);

    view.unmount();
    expect(portStation.pinCount).toBe(0);
  });

  test("mirrors an observer station inside a pilot console while useOwnStation pins and returns pilot", () => {
    const client = createFakeImagingClient();
    const store = makeCameraControlsStore({
      ownStationId: STATIONS.PILOT,
      activeCamera: {
        camera: "cam-pilot",
        cam_name: "Pilot Cam",
        owner: "pilot",
      } as any,
      camHeartbeats: {
        [STATIONS.PORT]: { camera: "cam-1" },
      } as any,
    });

    const captured: CapturedContext[] = [];
    const view = renderWithProviders(
      <ObservedCameraProvider station={STATIONS.PORT}>
        <Probe
          includeOwnStation
          capture={(ctx) => {
            captured.push(ctx);
          }}
        />
      </ObservedCameraProvider>,
      { store, client },
    );

    const portStation = client.station(STATIONS.PORT);
    const pilotStation = client.station(STATIONS.PILOT);

    let latest = captured[captured.length - 1];
    expect(latest.observedStation?.id).toBe(STATIONS.PORT);
    expect(latest.observedCamera?.id).toBe("cam-1");
    expect(latest.ownStation?.id).toBe(STATIONS.PILOT);
    expect(portStation.pinCount).toBe(1);
    expect(pilotStation.pinCount).toBe(1);

    // Updating the mirrored station's heartbeat updates observedCamera.id,
    // independent of the pilot's own activeCamera.
    act(() => {
      store.dispatch(
        storeCamHeartbeat({
          stationId: STATIONS.PORT,
          heartbeat: { camera: "cam-2" },
        } as any),
      );
    });
    latest = captured[captured.length - 1];
    expect(latest.observedCamera?.id).toBe("cam-2");

    // Delegated commands issued via useOwnStation() succeed on the pinned pilot station.
    latest.ownStation!.record(latest.observedCamera!.id!, {
      as: latest.observedStation!.id,
    });
    expect(pilotStation.commands).toEqual([
      expect.objectContaining({
        stationId: STATIONS.PILOT,
        method: "record",
        value: "cam-2",
        options: { as: STATIONS.PORT },
      }),
    ]);

    view.unmount();
    expect(portStation.pinCount).toBe(0);
    expect(pilotStation.pinCount).toBe(0);
  });
});
