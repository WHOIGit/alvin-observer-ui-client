// Get the environmental variables from the window object
// Local file: /public/configEnv.js
const envSettings = window;
// One entry per backend API version. Each entry is { server, path }.
export const WS_ENDPOINTS = envSettings.WS_ENDPOINTS;
// sealog url for iframe
export const SEALOG_URL = envSettings.SEALOG_URL;

// alvin-vitals system-health feed.
// REST base for the GET /health fallback (Caddy proxies to vitals:4050).
export const VITALS_REST_URL = envSettings.VITALS_URL;
// WS_ENDPOINTS key + namespace/event for the vitals socket push.
export const VITALS_WS_APIVERSION = "vitals";
export const VITALS_HEALTH_NAMESPACE = "/health";
export const HEALTH_SNAPSHOT_EVENT = "HealthSnapshot";
// Dev-only: seed the static fixture so the view renders without vitals running.
// Gated on DEV so the fixture is stripped from a production build entirely, and
// strict-equal so a stray "false" string in configEnv cannot switch it on.
export const MOCK_HEALTH =
  import.meta.env.DEV && envSettings.MOCK_HEALTH === true;

export const VIDEO_STREAM_CONFIG = {
  server: envSettings.VIDEO_STREAM_SERVER,
  protocol: envSettings.VIDEO_STREAM_PROTOCOL,
  urlTemplate: envSettings.VIDEO_STREAM_URL_TEMPLATE,
  portObserverVideo: envSettings.PORT_OBSERVER_VIDEO,
  stbdObserverVideo: envSettings.STBD_OBSERVER_VIDEO,
  portRecordVideo: envSettings.PORT_RECORDER_VIDEO,
  stbdRecordVideo: envSettings.STBD_RECORDER_VIDEO,
  pilotVideo: envSettings.PILOT_VIDEO,
};

// Suboptica encoder keys, used as the {name} in v1.5 /encoder/{name} REST
// paths. Distinct from the video stream names above (MediaMTX paths) and fixed
// by the Suboptica topology, so they live here rather than in configEnv.
export const ENCODER_KEYS = {
  portObserver: "port_mon_enc",
  stbdObserver: "stbd_mon_enc",
  pilot: "pilot_mon_enc",
  portRecorder: "port_rec_enc",
  stbdRecorder: "stbd_rec_enc",
};

export function getHighlightConfig() {
  const cfg = envSettings.HIGHLIGHT_CONFIG;
  return {
    enabled: Boolean(cfg?.enabled),
    projectId: cfg?.projectId ?? "1",
    environment: cfg?.environment ?? "production",
    backendUrl: cfg?.backendUrl,
    otlpEndpoint: cfg?.otlpEndpoint,
    propagateWsTraceContext: Boolean(cfg?.propagateWsTraceContext),
  };
}
