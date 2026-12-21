import { useSelector } from "react-redux";
import { normalizeStationId, STATIONS } from "../lib/imaging-client";
import {
  selectCamHeartbeatData,
  selectOwnStationId,
  selectActiveCamera,
} from "../features/camera-controls/cameraControlsSlice";

// check if CamHeartbeat owner and ObserverSide match.
// also need to check if activeCamera matches the camHeartBeat camera,
// there can be a delay in the confirmation message from the Imaging Server on cam change
//
// return true if port/P and stbd/S and activeCamera matches

export function isStationOwner(stationId, cameraOwner) {
  if (!stationId) return false;
  // The pilot always owns; otherwise the camera's owner station must match
  // this console's station. normalizeStationId owns the wire-name to
  // station-id mapping, so no wire vocabulary leaks here.
  return (
    stationId === STATIONS.PILOT ||
    normalizeStationId(cameraOwner) === stationId
  );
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
