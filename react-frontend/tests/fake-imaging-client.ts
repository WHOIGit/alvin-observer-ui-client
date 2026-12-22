/**
 * Contract-enforcing in-memory fake for ImagingClient.
 *
 * Imports exclusively from the public entry point (`../src/lib/imaging-client`)
 * so component and listener tests program against the exact public contract
 * without touching Socket.IO or `fetch`, while catching real lifecycle bugs
 * such as unpinned commands, `startPanTilt` unmount ordering, and `SentCommand`
 * settlement / `onCommandResult` delivery.
 */

import { vi } from "vitest";
import type { MockedFunction } from "vitest";
import {
  ACTIONS,
  COMMAND_KINDS,
  CommandFailedError,
  FOCUS_CONTROLS,
  STATIONS,
  WHITE_BALANCE_ONE_PUSH_TRIGGER,
  ZOOM_CONTROLS,
  getStationInfo,
} from "../src/lib/imaging-client";
import type {
  CamHeartbeat,
  CameraDrive,
  CameraHandle,
  CameraSettings,
  CommandContext,
  CommandKind,
  CommandResult,
  ConnectionStatus,
  ConnectionStatusEvent,
  DriveKind,
  FocusControl,
  ImagingClient,
  PanTiltDrive,
  PanTiltMove,
  RecordOptions,
  RecorderHeartbeat,
  RecorderHeartbeatObserver,
  RecorderHeartbeatPilot,
  SentCommand,
  Station,
  StationId,
  StationIdInput,
  Unsubscribe,
  ZoomControl,
} from "../src/lib/imaging-client";

export const STATION_SCENARIOS = [
  { name: "port observer", stationId: STATIONS.PORT, owner: "port" },
  { name: "starboard observer", stationId: STATIONS.STARBOARD, owner: "stbd" },
  { name: "pilot", stationId: STATIONS.PILOT, owner: "pilot" },
] as const;

export type StationScenario = (typeof STATION_SCENARIOS)[number];

export type FakeSendBody = Parameters<Station["send"]>[0];
export type FakeCameraListEntry = Parameters<
  Parameters<Station["onCameraList"]>[0]
>[0][number];
export type FakeRouterPortEntry = Parameters<
  Parameters<Station["onRouterInputs"]>[0]
>[0][number];
export type FakeNavHeartbeat = Parameters<
  Parameters<ImagingClient["onNavHeartbeat"]>[0]
>[0];
export type FakeSensorHeartbeat = Parameters<
  Parameters<ImagingClient["onSensorHeartbeat"]>[0]
>[0];
export type FakeSystemMessage = Parameters<
  Parameters<ImagingClient["onSystemMessage"]>[0]
>[0];
export type FakeCommandPayload = SentCommand["payload"];
export type FakeCommandReceipt = CommandResult["receipt"];

export type FakeCamHeartbeatInput = Omit<Partial<CamHeartbeat>, "faults"> & {
  faults?: Partial<CamHeartbeat["faults"]>;
};

export type FakeCameraSettingsInput = Omit<
  Partial<CameraSettings>,
  "current_settings"
> & {
  current_settings?: Partial<NonNullable<CameraSettings["current_settings"]>>;
};

export type FakeRecorderHeartbeatInput =
  | Partial<RecorderHeartbeatObserver>
  | Partial<RecorderHeartbeatPilot>;

export interface FakeReceiptOverrides {
  eventId?: string;
  receipt?: Partial<FakeCommandReceipt["receipt"]>;
  [key: string]: unknown;
}

export interface FakeSentCommand extends SentCommand {
  /**
   * Settle this command with an OK receipt, resolving its promise and
   * delivering the CommandResult to `station.onCommandResult` subscribers.
   */
  resolve(receiptOverrides?: FakeReceiptOverrides): CommandResult;
  /**
   * Settle this command with a non-OK receipt (default status `"ERR"`),
   * rejecting its promise with `CommandFailedError` and delivering the
   * CommandResult to `station.onCommandResult` subscribers.
   */
  reject(statusOrMessage?: string | FakeReceiptOverrides): CommandResult;
}

export type FakeCommandMethod =
  | "selectCamera"
  | "requestCameraSettings"
  | "record"
  | "stopRecording"
  | "takeRoute"
  | "send"
  | "setIso"
  | "setShutter"
  | "setIris"
  | "setExposureMode"
  | "setFocusMode"
  | "setWhiteBalance"
  | "triggerOnePushWhiteBalance"
  | "focus"
  | "zoom"
  | "drive.move"
  | "drive.stop"
  | "panTilt"
  | "captureStill"
  | "setCaptureInterval";

export interface FakeCommandRecord {
  stationId: StationId;
  cameraId: string | null;
  method: FakeCommandMethod;
  kind: CommandKind | null;
  driveKind?: DriveKind;
  value: unknown;
  options: unknown;
  context: CommandContext | undefined;
  command: FakeSentCommand;
}

export interface FakeDriveMove {
  control: string;
  speed?: number;
}

export interface FakeDriveRecord {
  kind: DriveKind;
  cameraId: string | null;
  moves: FakeDriveMove[];
  stops: number;
}

export interface FakePanTiltDriveRecord {
  cameraId: string | null;
  startMove: PanTiltMove;
  updates: PanTiltMove[];
  endMove: PanTiltMove | null;
  ended: boolean;
  canceled: boolean;
}

export interface FakeRestCall {
  method: "restartEncoder" | "rebootEncoder" | "restartServer";
  name?: string;
}

export interface FakeCameraDrive extends CameraDrive {
  move(control: FocusControl | ZoomControl | string, speed?: number): FakeSentCommand;
  stop(): void;
}

export interface FakeCameraHandle extends CameraHandle {
  setIso(value: string): FakeSentCommand;
  setShutter(value: string): FakeSentCommand;
  setIris(value: string): FakeSentCommand;
  setExposureMode(value: string): FakeSentCommand;
  setFocusMode(value: string): FakeSentCommand;
  setWhiteBalance(value: string): FakeSentCommand;
  triggerOnePushWhiteBalance(): FakeSentCommand;
  focus(control: FocusControl | string): FakeSentCommand;
  zoom(control: ZoomControl | string, speed?: number): FakeSentCommand;
  drive(kind: DriveKind): FakeCameraDrive;
  panTilt(value: unknown): FakeSentCommand;
  startPanTilt(move: PanTiltMove): PanTiltDrive;
  captureStill(options?: { transferImage?: boolean }): FakeSentCommand;
  setCaptureInterval(seconds: string): FakeSentCommand;
}

export interface FakeStation extends Station {
  readonly pinCount: number;
  readonly commands: FakeCommandRecord[];
  readonly drives: FakeDriveRecord[];
  readonly panTiltDrives: FakePanTiltDriveRecord[];

  camera(id: string | null): FakeCameraHandle;

  selectCamera(cameraId: string, context?: CommandContext): FakeSentCommand;
  requestCameraSettings(cameraId: string): FakeSentCommand;
  record(cameraId: string, options?: RecordOptions): FakeSentCommand;
  stopRecording(options?: Omit<RecordOptions, "previousCamera">): FakeSentCommand;
  takeRoute(input: string, output: string, context?: CommandContext): FakeSentCommand;
  send(body: FakeSendBody, context?: CommandContext): FakeSentCommand;

  emitCamHeartbeat(msg?: FakeCamHeartbeatInput): CamHeartbeat;
  emitRecorderHeartbeat(msg?: FakeRecorderHeartbeatInput): RecorderHeartbeat;
  emitRecordingStarted(cameraName: string): void;
  emitConnectionStatus(event: ConnectionStatusEvent | ConnectionStatus): void;
  emitCameraList(cameras: FakeCameraListEntry[]): void;
  emitRouterInputs(inputs: FakeRouterPortEntry[]): void;
  emitRouterOutputs(outputs: FakeRouterPortEntry[]): void;
  emitCameraSettings(settings?: FakeCameraSettingsInput): CameraSettings;
  emitCommandResult(result: CommandResult): void;
}

export interface FakeImagingClientOptions {
  /**
   * When true (default), issuing any station or camera command while the
   * target station's `pinCount` is 0 throws an Error.
   */
  enforcePinning?: boolean;
  /** Optional behavior / failure hook run when `restartEncoder(name)` is called. */
  restartEncoder?: (name: string) => void | Promise<void>;
  /** Optional behavior / failure hook run when `rebootEncoder(name)` is called. */
  rebootEncoder?: (name: string) => void | Promise<void>;
  /** Optional behavior / failure hook run when `restartServer()` is called. */
  restartServer?: () => void | Promise<void>;
}

export interface FakeImagingClient extends ImagingClient {
  station(stationId: StationIdInput): FakeStation;

  readonly commands: FakeCommandRecord[];
  readonly restCalls: FakeRestCall[];
  readonly navPinCount: number;
  readonly sensorPinCount: number;
  readonly systemPinCount: number;

  restartEncoder: MockedFunction<ImagingClient["restartEncoder"]>;
  rebootEncoder: MockedFunction<ImagingClient["rebootEncoder"]>;
  restartServer: MockedFunction<ImagingClient["restartServer"]>;
  close: MockedFunction<ImagingClient["close"]>;

  emitNavHeartbeat(msg?: Partial<FakeNavHeartbeat>): FakeNavHeartbeat;
  emitSensorHeartbeat(msg?: Partial<FakeSensorHeartbeat>): FakeSensorHeartbeat;
  emitSystemMessage(msg: FakeSystemMessage): FakeSystemMessage;
}

const RECORD_STOP_VALUE = "ST";

const HEARTBEAT_COMMAND_BY_STATION: Record<StationId, string> = {
  [STATIONS.PORT]: "SOVP",
  [STATIONS.STARBOARD]: "SOVS",
  [STATIONS.PILOT]: "SOPL",
};

function acquireToken(pins: Set<symbol>): Unsubscribe {
  const token = Symbol("pin");
  pins.add(token);
  return () => {
    pins.delete(token);
  };
}

function subscribeWithPin<T>(
  subscribers: Set<(msg: T) => void>,
  pins: Set<symbol>,
  cb: (msg: T) => void,
): Unsubscribe {
  const releasePin = acquireToken(pins);
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
    releasePin();
  };
}

function emitToSubscribers<T>(subscribers: Set<(msg: T) => void>, payload: T): void {
  for (const cb of [...subscribers]) {
    if (!subscribers.has(cb)) continue;
    cb(payload);
  }
}

export function createFakeImagingClient(
  options: FakeImagingClientOptions = {},
): FakeImagingClient {
  const enforcePinning = options.enforcePinning ?? true;
  let nextSeq = 1;
  const nextEventId = () => `fake-event-${nextSeq++}`;
  const fixedTimestamp = () => "2026-01-01T00:00:00.000Z";

  const allCommands: FakeCommandRecord[] = [];
  const restCalls: FakeRestCall[] = [];

  const navPins = new Set<symbol>();
  const sensorPins = new Set<symbol>();
  const systemPins = new Set<symbol>();

  const navSubscribers = new Set<(msg: FakeNavHeartbeat) => void>();
  const sensorSubscribers = new Set<(msg: FakeSensorHeartbeat) => void>();
  const systemSubscribers = new Set<(msg: FakeSystemMessage) => void>();

  interface StationInternal {
    station: FakeStation;
    resetConnections(): void;
  }

  const stations = new Map<StationId, StationInternal>();
  const recordGenerations = new Map<StationId, number>();

  function getRecordGeneration(stationId: StationId): number {
    return recordGenerations.get(stationId) ?? 0;
  }

  function bumpRecordGeneration(stationId: StationId): void {
    recordGenerations.set(stationId, getRecordGeneration(stationId) + 1);
  }

  function createStation(id: StationId): StationInternal {
    const stationInfo = getStationInfo(id);
    const activePins = new Set<symbol>();
    const stationCommands: FakeCommandRecord[] = [];
    const drives: FakeDriveRecord[] = [];
    const panTiltDrives: FakePanTiltDriveRecord[] = [];

    let latestCameraList: FakeCameraListEntry[] = [];
    let latestRecorderSource: string | null = null;
    let latestActiveRecording:
      | { camera: string; filename: string }
      | null
      | undefined;
    let lastConnectionStatus: ConnectionStatus | undefined;

    interface RecordingStartedSubscriber {
      cb: (camera: string) => void;
      lastActive: { camera: string; filename: string } | null | undefined;
      subscribedRecordGen: number;
    }

    const camHeartbeatSubscribers = new Set<(msg: CamHeartbeat) => void>();
    const recorderHeartbeatSubscribers = new Set<(msg: RecorderHeartbeat) => void>();
    const recordingStartedSubscribers = new Set<RecordingStartedSubscriber>();
    const connectionStatusSubscribers = new Set<
      (event: ConnectionStatusEvent) => void
    >();
    const cameraListSubscribers = new Set<(cameras: FakeCameraListEntry[]) => void>();
    const routerInputsSubscribers = new Set<(inputs: FakeRouterPortEntry[]) => void>();
    const routerOutputsSubscribers = new Set<
      (outputs: FakeRouterPortEntry[]) => void
    >();
    const cameraSettingsSubscribers = new Set<(msg: CameraSettings) => void>();

    interface CommandResultSubscriber {
      cb: (result: CommandResult) => void;
      shouldDeliver?: (result: CommandResult) => boolean;
    }
    const commandResultSubscribers = new Set<CommandResultSubscriber>();

    function assertPinned(): void {
      if (enforcePinning && activePins.size === 0) {
        throw new Error(`Station ${id} has no active pin (acquire() not held)`);
      }
    }

    function deliverCommandResult(result: CommandResult): void {
      for (const subscriber of [...commandResultSubscribers]) {
        if (!commandResultSubscribers.has(subscriber)) continue;
        try {
          if (subscriber.shouldDeliver && !subscriber.shouldDeliver(result)) {
            continue;
          }
          subscriber.cb(result);
        } catch (err) {
          console.error("onCommandResult subscriber threw", err);
        }
      }
    }

    function buildSentCommand(
      kind: CommandKind | null,
      body: FakeSendBody,
      activeCamera: string | null | undefined,
    ): FakeSentCommand {
      const eventId = nextEventId();
      const camera =
        "oldCamera" in body ? (body.oldCamera ?? null) : (activeCamera ?? null);
      const commandPrefix = body.observerSideOverride
        ? getStationInfo(body.observerSideOverride).command
        : stationInfo.command;

      const payload: FakeCommandPayload = {
        eventId,
        timestamp: fixedTimestamp(),
        camera,
        command: commandPrefix,
        ...body,
      };

      let resolvePromise!: (result: CommandResult) => void;
      let rejectPromise!: (error: Error) => void;
      const promise = new Promise<CommandResult>((res, rej) => {
        resolvePromise = res;
        rejectPromise = rej;
      });
      // Pre-observe rejections so fire-and-forget commands never trigger an
      // unhandled promise rejection, while awaiting callers still receive the
      // CommandFailedError.
      promise.catch(() => {});

      let settledResult: CommandResult | null = null;

      const resolve = (receiptOverrides?: FakeReceiptOverrides): CommandResult => {
        if (settledResult) return settledResult;
        const receipt: FakeCommandReceipt = {
          eventId,
          ...receiptOverrides,
          receipt: {
            command: commandPrefix,
            status: "OK",
            ...(receiptOverrides?.receipt ?? {}),
          },
        };
        const result: CommandResult = {
          kind,
          value: payload.action?.value,
          isOk: true,
          eventId,
          payload,
          receipt,
        };
        settledResult = result;
        resolvePromise(result);
        deliverCommandResult(result);
        return result;
      };

      const reject = (
        statusOrMessage?: string | FakeReceiptOverrides,
      ): CommandResult => {
        if (settledResult) return settledResult;
        const overrides: FakeReceiptOverrides =
          typeof statusOrMessage === "string" || statusOrMessage === undefined
            ? { receipt: { status: statusOrMessage ?? "ERR" } }
            : statusOrMessage;
        const receipt: FakeCommandReceipt = {
          eventId,
          ...overrides,
          receipt: {
            command: commandPrefix,
            status: "ERR",
            ...(overrides.receipt ?? {}),
          },
        };
        const result: CommandResult = {
          kind,
          value: payload.action?.value,
          isOk: false,
          eventId,
          payload,
          receipt,
        };
        settledResult = result;
        rejectPromise(new CommandFailedError(result));
        deliverCommandResult(result);
        return result;
      };

      return Object.assign(promise, {
        payload,
        eventId,
        resolve,
        reject,
      }) as FakeSentCommand;
    }

    function recordCommand(params: {
      cameraId: string | null;
      method: FakeCommandMethod;
      kind: CommandKind | null;
      driveKind?: DriveKind;
      value: unknown;
      options?: unknown;
      context?: CommandContext;
      body: FakeSendBody;
      payloadCamera: string | null | undefined;
    }): FakeSentCommand {
      assertPinned();
      const command = buildSentCommand(
        params.kind,
        params.body,
        params.payloadCamera,
      );
      const entry: FakeCommandRecord = {
        stationId: id,
        cameraId: params.cameraId,
        method: params.method,
        kind: params.kind,
        ...(params.driveKind !== undefined ? { driveKind: params.driveKind } : {}),
        value: params.value,
        options: params.options,
        context: params.context,
        command,
      };
      stationCommands.push(entry);
      allCommands.push(entry);
      return command;
    }

    function camera(cameraId: string | null): FakeCameraHandle {
      const setting =
        (method: FakeCommandMethod, kind: CommandKind, actionName: string) =>
        (value: string): FakeSentCommand =>
          recordCommand({
            cameraId,
            method,
            kind,
            value,
            body: { action: { name: actionName, value } },
            payloadCamera: cameraId,
          });

      return {
        id: cameraId,
        setIso: setting("setIso", COMMAND_KINDS.SET_ISO, ACTIONS.iso),
        setShutter: setting("setShutter", COMMAND_KINDS.SET_SHUTTER, ACTIONS.shutter),
        setIris: setting("setIris", COMMAND_KINDS.SET_IRIS, ACTIONS.iris),
        setExposureMode: setting(
          "setExposureMode",
          COMMAND_KINDS.SET_EXPOSURE_MODE,
          ACTIONS.exposureMode,
        ),
        setFocusMode: setting(
          "setFocusMode",
          COMMAND_KINDS.SET_FOCUS_MODE,
          ACTIONS.focusMode,
        ),
        setWhiteBalance: setting(
          "setWhiteBalance",
          COMMAND_KINDS.SET_WHITE_BALANCE,
          ACTIONS.whiteBalance,
        ),
        triggerOnePushWhiteBalance: () =>
          recordCommand({
            cameraId,
            method: "triggerOnePushWhiteBalance",
            kind: COMMAND_KINDS.TRIGGER_ONE_PUSH_WHITE_BALANCE,
            value: undefined,
            body: {
              action: {
                name: ACTIONS.whiteBalance,
                value: WHITE_BALANCE_ONE_PUSH_TRIGGER,
              },
            },
            payloadCamera: cameraId,
          }),
        focus: (control) =>
          recordCommand({
            cameraId,
            method: "focus",
            kind: COMMAND_KINDS.FOCUS,
            value: control,
            body: { action: { name: ACTIONS.focusControl, value: control } },
            payloadCamera: cameraId,
          }),
        zoom: (control, speed) =>
          recordCommand({
            cameraId,
            method: "zoom",
            kind: COMMAND_KINDS.ZOOM,
            value: control,
            options: speed !== undefined ? { speed } : undefined,
            body: {
              action: {
                name: ACTIONS.zoomControl,
                value: speed != null ? `${control}:${speed}` : control,
              },
            },
            payloadCamera: cameraId,
          }),
        drive: (kind) => {
          let driveRecord: FakeDriveRecord | null = null;
          const ensureDriveRecord = (): FakeDriveRecord => {
            if (!driveRecord) {
              driveRecord = {
                kind,
                cameraId,
                moves: [],
                stops: 0,
              };
              drives.push(driveRecord);
            }
            return driveRecord;
          };
          const commandKind =
            kind === "zoom" ? COMMAND_KINDS.ZOOM : COMMAND_KINDS.FOCUS;

          return {
            move(control, speed) {
              const body: FakeSendBody =
                kind === "zoom"
                  ? {
                      action: {
                        name: ACTIONS.zoomControl,
                        value: speed != null ? `${control}:${speed}` : control,
                      },
                    }
                  : {
                      action: {
                        name: ACTIONS.focusControl,
                        value: control,
                      },
                    };
              const cmd = recordCommand({
                cameraId,
                method: "drive.move",
                kind: commandKind,
                driveKind: kind,
                value: control,
                options: speed !== undefined ? { speed } : undefined,
                body,
                payloadCamera: cameraId,
              });
              const rec = ensureDriveRecord();
              rec.moves.push(
                speed !== undefined
                  ? { control: String(control), speed }
                  : { control: String(control) },
              );
              return cmd;
            },
            stop() {
              const stopValue =
                kind === "zoom" ? ZOOM_CONTROLS.STOP : FOCUS_CONTROLS.STOP;
              const body: FakeSendBody =
                kind === "zoom"
                  ? { action: { name: ACTIONS.zoomControl, value: stopValue } }
                  : { action: { name: ACTIONS.focusControl, value: stopValue } };
              recordCommand({
                cameraId,
                method: "drive.stop",
                kind: commandKind,
                driveKind: kind,
                value: stopValue,
                body,
                payloadCamera: cameraId,
              });
              const rec = ensureDriveRecord();
              rec.stops += 1;
            },
          };
        },
        panTilt: (value) =>
          recordCommand({
            cameraId,
            method: "panTilt",
            kind: COMMAND_KINDS.PAN_TILT,
            value,
            body: {
              action: {
                name: ACTIONS.panTilt,
                value,
                timestamp: fixedTimestamp(),
              },
            },
            payloadCamera: cameraId,
          }),
        startPanTilt: (move) => {
          // Enforce that the station UI holds an active pin when the gesture
          // begins, then acquire an internal drive pin held until end()/cancel()
          // so UI teardown mid-gesture leaves the station pinned for the final
          // stop move.
          assertPinned();
          const releaseDrivePin = acquireToken(activePins);
          recordCommand({
            cameraId,
            method: "panTilt",
            kind: COMMAND_KINDS.PAN_TILT,
            value: move,
            body: {
              action: {
                name: ACTIONS.panTilt,
                value: move,
                timestamp: fixedTimestamp(),
              },
            },
            payloadCamera: cameraId,
          });
          let lastPosition = move.position;
          const record: FakePanTiltDriveRecord = {
            cameraId,
            startMove: move,
            updates: [],
            endMove: null,
            ended: false,
            canceled: false,
          };
          panTiltDrives.push(record);

          return {
            update(next) {
              if (record.ended || record.canceled) return;
              record.updates.push(next);
              if (next.position !== undefined) {
                lastPosition = next.position;
              }
            },
            end(finalMove) {
              if (record.ended || record.canceled) return;
              try {
                assertPinned();
                const stopMove: PanTiltMove =
                  finalMove ??
                  (lastPosition !== undefined
                    ? { actionType: "end", position: lastPosition }
                    : { actionType: "end" });
                recordCommand({
                  cameraId,
                  method: "panTilt",
                  kind: COMMAND_KINDS.PAN_TILT,
                  value: stopMove,
                  body: {
                    action: {
                      name: ACTIONS.panTilt,
                      value: stopMove,
                      timestamp: fixedTimestamp(),
                    },
                  },
                  payloadCamera: cameraId,
                });
                record.endMove = stopMove;
                record.ended = true;
              } finally {
                releaseDrivePin();
              }
            },
            cancel() {
              if (record.ended || record.canceled) return;
              record.canceled = true;
              releaseDrivePin();
            },
          };
        },
        captureStill: (captureOptions) =>
          recordCommand({
            cameraId,
            method: "captureStill",
            kind: COMMAND_KINDS.CAPTURE_STILL,
            value: undefined,
            options: captureOptions,
            body: {
              action: {
                name: ACTIONS.stillImageCapture,
                value: {
                  interval: 0,
                  imgTransferChecked: captureOptions?.transferImage ?? false,
                },
              },
            },
            payloadCamera: cameraId,
          }),
        setCaptureInterval: (seconds) =>
          recordCommand({
            cameraId,
            method: "setCaptureInterval",
            kind: COMMAND_KINDS.SET_CAPTURE_INTERVAL,
            value: seconds,
            body: {
              action: {
                name: ACTIONS.stillImageCapture,
                value: seconds,
              },
            },
            payloadCamera: cameraId,
          }),
      };
    }

    const station: FakeStation = {
      id,

      get pinCount() {
        return activePins.size;
      },

      commands: stationCommands,
      drives,
      panTiltDrives,

      acquire() {
        return acquireToken(activePins);
      },

      camera,

      selectCamera(targetCameraId, context) {
        return recordCommand({
          cameraId: null,
          method: "selectCamera",
          kind: COMMAND_KINDS.SELECT_CAMERA,
          value: targetCameraId,
          context,
          body: {
            action: { name: ACTIONS.videoSource, value: targetCameraId },
          },
          payloadCamera: context?.activeCamera,
        });
      },

      requestCameraSettings(targetCameraId) {
        return recordCommand({
          cameraId: null,
          method: "requestCameraSettings",
          kind: COMMAND_KINDS.SELECT_CAMERA,
          value: targetCameraId,
          body: {
            action: { name: ACTIONS.videoSource, value: targetCameraId },
          },
          payloadCamera: targetCameraId,
        });
      },

      record(targetCameraId, recordOptions) {
        const body: FakeSendBody = {
          action: { name: ACTIONS.recordSource, value: targetCameraId },
        };
        if (recordOptions?.previousCamera !== undefined) {
          body.oldCamera = recordOptions.previousCamera;
        } else if (recordOptions?.as === undefined) {
          const matched = latestCameraList.find(
            (entry) => entry.cam_name === latestRecorderSource,
          );
          body.oldCamera = matched?.camera ?? targetCameraId;
        }
        if (recordOptions?.as !== undefined) {
          body.observerSideOverride = getStationInfo(recordOptions.as)
            .namespace as "port" | "stbd";
        }
        const sent = recordCommand({
          cameraId: null,
          method: "record",
          kind: COMMAND_KINDS.RECORD,
          value: targetCameraId,
          options: recordOptions,
          body,
          payloadCamera: recordOptions?.activeCamera,
        });
        const targetStation =
          recordOptions?.as !== undefined
            ? getStationInfo(recordOptions.as).stationId
            : id;
        bumpRecordGeneration(targetStation);
        return sent;
      },

      stopRecording(stopOptions) {
        const body: FakeSendBody = {
          action: { name: ACTIONS.recordSource, value: RECORD_STOP_VALUE },
        };
        if (stopOptions?.as !== undefined) {
          body.observerSideOverride = getStationInfo(stopOptions.as)
            .namespace as "port" | "stbd";
        }
        return recordCommand({
          cameraId: null,
          method: "stopRecording",
          kind: COMMAND_KINDS.STOP_RECORDING,
          value: undefined,
          options: stopOptions,
          body,
          payloadCamera: stopOptions?.activeCamera,
        });
      },

      takeRoute(input, output, context) {
        return recordCommand({
          cameraId: null,
          method: "takeRoute",
          kind: COMMAND_KINDS.TAKE_ROUTE,
          value: { input, output },
          context,
          body: {
            action: { name: ACTIONS.router, value: { input, output } },
          },
          payloadCamera: context?.activeCamera,
        });
      },

      send(body, context) {
        return recordCommand({
          cameraId: null,
          method: "send",
          kind: null,
          value: body,
          context,
          body,
          payloadCamera: context?.activeCamera,
        });
      },

      onCamHeartbeat(cb) {
        return subscribeWithPin(camHeartbeatSubscribers, activePins, cb);
      },

      onRecorderHeartbeat(cb) {
        return subscribeWithPin(recorderHeartbeatSubscribers, activePins, cb);
      },

      onRecordingStarted(cb) {
        const subscriber: RecordingStartedSubscriber = {
          cb,
          lastActive: latestActiveRecording,
          subscribedRecordGen: getRecordGeneration(id),
        };
        return subscribeWithPin(recordingStartedSubscribers, activePins, subscriber);
      },

      onConnectionStatus(cb) {
        const unsubscribe = subscribeWithPin(
          connectionStatusSubscribers,
          activePins,
          cb,
        );
        if (
          lastConnectionStatus === "connected" ||
          lastConnectionStatus === "disconnected"
        ) {
          cb({ status: lastConnectionStatus });
        }
        return unsubscribe;
      },

      onCameraList(cb) {
        return subscribeWithPin(cameraListSubscribers, activePins, cb);
      },

      onRouterInputs(cb) {
        return subscribeWithPin(routerInputsSubscribers, activePins, cb);
      },

      onRouterOutputs(cb) {
        return subscribeWithPin(routerOutputsSubscribers, activePins, cb);
      },

      onCameraSettings(cb) {
        return subscribeWithPin(cameraSettingsSubscribers, activePins, cb);
      },

      onCommandResult(cb, shouldDeliver) {
        // Matches real client.ts: subscribing to command results does NOT pin
        // the station connection.
        const subscriber: CommandResultSubscriber = { cb, shouldDeliver };
        commandResultSubscribers.add(subscriber);
        return () => {
          commandResultSubscribers.delete(subscriber);
        };
      },

      emitCamHeartbeat(msg = {}) {
        const pilotDefaults: Partial<CamHeartbeat> =
          id === STATIONS.PILOT
            ? { white_balance: null, capture_interval: null }
            : {};
        const merged = {
          ...pilotDefaults,
          ...msg,
        };
        const faults: CamHeartbeat["faults"] = {
          iso: false,
          shutter: false,
          iris: false,
          exposure: false,
          focus_mode: false,
          ...(merged.white_balance !== undefined ? { white_balance: false } : {}),
          ...(merged.capture_interval !== undefined
            ? { capture_interval: false }
            : {}),
          ...msg.faults,
        };
        const full: CamHeartbeat = {
          eventId: nextEventId(),
          timestamp: fixedTimestamp(),
          command: HEARTBEAT_COMMAND_BY_STATION[id],
          camera: "cam-1",
          hasPanTilt: false,
          isControllable: false,
          iso: null,
          shutter: null,
          iris: null,
          exposure: null,
          focus_mode: null,
          owner: "none",
          dive: "0",
          cruise: "AT00",
          version: "1.0",
          ...merged,
          faults,
          hasFault: msg.hasFault ?? Object.values(faults).some(Boolean),
        };
        emitToSubscribers(camHeartbeatSubscribers, full);
        return full;
      },

      emitRecorderHeartbeat(msg = {}) {
        const isPilotShape =
          "isPortRecording" in msg ||
          "isStbdRecording" in msg ||
          "port_camera" in msg ||
          "stbd_camera" in msg ||
          "isProcessingComplete" in msg ||
          (id === STATIONS.PILOT && !("isRecording" in msg) && !("camera" in msg));

        let full: RecorderHeartbeat;
        if (isPilotShape) {
          const pilotMsg = msg as Partial<RecorderHeartbeatPilot>;
          full = {
            eventId: nextEventId(),
            timestamp: fixedTimestamp(),
            command: "SRPL",
            port_camera: "none",
            stbd_camera: "none",
            isPortRecording: false,
            isStbdRecording: false,
            filename: "none",
            isProcessingComplete: true,
            ...pilotMsg,
          };
          emitToSubscribers(recorderHeartbeatSubscribers, full);
        } else {
          const obsMsg = msg as Partial<RecorderHeartbeatObserver>;
          const obsFull: RecorderHeartbeatObserver = {
            eventId: nextEventId(),
            timestamp: fixedTimestamp(),
            command: id === STATIONS.STARBOARD ? "SRVS" : "SRVP",
            camera: "none",
            isRecording: false,
            filename: "none",
            ...obsMsg,
          };
          full = obsFull;
          latestRecorderSource = obsFull.camera ?? null;
          const currentActive =
            obsFull.isRecording && obsFull.filename !== "none"
              ? { camera: obsFull.camera, filename: obsFull.filename }
              : null;
          latestActiveRecording = currentActive;

          emitToSubscribers(recorderHeartbeatSubscribers, full);

          for (const sub of [...recordingStartedSubscribers]) {
            if (!recordingStartedSubscribers.has(sub)) continue;
            if (!currentActive) {
              sub.lastActive = null;
              continue;
            }
            const previous = sub.lastActive;
            sub.lastActive = currentActive;
            if (
              previous === undefined &&
              getRecordGeneration(id) === sub.subscribedRecordGen
            ) {
              continue;
            }
            if (
              previous != null &&
              previous.camera === currentActive.camera &&
              previous.filename === currentActive.filename
            ) {
              continue;
            }
            sub.cb(currentActive.camera);
          }
        }
        return full;
      },

      emitRecordingStarted(cameraName) {
        if (id === STATIONS.PILOT) return;
        for (const sub of [...recordingStartedSubscribers]) {
          if (recordingStartedSubscribers.has(sub)) {
            sub.cb(cameraName);
          }
        }
      },

      emitConnectionStatus(event) {
        const normalized: ConnectionStatusEvent =
          typeof event === "string" ? { status: event } : event;
        lastConnectionStatus = normalized.status;
        emitToSubscribers(connectionStatusSubscribers, normalized);
      },

      emitCameraList(cameras) {
        latestCameraList = cameras;
        emitToSubscribers(cameraListSubscribers, cameras);
      },

      emitRouterInputs(inputs) {
        emitToSubscribers(routerInputsSubscribers, inputs);
      },

      emitRouterOutputs(outputs) {
        emitToSubscribers(routerOutputsSubscribers, outputs);
      },

      emitCameraSettings(settings = {}) {
        const { current_settings, hasFault, ...rest } = settings;
        const normalized: CameraSettings = {
          ...rest,
          hasFault: hasFault ?? false,
        };
        if (current_settings !== undefined) {
          normalized.current_settings = {
            iso: current_settings.iso ?? null,
            shu: current_settings.shu ?? null,
            irs: current_settings.irs ?? null,
            focus_mode: current_settings.focus_mode ?? null,
            exposure: current_settings.exposure ?? null,
            white_balance: current_settings.white_balance ?? null,
          };
        }
        emitToSubscribers(cameraSettingsSubscribers, normalized);
        return normalized;
      },

      emitCommandResult(result) {
        deliverCommandResult(result);
      },
    };

    function resetConnections(): void {
      activePins.clear();
      latestCameraList = [];
      latestRecorderSource = null;
      latestActiveRecording = undefined;
      lastConnectionStatus = undefined;
      camHeartbeatSubscribers.clear();
      recorderHeartbeatSubscribers.clear();
      recordingStartedSubscribers.clear();
      connectionStatusSubscribers.clear();
      cameraListSubscribers.clear();
      routerInputsSubscribers.clear();
      routerOutputsSubscribers.clear();
      cameraSettingsSubscribers.clear();
      commandResultSubscribers.clear();
    }

    return { station, resetConnections };
  }

  const restartEncoder = vi.fn(async (name: string): Promise<void> => {
    restCalls.push({ method: "restartEncoder", name });
    await options.restartEncoder?.(name);
  });

  const rebootEncoder = vi.fn(async (name: string): Promise<void> => {
    restCalls.push({ method: "rebootEncoder", name });
    await options.rebootEncoder?.(name);
  });

  const restartServer = vi.fn(async (): Promise<void> => {
    restCalls.push({ method: "restartServer" });
    await options.restartServer?.();
  });

  const close = vi.fn((): void => {
    recordGenerations.clear();
    navPins.clear();
    sensorPins.clear();
    systemPins.clear();
    navSubscribers.clear();
    sensorSubscribers.clear();
    systemSubscribers.clear();
    for (const entry of stations.values()) {
      entry.resetConnections();
    }
  });

  return {
    commands: allCommands,
    restCalls,

    get navPinCount() {
      return navPins.size;
    },

    get sensorPinCount() {
      return sensorPins.size;
    },

    get systemPinCount() {
      return systemPins.size;
    },

    station(stationId) {
      const id = getStationInfo(stationId).stationId;
      let existing = stations.get(id);
      if (!existing) {
        existing = createStation(id);
        stations.set(id, existing);
      }
      return existing.station;
    },

    onNavHeartbeat(cb) {
      return subscribeWithPin(navSubscribers, navPins, cb);
    },

    onSensorHeartbeat(cb) {
      return subscribeWithPin(sensorSubscribers, sensorPins, cb);
    },

    onSystemMessage(cb) {
      return subscribeWithPin(systemSubscribers, systemPins, cb);
    },

    restartEncoder,
    rebootEncoder,
    restartServer,
    close,

    emitNavHeartbeat(msg = {}) {
      const full: FakeNavHeartbeat = {
        eventId: nextEventId(),
        timestamp: fixedTimestamp(),
        hdg: 0,
        dep: 0,
        alt: 0,
        x: 0,
        y: 0,
        lat: 0,
        lon: 0,
        ...msg,
      };
      emitToSubscribers(navSubscribers, full);
      return full;
    },

    emitSensorHeartbeat(msg = {}) {
      const full: FakeSensorHeartbeat = {
        eventId: nextEventId(),
        timestamp: fixedTimestamp(),
        command: "SSD",
        t1: 0,
        t2: 0,
        t3: 0,
        ...msg,
      };
      emitToSubscribers(sensorSubscribers, full);
      return full;
    },

    emitSystemMessage(msg) {
      const copy: FakeSystemMessage = { ...msg };
      emitToSubscribers(systemSubscribers, copy);
      return copy;
    },
  };
}
