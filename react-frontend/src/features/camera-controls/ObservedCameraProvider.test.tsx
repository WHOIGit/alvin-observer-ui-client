import { afterEach, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { changeActiveCamera } from "./cameraControlsSlice";
import {
  ObservedCameraProvider,
  useObservedCamera,
  useObservedStation,
  useOwnStation,
} from "./ObservedCameraProvider";

afterEach(cleanup);

function makeObservedProbe() {
  const seen: { station: any; camera: any } = { station: null, camera: null };
  const Probe = () => {
    seen.station = useObservedStation();
    seen.camera = useObservedCamera();
    return null;
  };
  return { seen, Probe };
}

function makeMirrorProbe() {
  const seen: { station: any; camera: any; own: any } = {
    station: null,
    camera: null,
    own: null,
  };
  const Probe = () => {
    seen.station = useObservedStation();
    seen.camera = useObservedCamera();
    seen.own = useOwnStation();
    return null;
  };
  return { seen, Probe };
}

test("unset ownStationId supplies null handles and pins nothing", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({ ownStationId: null });
  const { seen, Probe } = makeObservedProbe();

  renderWithProviders(
    <ObservedCameraProvider>
      <Probe />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(seen).toEqual({ station: null, camera: null });
  expect(client.station).not.toHaveBeenCalled();
  expect(client.station(STATIONS.PORT).pinCount).toBe(0);
});

test("own station pins on mount, tracks activeCamera, and releases on unmount", () => {
  const client = createMockImagingClient();
  const allCameras = [{ camera: "cam-1" }, { camera: "cam-2" }] as any;
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras,
    activeCamera: allCameras[0],
  } as any);
  const { seen, Probe } = makeObservedProbe();

  const view = renderWithProviders(
    <ObservedCameraProvider>
      <Probe />
    </ObservedCameraProvider>,
    { store, client },
  );
  const port = client.station(STATIONS.PORT);

  expect(port.acquire).toHaveBeenCalledTimes(1);
  expect(port.pinCount).toBe(1);
  expect(seen).toEqual({ station: port, camera: port.camera("cam-1") });
  expect(seen.camera.id).toBe("cam-1");

  act(() => {
    store.dispatch(changeActiveCamera({ camera: "cam-2" }));
  });
  expect(seen.camera).toBe(port.camera("cam-2"));
  expect(seen.camera.id).toBe("cam-2");

  view.unmount();
  expect(port.pinCount).toBe(0);
});

test("mirror provider pins mirrored station while useOwnStation pins console station", () => {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PILOT,
    activeCamera: { camera: "pilot-cam" } as any,
    camHeartbeats: { [STATIONS.PORT]: { camera: "port-cam" } } as any,
  });
  const { seen, Probe } = makeMirrorProbe();

  const view = renderWithProviders(
    <ObservedCameraProvider station={STATIONS.PORT as any}>
      <Probe />
    </ObservedCameraProvider>,
    { store, client },
  );

  expect(seen).toEqual({
    station: client.station(STATIONS.PORT),
    camera: client.station(STATIONS.PORT).camera("port-cam"),
    own: client.station(STATIONS.PILOT),
  });
  expect(seen.camera.id).toBe("port-cam");
  expect(client.station(STATIONS.PORT).pinCount).toBe(1);
  expect(client.station(STATIONS.PILOT).pinCount).toBe(1);

  view.unmount();
  expect(client.station(STATIONS.PORT).pinCount).toBe(0);
  expect(client.station(STATIONS.PILOT).pinCount).toBe(0);
});
