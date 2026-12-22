import { STATIONS } from "../src/lib/imaging-client";
import type { StationId } from "../src/lib/imaging-client";
import {
  NAMESPACE_PILOT,
  NAMESPACE_PORT,
  NAMESPACE_STARBOARD,
} from "../src/lib/imaging-client/protocol";

export type SocketUserScenario = {
  name: string;
  stationId: StationId;
  namespace: string; // always begins with "/"
  cameraCommand: string;
};

export const SOCKET_USER_SCENARIOS: SocketUserScenario[] = [
  {
    name: "port observer",
    stationId: STATIONS.PORT,
    namespace: NAMESPACE_PORT,
    cameraCommand: "COVP",
  },
  {
    name: "starboard observer",
    stationId: STATIONS.STARBOARD,
    namespace: NAMESPACE_STARBOARD,
    cameraCommand: "COVS",
  },
  {
    name: "pilot",
    stationId: STATIONS.PILOT,
    namespace: NAMESPACE_PILOT,
    cameraCommand: "COPL",
  },
];
