/**
 * High-level client for the Alvin Imaging System.
 *
 * The API is topology-shaped, mirroring the backend's internal domain model:
 * a client has stations (port / starboard / pilot); a station has cameras, a
 * recorder, and a router. Consumers ask for a station, then either issue
 * semantic commands ("set this camera's ISO") or subscribe to typed event
 * channels (heartbeats, receipts, connection status). Nothing here knows
 * about React or Redux, and nothing outside this library knows the wire
 * protocol is Socket.IO.
 */

import { v4 as uuidv4 } from "uuid";
import type { Socket } from "socket.io-client";
import { H } from "highlight.run";
import { SpanStatusCode, context, propagation } from "@opentelemetry/api";
import type { Context, Span } from "@opentelemetry/api";
import {
  getObservabilityAttributes,
  getObservabilitySessionId,
} from "../observability-context";
import {
  createConnectionPool,
  shouldPropagateWsTraceContext,
} from "./connection-pool";
import type { ConnectionPool } from "./connection-pool";
import {
  ACTIONS,
  EVENTS,
  NAMESPACE_ROOT,
  NAMESPACE_SYSTEM,
  RECORD_STOP,
  WHITE_BALANCE_ONE_PUSH_TRIGGER,
  buildCameraCommand,
  getStationInfo,
} from "./protocol";
import { COMMAND_KINDS, CommandFailedError } from "./commands";
import type { CommandKind } from "./commands";
import type { StationId } from "./protocol";
import { FOCUS_CONTROLS, ZOOM_CONTROLS } from "./domain";
import type { FocusControl, ZoomControl } from "./domain";
import type {
  CommandResult,
  ConnectionStatusEvent,
  SentCommand,
  Unsubscribe,
  WsEndpoints,
} from "./types";
import type {
  CameraArrayEntry,
  CameraCommandBody,
  CameraCommandPayload,
  CommandReceipt,
} from "./wire";
import {
  normalizeCamHeartbeat,
  normalizeCameraList,
  normalizeCameraSettings,
  normalizeRecorderHeartbeat,
} from "./telemetry";
import type {
  CamHeartbeat,
  CameraListEntry,
  CameraSettings,
  NavHeartbeat,
  RecorderHeartbeat,
  RouterPortEntry,
  SensorHeartbeat,
  SystemMessage,
} from "./telemetry";

const V1 = "1";
const V1_5 = "1.5";

/** Upper bound on unacknowledged commands tracked per station. */
const MAX_PENDING_ACKS = 256;

/** How long a command span waits for a receipt before closing as timed out. */
const COMMAND_SPAN_TIMEOUT_MS = 15_000;

/**
 * Command kinds safe to drop first when the pending-ack table overflows:
 * high-rate fire-and-forget drives whose individual receipts nobody waits
 * on. Evicting these first means a pan/tilt burst can never orphan a
 * still-pending meaningful receipt (camera select, record).
 */
const EVICTABLE_COMMAND_KINDS: ReadonlySet<CommandKind> = new Set([
  COMMAND_KINDS.PAN_TILT,
  COMMAND_KINDS.FOCUS,
  COMMAND_KINDS.ZOOM,
]);

/**
 * How long a connection opened just to carry a command (no acquire held)
 * lingers before it is released. Long enough for the emit to flush after
 * connect; short enough that an unadopted connection doesn't leak.
 */
const SEND_CONNECTION_LINGER_MS = 30_000;

/**
 * Delay before a drive's stop goes out, so it cannot collide with the move
 * command sent just before it.
 */
const DRIVE_STOP_DELAY_MS = 10;

/**
 * Keepalive cadence for a continuous pan/tilt move: the wire expects the
 * latest move to be re-sent at this interval for as long as it is held.
 */
const PAN_TILT_RESEND_MS = 100;

/** Escape-hatch context for low-level Station.send(). */
export interface CommandContext {
  /** The station's active camera; becomes the payload's `camera` field. */
  activeCamera?: string | null;
}

export interface RecordOptions {
  /**
   * Override for the previously recorded camera's ID, which the legacy
   * protocol requires on non-delegated record-source commands. When
   * omitted, the library resolves it from the recorder's own telemetry.
   */
  previousCamera?: string | null;
  /**
   * Pilot only: delegate the recording to an observer station. The library
   * doesn't police the target; the backend honors only observer stations.
   */
  as?: StationId;
}

/**
 * Joystick move descriptor (nipplejs-shaped). The library treats it as
 * opaque except for actionType/distance, which the keepalive rewrites on
 * the synthetic hold-still move.
 */
export interface PanTiltMove {
  actionType?: string;
  distance?: number;
  [key: string]: unknown;
}

/** A continuous pan/tilt move in progress; see CameraHandle.startPanTilt. */
export interface PanTiltDrive {
  /** Replace the move re-sent on each keepalive tick. */
  update(move: PanTiltMove): void;
  /**
   * Send the final `"end"` move (synthesizing one at the last known position
   * when omitted, e.g. on UI teardown) and stop the keepalive. Idempotent.
   */
  end(move?: PanTiltMove): void;
  /** Stop the keepalive without sending anything. */
  cancel(): void;
}

export type DriveKind = "focus" | "zoom";

/** A focus or zoom drive; see CameraHandle.drive. */
export interface CameraDrive {
  /**
   * Send a drive control value (one-stop or continuous; speed applies only
   * to continuous zoom).
   */
  move(control: FocusControl | ZoomControl | string, speed?: number): SentCommand;
  /**
   * End the current move with this drive's own stop value. The legacy
   * protocol expects a stop after one-stop steps too; sending is delayed
   * briefly so it cannot collide with the move it follows.
   */
  stop(): void;
}

export interface CameraHandle {
  readonly id: string | null;
  setIso(value: string): SentCommand;
  setShutter(value: string): SentCommand;
  setIris(value: string): SentCommand;
  setExposureMode(value: string): SentCommand;
  setFocusMode(value: string): SentCommand;
  setWhiteBalance(value: string): SentCommand;
  /** Fire an armed one-push white balance (see WHITE_BALANCE_MODES.ONE_PUSH). */
  triggerOnePushWhiteBalance(): SentCommand;
  /** Drive focus with a FOCUS_CONTROLS value; STOP ends a continuous move. */
  focus(control: FocusControl | string): SentCommand;
  /**
   * Drive zoom with a ZOOM_CONTROLS value; STOP ends a continuous move.
   * Speed applies only to the continuous controls.
   */
  zoom(control: ZoomControl | string, speed?: number): SentCommand;
  /**
   * A uniform handle for one drive: `move` routes to the matching control
   * channel and `stop` sends that drive's own stop value, so callers can't
   * mispair a drive with another drive's stop.
   */
  drive(kind: DriveKind): CameraDrive;
  /** Joystick pan/tilt; `value` is the nipplejs-shaped move descriptor. */
  panTilt(value: unknown): SentCommand;
  /**
   * Begin a continuous joystick move. The wire has no keepalive of its
   * own: the latest move is re-sent every 100 ms until end() or cancel();
   * until the first update, the start position is re-sent as a distance-0
   * move, matching the historical spitter.
   */
  startPanTilt(move: PanTiltMove): PanTiltDrive;
  /**
   * Trigger a single still capture now. `transferImage` requests the image
   * be transferred off the vehicle.
   */
  captureStill(options?: { transferImage?: boolean }): SentCommand;
  /**
   * Set the recurring still-capture interval, in seconds as a string
   * (e.g. "20"); "0" stops the recurring capture.
   */
  setCaptureInterval(seconds: string): SentCommand;
}

export interface Station {
  readonly id: StationId;
  /**
   * Pin this station's connection open. Every subscription pins it too;
   * hold an acquire() for the lifetime of a UI that issues commands so the
   * good-bye/disconnect only happens when the station is truly idle.
   */
  acquire(): Unsubscribe;
  camera(id: string | null): CameraHandle;

  // Commands
  selectCamera(cameraId: string): SentCommand;
  /**
   * Ask the server to broadcast the camera's settings options
   * (current_settings). The legacy protocol has no dedicated request;
   * re-selecting the camera is what triggers the broadcast.
   */
  requestCameraSettings(cameraId: string): SentCommand;
  record(cameraId: string, options?: RecordOptions): SentCommand;
  stopRecording(options?: { as?: StationId }): SentCommand;
  takeRoute(input: string, output: string): SentCommand;
  /** Escape hatch for actions without a dedicated method. */
  send(body: CameraCommandBody, context?: CommandContext): SentCommand;

  // Incoming channels; each returns an unsubscribe function.
  onCamHeartbeat(cb: (msg: CamHeartbeat) => void): Unsubscribe;
  onRecorderHeartbeat(cb: (msg: RecorderHeartbeat) => void): Unsubscribe;
  /**
   * Fires when the station's recorder starts a new clip, with the recorded
   * camera's display name as the recorder reports it. Detection tracks the
   * recorder heartbeat's active `(camera, filename)` pair (resetting when
   * idle). If a recording is already underway when subscribing and no
   * `record()` command has been issued for this station since subscribing,
   * that initial heartbeat establishes the baseline without firing. The
   * pilot's own recorder heartbeat carries no per-clip filename, so this
   * never fires for it.
   */
  onRecordingStarted(cb: (camera: string) => void): Unsubscribe;
  onConnectionStatus(cb: (event: ConnectionStatusEvent) => void): Unsubscribe;
  onCameraList(cb: (cameras: CameraListEntry[]) => void): Unsubscribe;
  onRouterInputs(cb: (inputs: RouterPortEntry[]) => void): Unsubscribe;
  onRouterOutputs(cb: (outputs: RouterPortEntry[]) => void): Unsubscribe;
  onCameraSettings(cb: (msg: CameraSettings) => void): Unsubscribe;
  /**
   * Fires once per settled command — the same outcome that resolves or
   * rejects the command's promise. This is the single feed for shared-state
   * mirrors (promises are for call-site-local flow). Subscribing does not
   * pin the station's connection; delivery rides the command send path.
   * Commands evicted past the pending cap (256 outstanding) never produce
   * a result.
   *
   * `shouldDeliver`, if given, filters at the source: results for which it
   * returns false are dropped before `cb` runs. A subscriber that only
   * mirrors a few command kinds can skip the high-frequency ones (pan/tilt
   * at 10 Hz, focus, zoom) entirely rather than being invoked and no-op'ing.
   */
  onCommandResult(
    cb: (result: CommandResult) => void,
    shouldDeliver?: (result: CommandResult) => boolean
  ): Unsubscribe;
}

export interface ImagingClientOptions {
  /** Endpoint table; defaults to reading window.WS_ENDPOINTS lazily. */
  endpoints?: WsEndpoints | (() => WsEndpoints);
  /** Injectable for deterministic tests. */
  uuid?: () => string;
  now?: () => Date;
}

export interface ImagingClient {
  station(stationId: StationId): Station;

  // Vehicle-wide channels
  onNavHeartbeat(cb: (msg: NavHeartbeat) => void): Unsubscribe;
  onSensorHeartbeat(cb: (msg: SensorHeartbeat) => void): Unsubscribe;
  /** v1.5 system alerts (buffered alerts replay on connect server-side). */
  onSystemMessage(cb: (msg: SystemMessage) => void): Unsubscribe;

  // v1.5 REST
  restartEncoder(name: string): Promise<void>;
  rebootEncoder(name: string): Promise<void>;

  /**
   * Hard teardown of every connection this client owns, without the
   * per-namespace good-bye. Intended for tests and full shutdowns; the
   * shared client normally lives for the page's lifetime.
   */
  close(): void;
}

function defaultEndpoints(): WsEndpoints {
  return (globalThis as { WS_ENDPOINTS?: WsEndpoints }).WS_ENDPOINTS as WsEndpoints;
}

function injectTraceContext(ctx: Context, payload: CameraCommandPayload): void {
  let targetCtx = ctx;
  const sessionId = getObservabilitySessionId();
  if (sessionId) {
    const existing = propagation.getBaggage(targetCtx);
    if (!existing?.getEntry("highlight.session_id")) {
      targetCtx = propagation.setBaggage(
        targetCtx,
        (existing ?? propagation.createBaggage()).setEntry(
          "highlight.session_id",
          { value: sessionId }
        )
      );
    }
  }
  const carrier: Record<string, string> = {};
  propagation.inject(targetCtx, carrier);
  if (Object.keys(carrier).length > 0) {
    payload._trace = carrier;
  }
}

/**
 * The incoming `newCameraCommand` event multiplexes several server message
 * shapes; anything that is not a recognized broadcast is treated as a
 * command receipt, matching the historical dispatch order.
 */
function isBroadcastShape(msg: object): boolean {
  return (
    "current_settings" in msg ||
    "camera_array" in msg ||
    "router_output_array" in msg ||
    "router_input_array" in msg
  );
}

/** The wire's observerSideOverride field speaks namespace names. */
function delegationTarget(station: StationId): "port" | "stbd" {
  return getStationInfo(station).namespace as "port" | "stbd";
}

export function createImagingClient(options: ImagingClientOptions = {}): ImagingClient {
  const getEndpoints =
    typeof options.endpoints === "function"
      ? options.endpoints
      : options.endpoints !== undefined
        ? () => options.endpoints as WsEndpoints
        : defaultEndpoints;
  const uuid = options.uuid ?? uuidv4;
  const now = options.now ?? (() => new Date());

  const pool: ConnectionPool = createConnectionPool(getEndpoints);

  // Sockets that have emitted at least one lifecycle event. Used by
  // onConnectionStatus to replay a disconnected state to late subscribers:
  // a fresh socket's first event is always imminent, so it gets no replay,
  // but a pooled socket mid-outage must not look like "no news yet".
  const everActiveSockets = new WeakSet<Socket>();

  function subscribe(
    namespace: string,
    apiVersion: string,
    event: string,
    handler: (...args: any[]) => void
  ): Unsubscribe {
    const { socket, release } = pool.acquire(namespace, apiVersion);
    socket.on(event, handler);
    return () => {
      try {
        socket.off(event, handler);
      } catch (_) {
        /* socket may already be gone */
      }
      release();
    };
  }

  function createStation(id: StationId): Station {
    const info = getStationInfo(id);
    const namespacePath = info.namespacePath;
    const stationRole = info.namespace as "pilot" | "port" | "stbd";

    interface CommandResultSubscriber {
      cb: (result: CommandResult) => void;
      shouldDeliver?: (result: CommandResult) => boolean;
    }
    const commandResultCallbacks = new Set<CommandResultSubscriber>();

    interface PendingCommand {
      kind: CommandKind | null;
      payload: SentCommand["payload"];
      resolve: (result: CommandResult) => void;
      reject: (error: Error) => void;
      span?: Span;
      spanEnded?: boolean;
      timeoutId?: ReturnType<typeof setTimeout>;
      onGestureError?: () => void;
    }
    const pendingAcks = new Map<string, PendingCommand>();

    interface ActiveGesture {
      span: Span;
      ctx: Context;
      ticks: number;
      errors: number;
      stopTimer?: ReturnType<typeof setTimeout>;
      stopLoop?: () => void;
    }
    const activeDrives = new Map<DriveKind, ActiveGesture>();
    const activePanTilts = new Set<ActiveGesture>();

    function finishCommandSpan(
      pending: PendingCommand,
      abandonedReason?: "evicted" | "timeout" | "client_closed",
      failedError?: CommandFailedError
    ) {
      if (pending.timeoutId !== undefined) {
        clearTimeout(pending.timeoutId);
        pending.timeoutId = undefined;
      }
      if (!pending.span || pending.spanEnded) return;
      pending.spanEnded = true;
      if (failedError) {
        pending.span.recordException(failedError);
        pending.span.setStatus({
          code: SpanStatusCode.ERROR,
          message: failedError.message,
        });
        const attrs = getObservabilityAttributes(stationRole);
        H.consumeError(failedError, "Camera command failed", {
          ...attrs,
          eventId: failedError.result.eventId,
          kind: String(failedError.result.kind ?? ""),
          action: String(failedError.result.payload.action?.name ?? ""),
          status: String(failedError.result.receipt.receipt?.status ?? ""),
          station: attrs["alvin.station"] ?? stationRole,
          targetStation: pending.payload.observerSideOverride ?? stationRole,
        });
      } else if (abandonedReason) {
        pending.span.setAttribute(
          "alvin.command.abandoned_reason",
          abandonedReason
        );
        pending.span.setStatus({
          code: SpanStatusCode.ERROR,
          message: abandonedReason,
        });
      } else {
        pending.span.setStatus({ code: SpanStatusCode.OK });
      }
      pending.span.end();
    }

    function finishGesture(gesture: ActiveGesture, abandoned?: "client_closed") {
      if (gesture.stopTimer !== undefined) {
        clearTimeout(gesture.stopTimer);
        gesture.stopTimer = undefined;
      }
      gesture.stopLoop?.();
      gesture.span.setAttributes({
        "alvin.gesture.tick_count": gesture.ticks,
        "alvin.gesture.error_count": gesture.errors,
      });
      if (abandoned) {
        gesture.span.setAttribute("alvin.command.abandoned_reason", abandoned);
        gesture.span.setStatus({ code: SpanStatusCode.ERROR, message: abandoned });
      }
      gesture.span.end();
    }

    // The socket most recently used for sending. After the station's last
    // reference is released and its connection torn down, stray sends (e.g.
    // a debounced stop firing after a UI unmounts) go to this dead socket,
    // where socket.io buffers them forever — the same silent swallow the
    // legacy hook had — instead of resurrecting the connection.
    let lastSendSocket: Socket | null = null;

    // Station-level telemetry the command builders draw on: the active
    // camera, the camera list (to resolve the recorder's display names to
    // camera IDs), and the recorder's current source.
    let latestActiveCamera: string | null = null;
    let latestCameraList: CameraArrayEntry[] = [];
    let latestRecorderSource: string | null = null;
    let latestActiveRecording:
      | { camera: string; filename: string }
      | null
      | undefined;

    stationResets.set(id, () => {
      for (const pending of pendingAcks.values()) {
        finishCommandSpan(pending, "client_closed");
      }
      pendingAcks.clear();
      for (const drive of activeDrives.values()) {
        finishGesture(drive, "client_closed");
      }
      activeDrives.clear();
      for (const pt of activePanTilts) {
        finishGesture(pt, "client_closed");
      }
      activePanTilts.clear();
      lastSendSocket = null;
      latestActiveCamera = null;
      latestCameraList = [];
      latestRecorderSource = null;
      latestActiveRecording = undefined;
    });

    // These listeners ride on whatever socket currently backs this
    // namespace, without holding a reference of their own. Sockets are
    // recreated when the pool entry cycles, so track attachment per socket
    // instance.
    const stationListenersAttached = new WeakSet<Socket>();
    function ensureStationListeners(socket: Socket) {
      if (stationListenersAttached.has(socket)) return;
      stationListenersAttached.add(socket);
      latestActiveRecording = undefined;
      socket.on(EVENTS.camHeartbeat, (msg) => {
        const heartbeat = normalizeCamHeartbeat(msg);
        latestActiveCamera = heartbeat.camera ?? null;
      });
      socket.on(EVENTS.recorderHeartbeat, (msg) => {
        const heartbeat = normalizeRecorderHeartbeat(msg);
        // Only the observer-shaped heartbeat names the recorder's source.
        if ("isRecording" in heartbeat) {
          latestRecorderSource = heartbeat.camera ?? null;
          latestActiveRecording =
            heartbeat.isRecording && heartbeat.filename !== null
              ? { camera: heartbeat.camera, filename: heartbeat.filename }
              : null;
        }
      });
      socket.on(EVENTS.newCameraCommand, (msg: unknown) => {
        if (!msg || typeof msg !== "object") return;
        if (isBroadcastShape(msg)) {
          if ("camera_array" in msg) {
            latestCameraList = (msg as { camera_array: CameraArrayEntry[] })
              .camera_array;
          }
          return;
        }
        const receipt = msg as CommandReceipt;
        if (typeof receipt.eventId !== "string") return;
        const pending = pendingAcks.get(receipt.eventId);
        if (!pending) return;
        pendingAcks.delete(receipt.eventId);

        const result: CommandResult = {
          kind: pending.kind,
          // FIXME: Wire leak - see CommandResult.value.
          value: pending.payload.action?.value,
          isOk: receipt.receipt?.status === "OK",
          eventId: receipt.eventId,
          payload: pending.payload,
          receipt,
        };
        if (
          result.isOk &&
          pending.kind === COMMAND_KINDS.SELECT_CAMERA &&
          typeof result.value === "string"
        ) {
          latestActiveCamera = result.value;
        }
        if (result.isOk) {
          finishCommandSpan(pending);
          pending.resolve(result);
        } else {
          const err = new CommandFailedError(result);
          finishCommandSpan(pending, undefined, err);
          pending.onGestureError?.();
          pending.reject(err);
        }
        for (const { cb, shouldDeliver } of commandResultCallbacks) {
          try {
            if (shouldDeliver && !shouldDeliver(result)) continue;
            cb(result);
          } catch (err) {
            // One subscriber's failure must not starve the others or
            // propagate into the socket's event dispatch.
            console.error("onCommandResult subscriber threw", err);
          }
        }
      });
    }

    interface GestureTickOptions {
      suppressSpan: true;
      parentContext: Context;
      onError: () => void;
    }

    function sendCommand(
      kind: CommandKind | null,
      body: CameraCommandBody,
      cmdContext: CommandContext = {},
      gesture?: GestureTickOptions
    ): SentCommand {
      const payload = buildCameraCommand({
        station: id,
        activeCamera: cmdContext.activeCamera,
        body,
        uuid,
        now,
      });

      let span: Span | undefined;
      if (!gesture) {
        const val = body.action.value;
        const attributes: Record<string, string | number | boolean> = {
          ...getObservabilityAttributes(stationRole),
          "alvin.event_id": payload.eventId,
          "alvin.target.station": body.observerSideOverride ?? stationRole,
          "alvin.command.action": body.action.name,
          ...(payload.camera != null ? { "alvin.camera.id": payload.camera } : {}),
          ...(val != null
            ? {
                "alvin.command.value":
                  typeof val === "string" ||
                  typeof val === "number" ||
                  typeof val === "boolean"
                    ? val
                    : JSON.stringify(val),
              }
            : {}),
        };
        H.startManualSpan(
          `imaging.command.${kind ?? body.action.name}`,
          { attributes },
          (s) => {
            span = s;
            if (shouldPropagateWsTraceContext()) {
              injectTraceContext(context.active(), payload);
            }
          }
        );
      } else if (shouldPropagateWsTraceContext()) {
        injectTraceContext(gesture.parentContext, payload);
      }

      let resolve!: (result: CommandResult) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<CommandResult>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      // Commands are routinely fired and forgotten; pre-observe rejections
      // so an ERR receipt for an unawaited command never surfaces as an
      // unhandled rejection, while awaiting callers still get throws.
      promise.catch(() => {});

      if (pendingAcks.size >= MAX_PENDING_ACKS) {
        // Drop the oldest high-rate command first, falling back to the
        // oldest entry; the evicted promise simply never settles, which
        // callers are told to expect.
        let evicted: string | undefined;
        for (const [eventId, pending] of pendingAcks) {
          if (pending.kind !== null && EVICTABLE_COMMAND_KINDS.has(pending.kind)) {
            evicted = eventId;
            break;
          }
        }
        evicted ??= pendingAcks.keys().next().value;
        if (evicted !== undefined) {
          const old = pendingAcks.get(evicted);
          pendingAcks.delete(evicted);
          if (old) finishCommandSpan(old, "evicted");
        }
      }
      const entry: PendingCommand = {
        kind,
        payload,
        resolve,
        reject,
        span,
        onGestureError: gesture?.onError,
      };
      if (span) {
        entry.timeoutId = setTimeout(
          () => finishCommandSpan(entry, "timeout"),
          COMMAND_SPAN_TIMEOUT_MS
        );
      }
      pendingAcks.set(payload.eventId, entry);

      let socket = pool.peek(namespacePath, V1) ?? lastSendSocket;
      if (!socket) {
        // First send with no live connection: open one under a short-lived
        // reference of its own, so a connection nothing adopts is released
        // (good-bye + disconnect) instead of leaking for the page lifetime.
        const bootstrap = pool.acquire(namespacePath, V1);
        socket = bootstrap.socket;
        setTimeout(bootstrap.release, SEND_CONNECTION_LINGER_MS);
      }
      lastSendSocket = socket;
      ensureStationListeners(socket);
      socket.emit(EVENTS.newCameraCommand, payload);

      return Object.assign(promise, {
        payload,
        eventId: payload.eventId,
      }) as SentCommand;
    }

    // Station-scoped subscribe: same contract as subscribe(), plus it keeps
    // the station's internal telemetry listeners attached to the socket.
    function subscribeStation(
      event: string,
      handler: (...args: any[]) => void
    ): Unsubscribe {
      const { socket, release } = pool.acquire(namespacePath, V1);
      ensureStationListeners(socket);
      socket.on(event, handler);
      return () => {
        try {
          socket.off(event, handler);
        } catch (_) {
          /* socket may already be gone */
        }
        release();
      };
    }

    function onCommandMessage(
      match: (msg: object) => boolean,
      deliver: (msg: any) => void
    ): Unsubscribe {
      return subscribeStation(EVENTS.newCameraCommand, (msg: unknown) => {
        if (msg && typeof msg === "object" && match(msg)) deliver(msg);
      });
    }

    function startGesture(name: string, camId: string | null): ActiveGesture {
      let span!: Span;
      let ctx: Context = context.active();
      H.startManualSpan(
        name,
        {
          attributes: {
            ...getObservabilityAttributes(stationRole),
            "alvin.target.station": stationRole,
            ...(camId != null ? { "alvin.camera.id": camId } : {}),
          },
        },
        (s) => {
          span = s;
          ctx = context.active();
        }
      );
      return { span, ctx, ticks: 0, errors: 0 };
    }

    function camera(camId: string | null): CameraHandle {
      const cmdContext: CommandContext = { activeCamera: camId };
      const setting = (kind: CommandKind, name: string) => (value: string) =>
        sendCommand(kind, { action: { name, value } }, cmdContext);

      const focus = (
        control: FocusControl | string,
        gesture?: GestureTickOptions
      ) =>
        sendCommand(
          COMMAND_KINDS.FOCUS,
          { action: { name: ACTIONS.focusControl, value: control } },
          cmdContext,
          gesture
        );
      const zoom = (
        control: ZoomControl | string,
        speed?: number,
        gesture?: GestureTickOptions
      ) => {
        const isContinuous =
          control === ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS ||
          control === ZOOM_CONTROLS.WIDE_CONTINUOUS;
        return sendCommand(
          COMMAND_KINDS.ZOOM,
          {
            action: {
              name: ACTIONS.zoomControl,
              value:
                isContinuous && speed != null ? `${control}:${speed}` : control,
            },
          },
          cmdContext,
          gesture
        );
      };
      const panTilt = (value: unknown, gesture?: GestureTickOptions) =>
        sendCommand(
          COMMAND_KINDS.PAN_TILT,
          {
            action: {
              name: ACTIONS.panTilt,
              value,
              // Historical debugging aid: pan/tilt actions carry their own
              // wall-clock timestamp inside the action.
              timestamp: now().toISOString(),
            },
          },
          cmdContext,
          gesture
        );

      const tickOpts = (g: ActiveGesture): GestureTickOptions => ({
        suppressSpan: true,
        parentContext: g.ctx,
        onError: () => {
          g.errors += 1;
        },
      });

      return {
        id: camId,
        setIso: setting(COMMAND_KINDS.SET_ISO, ACTIONS.iso),
        setShutter: setting(COMMAND_KINDS.SET_SHUTTER, ACTIONS.shutter),
        setIris: setting(COMMAND_KINDS.SET_IRIS, ACTIONS.iris),
        setExposureMode: setting(
          COMMAND_KINDS.SET_EXPOSURE_MODE,
          ACTIONS.exposureMode
        ),
        setFocusMode: setting(COMMAND_KINDS.SET_FOCUS_MODE, ACTIONS.focusMode),
        setWhiteBalance: setting(
          COMMAND_KINDS.SET_WHITE_BALANCE,
          ACTIONS.whiteBalance
        ),
        triggerOnePushWhiteBalance: () =>
          sendCommand(
            COMMAND_KINDS.TRIGGER_ONE_PUSH_WHITE_BALANCE,
            {
              action: {
                name: ACTIONS.whiteBalance,
                value: WHITE_BALANCE_ONE_PUSH_TRIGGER,
              },
            },
            cmdContext
          ),
        focus: (control) => focus(control),
        zoom: (control, speed) => zoom(control, speed),
        drive: (kind) => ({
          move: (control, speed) => {
            let entry = activeDrives.get(kind);
            if (entry?.stopTimer !== undefined) {
              clearTimeout(entry.stopTimer);
              entry.stopTimer = undefined;
            }
            if (!entry) {
              entry = startGesture(`imaging.gesture.${kind}`, camId);
              activeDrives.set(kind, entry);
            }
            entry.ticks += 1;
            const opts = tickOpts(entry);
            return kind === "zoom"
              ? zoom(control, speed, opts)
              : focus(control, opts);
          },
          stop: () => {
            const entry = activeDrives.get(kind);
            if (entry?.stopTimer !== undefined) return;
            const timer = setTimeout(() => {
              const opts = entry ? tickOpts(entry) : undefined;
              if (kind === "zoom") {
                zoom(ZOOM_CONTROLS.STOP, undefined, opts);
              } else {
                focus(FOCUS_CONTROLS.STOP, opts);
              }
              if (entry && activeDrives.get(kind) === entry) {
                entry.stopTimer = undefined;
                entry.ticks += 1;
                activeDrives.delete(kind);
                finishGesture(entry);
              }
            }, DRIVE_STOP_DELAY_MS);
            if (entry) entry.stopTimer = timer;
          },
        }),
        panTilt: (value) => panTilt(value),
        startPanTilt: (move) => {
          // Pin the station connection for the life of the drive so a final
          // stop can still be sent before good-bye/disconnect even if the UI
          // provider unmounts first.
          const { socket, release } = pool.acquire(namespacePath, V1);
          ensureStationListeners(socket);
          const gesture = startGesture("imaging.gesture.panTilt", camId);
          activePanTilts.add(gesture);
          const sendTick = (m: PanTiltMove) => {
            gesture.ticks += 1;
            panTilt(m, tickOpts(gesture));
          };
          sendTick(move);
          let lastPosition = move.position;
          // Until the first update arrives, hold-still re-sends the start
          // position as a distance-0 move (angle/direction may be absent).
          let lastMove: PanTiltMove = {
            ...move,
            distance: 0,
            actionType: "move",
          };
          const interval = setInterval(
            () => sendTick(lastMove),
            PAN_TILT_RESEND_MS
          );
          let isDone = false;
          const stopInterval = () => {
            if (isDone) return false;
            isDone = true;
            clearInterval(interval);
            return true;
          };
          gesture.stopLoop = () => {
            stopInterval();
          };
          return {
            update(next) {
              if (!isDone) {
                lastMove = next;
                if (next.position !== undefined) {
                  lastPosition = next.position;
                }
              }
            },
            end(finalMove) {
              if (!stopInterval()) return;
              activePanTilts.delete(gesture);
              try {
                const stopMove: PanTiltMove =
                  finalMove ??
                  (lastPosition !== undefined
                    ? { actionType: "end", position: lastPosition }
                    : { actionType: "end" });
                sendTick(stopMove);
              } finally {
                finishGesture(gesture);
                release();
              }
            },
            cancel() {
              if (!stopInterval()) return;
              activePanTilts.delete(gesture);
              finishGesture(gesture);
              release();
            },
          };
        },
        captureStill: (options) =>
          sendCommand(
            COMMAND_KINDS.CAPTURE_STILL,
            {
              action: {
                name: ACTIONS.stillImageCapture,
                value: {
                  interval: 0,
                  imgTransferChecked: options?.transferImage ?? false,
                },
              },
            },
            cmdContext
          ),
        setCaptureInterval: (seconds) =>
          sendCommand(
            COMMAND_KINDS.SET_CAPTURE_INTERVAL,
            { action: { name: ACTIONS.stillImageCapture, value: seconds } },
            cmdContext
          ),
      };
    }

    return {
      id,

      acquire() {
        const { socket, release } = pool.acquire(namespacePath, V1);
        ensureStationListeners(socket);
        return release;
      },

      camera,

      send(body, context) {
        return sendCommand(null, body, {
          activeCamera:
            context?.activeCamera !== undefined
              ? context.activeCamera
              : latestActiveCamera,
        });
      },

      selectCamera(cameraId) {
        return sendCommand(
          COMMAND_KINDS.SELECT_CAMERA,
          { action: { name: ACTIONS.videoSource, value: cameraId } },
          { activeCamera: latestActiveCamera }
        );
      },

      requestCameraSettings(cameraId) {
        if (latestActiveCamera === null) {
          latestActiveCamera = cameraId;
        }
        return sendCommand(
          COMMAND_KINDS.SELECT_CAMERA,
          { action: { name: ACTIONS.videoSource, value: cameraId } },
          { activeCamera: cameraId }
        );
      },

      record(cameraId, options = {}) {
        bumpRecordGeneration(options.as ?? id);
        const body: CameraCommandBody = {
          action: { name: ACTIONS.recordSource, value: cameraId },
        };
        if (options.previousCamera !== undefined) {
          body.oldCamera = options.previousCamera;
        } else if (options.as === undefined) {
          // The legacy protocol validates that a non-delegated record names
          // the previously recorded camera (the server never uses the
          // value). The recorder heartbeat reports it by display name;
          // resolve it against the camera list, falling back to the camera
          // being recorded when the name is unknown (e.g. before the list
          // arrives after a reconnect).
          //
          // Deviation from ICS: suboptica reports the recorder source by
          // camera ID rather than display name, so against suboptica this
          // lookup misses and falls back to the camera being recorded. That
          // is harmless, since suboptica only checks that oldCamera is set.
          const previous = latestCameraList.find(
            (entry) => entry.cam_name === latestRecorderSource
          );
          body.oldCamera = previous?.camera ?? cameraId;
        }
        if (options.as !== undefined) {
          body.observerSideOverride = delegationTarget(options.as);
        }
        return sendCommand(COMMAND_KINDS.RECORD, body, {
          activeCamera: options.as === undefined ? latestActiveCamera : null,
        });
      },

      stopRecording(options = {}) {
        const body: CameraCommandBody = {
          action: { name: ACTIONS.recordSource, value: RECORD_STOP },
        };
        if (options.as !== undefined) {
          body.observerSideOverride = delegationTarget(options.as);
        }
        return sendCommand(COMMAND_KINDS.STOP_RECORDING, body, {
          activeCamera: options.as === undefined ? latestActiveCamera : null,
        });
      },

      takeRoute(input, output) {
        return sendCommand(
          COMMAND_KINDS.TAKE_ROUTE,
          { action: { name: ACTIONS.router, value: { input, output } } },
          { activeCamera: latestActiveCamera }
        );
      },

      onCamHeartbeat(cb) {
        return subscribeStation(EVENTS.camHeartbeat, (msg) =>
          cb(normalizeCamHeartbeat(msg))
        );
      },

      onRecorderHeartbeat(cb) {
        return subscribeStation(EVENTS.recorderHeartbeat, (msg) =>
          cb(normalizeRecorderHeartbeat(msg))
        );
      },

      onRecordingStarted(cb) {
        // Track the last active `(camera, filename)` state rather than raw
        // `lastFilename`, resetting when idle so two-tick transitions (e.g.
        // filename updating a beat before `isRecording` flips true or before
        // `camera` updates) never swallow the new-clip edge.
        let lastActive:
          | { camera: string; filename: string }
          | null
          | undefined = latestActiveRecording;
        const subscribedRecordGen = getRecordGeneration(id);

        return subscribeStation(EVENTS.recorderHeartbeat, (msg) => {
          const heartbeat = normalizeRecorderHeartbeat(msg);
          // The pilot-shaped heartbeat carries no per-clip filename.
          if (!("isRecording" in heartbeat)) return;

          if (!heartbeat.isRecording || !heartbeat.filename) {
            lastActive = null;
            return;
          }

          const current = {
            camera: heartbeat.camera,
            filename: heartbeat.filename,
          };
          const previous = lastActive;
          lastActive = current;

          // First heartbeat on a freshly opened connection with no pending
          // record() request since subscribing: baseline an already-running
          // recording instead of treating it as newly started.
          if (
            previous === undefined &&
            getRecordGeneration(id) === subscribedRecordGen
          ) {
            return;
          }
          if (
            previous != null &&
            previous.camera === current.camera &&
            previous.filename === current.filename
          ) {
            return;
          }
          cb(current.camera);
        });
      },

      onConnectionStatus(cb) {
        const { socket, release } = pool.acquire(namespacePath, V1);
        ensureStationListeners(socket);
        const onConnect = () => {
          everActiveSockets.add(socket);
          cb({ status: "connected" });
        };
        const onDisconnect = () => {
          everActiveSockets.add(socket);
          cb({ status: "disconnected" });
        };
        const onError = () => {
          everActiveSockets.add(socket);
          cb({ status: "error" });
        };
        socket.on("connect", onConnect);
        socket.on("disconnect", onDisconnect);
        socket.on("connect_error", onError);

        // The pooled socket may predate this subscriber (another consumer
        // established it first); replay the current state so subscribers
        // don't have to poll. A socket with a lifecycle history that isn't
        // connected now is mid-outage — replay that too, so a subscriber
        // attaching during the outage doesn't wait for the next retry.
        if (socket.connected) {
          cb({ status: "connected" });
        } else if (everActiveSockets.has(socket)) {
          cb({ status: "disconnected" });
        }

        return () => {
          try {
            socket.off("connect", onConnect);
            socket.off("disconnect", onDisconnect);
            socket.off("connect_error", onError);
          } catch (_) {
            /* socket may already be gone */
          }
          release();
        };
      },

      onCameraList(cb) {
        return onCommandMessage(
          (msg) => "camera_array" in msg,
          (msg) => cb(normalizeCameraList(msg.camera_array))
        );
      },

      onRouterInputs(cb) {
        return onCommandMessage(
          (msg) => "router_input_array" in msg,
          (msg) => cb(msg.router_input_array)
        );
      },

      onRouterOutputs(cb) {
        return onCommandMessage(
          (msg) => "router_output_array" in msg,
          (msg) => cb(msg.router_output_array)
        );
      },

      onCameraSettings(cb) {
        return onCommandMessage(
          (msg) => "current_settings" in msg,
          (msg) => cb(normalizeCameraSettings(msg))
        );
      },

      onCommandResult(cb, shouldDeliver) {
        const subscriber = { cb, shouldDeliver };
        commandResultCallbacks.add(subscriber);
        return () => {
          commandResultCallbacks.delete(subscriber);
        };
      },
    };
  }

  const stations = new Map<StationId, Station>();
  const stationResets = new Map<StationId, () => void>();
  const recordGenerations = new Map<StationId, number>();

  function getRecordGeneration(stationId: StationId): number {
    return recordGenerations.get(stationId) ?? 0;
  }

  function bumpRecordGeneration(stationId: StationId): void {
    recordGenerations.set(stationId, getRecordGeneration(stationId) + 1);
  }

  async function encoderAction(name: string, action: string): Promise<void> {
    return H.startSpan(
      `imaging.encoder.${action}`,
      {
        attributes: {
          ...getObservabilityAttributes(),
          "alvin.encoder.name": name,
          "alvin.encoder.action": action,
        },
      },
      async (span) => {
        try {
          const endpoint = getEndpoints()?.[V1_5];
          if (!endpoint) {
            throw new Error(`No WS_ENDPOINTS entry for API version ${V1_5}`);
          }
          const base = `${endpoint.server}${endpoint.path}`.replace(/\/+$/, "");
          const response = await fetch(
            `${base}/encoder/${encodeURIComponent(name)}/${action}`,
            { method: "POST" }
          );
          if (!response.ok) {
            throw new Error(
              `Encoder ${action} failed for ${name}: HTTP ${response.status}`
            );
          }
        } catch (err) {
          if ((err as { name?: string })?.name === "AbortError") {
            span?.setAttribute("http.aborted", true);
            throw err;
          }
          const error = err instanceof Error ? err : new Error(String(err));
          span?.recordException(error);
          span?.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
          H.consumeError(error, `Encoder ${action} failed`, {
            ...getObservabilityAttributes(),
            encoder: name,
            action,
          });
          throw error;
        }
      }
    );
  }

  const client: ImagingClient = {
    station(stationId) {
      const { stationId: id } = getStationInfo(stationId);
      let station = stations.get(id);
      if (!station) {
        station = createStation(id);
        stations.set(id, station);
      }
      return station;
    },

    onNavHeartbeat(cb) {
      return subscribe(NAMESPACE_ROOT, V1, EVENTS.navHeartbeat, cb);
    },

    onSensorHeartbeat(cb) {
      return subscribe(NAMESPACE_ROOT, V1, EVENTS.sensorHeartbeat, cb);
    },

    onSystemMessage(cb) {
      return subscribe(NAMESPACE_SYSTEM, V1_5, EVENTS.systemMessage, cb);
    },

    restartEncoder(name) {
      return encoderAction(name, "restart_encoder");
    },

    rebootEncoder(name) {
      return encoderAction(name, "reboot");
    },

    close() {
      recordGenerations.clear();
      for (const reset of stationResets.values()) {
        reset();
      }
      pool.closeAll();
    },
  };

  return client;
}

let sharedClient: ImagingClient | null = null;

/**
 * The application-wide client instance. Reads window.WS_ENDPOINTS lazily on
 * first use, so it is safe to import at module scope.
 */
export function getSharedImagingClient(): ImagingClient {
  if (!sharedClient) {
    sharedClient = createImagingClient();
  }
  return sharedClient;
}

