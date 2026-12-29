import { useEffect } from "react";
import { useSelector } from "react-redux";
import { H } from "highlight.run";
import {
  setObservabilityContext,
  stationIdToRole,
} from "../../lib/observability-context";
import {
  selectActiveCamera,
  selectCamHeartbeatData,
  selectOwnStationId,
} from "../camera-controls/cameraControlsSlice";

// Keeps Highlight's session identity and shared OTel span attributes in sync
// with the console's role (port / stbd / pilot) and current dive metadata.
export default function HighlightIdentityListener() {
  const ownStationId = useSelector(selectOwnStationId);
  const activeCamera = useSelector(selectActiveCamera);
  const camHeartbeat = useSelector(selectCamHeartbeatData);

  const role = stationIdToRole(ownStationId);
  const consoleMode = window.PILOT_MODE === true ? "pilot" : "observer";
  const dive = camHeartbeat?.dive ?? null;
  const cruise = camHeartbeat?.cruise ?? null;
  const version = camHeartbeat?.version ?? null;

  useEffect(() => {
    setObservabilityContext({ station: role, dive, cruise });
    H.identify(role, {
      station: role,
      consoleMode,
      ...(dive ? { dive } : {}),
      ...(cruise ? { cruise } : {}),
      ...(version ? { version } : {}),
      ...(activeCamera ? { activeCamera } : {}),
    });
  }, [role, consoleMode, dive, cruise, version, activeCamera]);

  return null;
}
