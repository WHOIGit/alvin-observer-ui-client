import { useSelector } from "react-redux";
import { STATIONS } from "../lib/imaging-client";
import {
  selectCamHeartbeatData,
  selectOwnStationId,
  selectActiveCamera,
} from "../features/camera-controls/cameraControlsSlice";

// Check whether this station owns the active camera. Also verifies that
// activeCamera matches the CamHeartbeat camera, since there can be a delay
// before the server confirms a camera change.

export function isStationOwner(stationId, cameraOwner) {
  if (!stationId) return false;
  return stationId === STATIONS.PILOT || cameraOwner === stationId;
}

export default function useIsOwner() {
  const camSettings = useSelector(selectCamHeartbeatData);
  const currentObserver = useSelector(selectOwnStationId);
  const activeCamera = useSelector(selectActiveCamera);

  const isOwner =
    camSettings?.camera === activeCamera &&
    isStationOwner(currentObserver, camSettings?.owner);

  return { isOwner };
}
