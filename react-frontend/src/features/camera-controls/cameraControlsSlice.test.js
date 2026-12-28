import { expect, test } from "vitest";
import { STATIONS } from "../../lib/imaging-client";
import reducer, { setOwnStationId } from "./cameraControlsSlice";

const stationState = {
  ownStationId: STATIONS.PORT,
  observerVideoSrc: "port_mon",
  recordVideoSrc: "port_rec",
  initialCamHeartbeats: { [STATIONS.PORT]: { camera: "port_cam" } },
  camHeartbeats: { [STATIONS.PORT]: { camera: "port_cam" } },
  activeCamera: { camera: "port_cam" },
  currentCamData: { currentSettings: {} },
  recorderHeartbeatData: { filename: "port.mov" },
  recorderResponseError: true,
};

test("switching sides drops the previous station's camera state", () => {
  const next = reducer(stationState, setOwnStationId(STATIONS.STARBOARD));
  expect(next.ownStationId).toBe(STATIONS.STARBOARD);
  expect(next.initialCamHeartbeats).toEqual({});
  expect(next.camHeartbeats).toEqual({});
  expect(next.activeCamera).toBeNull();
  expect(next.currentCamData).toBeNull();
  expect(next.recorderHeartbeatData).toBeNull();
  expect(next.recorderResponseError).toBe(false);
});

test("re-selecting the same side keeps the camera state", () => {
  const next = reducer(stationState, setOwnStationId(STATIONS.PORT));
  expect(next.activeCamera).toEqual({ camera: "port_cam" });
  expect(next.camHeartbeats).toEqual({ [STATIONS.PORT]: { camera: "port_cam" } });
  expect(next.recorderHeartbeatData).toEqual({ filename: "port.mov" });
});
