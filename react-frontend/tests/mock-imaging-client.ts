/**
 * Lightweight `vi.fn()` spy double for `ImagingClient`.
 *
 * Designed for UI component and listener tests (injected via
 * `<ImagingClientProvider client={client}>` in `renderWithProviders`):
 * - Every command method on `Station`, `CameraHandle`, `CameraDrive`,
 *   `PanTiltDrive`, and `ImagingClient` is a standard Vitest `vi.fn()` spy.
 * - Station handles (`client.station(id)`), camera handles
 *   (`station.camera(id)`), and focus/zoom drives (`camera.drive(kind)`) are
 *   memoized by key so tests inspect the exact handle instance that
 *   `ObservedCameraProvider` supplied to the component. (Note: the real client
 *   memoizes stations, while `camera()` and `drive()` allocate fresh handles.)
 * - Settling an in-flight command promise via `cmd.resolve()` or `cmd.reject()`
 *   also delivers that `CommandResult` to `station.onCommandResult` subscribers,
 *   matching the real client's receipt fan-out.
 * - `station.emit.*` and `client.emit.*` push synthetic incoming events directly
 *   to subscribed listeners without touching Socket.IO or `fetch`.
 */

import { vi } from "vitest";
import {
  COMMAND_KINDS,
  CommandFailedError,
  STATIONS,
} from "../src/lib/imaging-client";
import type {
  CamHeartbeat,
  CameraListEntry,
  CameraSettings,
  CommandContext,
  CommandKind,
  CommandResult,
  ConnectionStatusEvent,
  DriveKind,
  FocusControl,
  ImagingClient,
  NavHeartbeat,
  PanTiltMove,
  RecordOptions,
  RecorderHeartbeat,
  RouterPortEntry,
  SensorHeartbeat,
  SentCommand,
  Station,
  StationId,
  SystemMessage,
  Unsubscribe,
  ZoomControl,
} from "../src/lib/imaging-client";

const VALID_STATION_IDS = new Set<StationId>(Object.values(STATIONS));

/** Allow tests to omit boilerplate fields when emitting synthetic fixtures. */
type TestFixture<T> = T extends ReadonlyArray<infer Item>
  ? Array<Partial<Item>>
  : T extends object
    ? Partial<T>
    : T;

export interface MockCommandPromise extends SentCommand {
  /** Settle this in-flight command with an OK `CommandResult`. */
  resolve(overrides?: Partial<CommandResult>): void;
  /** Reject this in-flight command (defaults to `CommandFailedError`). */
  reject(error?: unknown): void;
}

interface CommandPromiseInit {
  eventId?: string;
  kind?: CommandKind | null;
  value?: unknown;
  onSettle?: (result: CommandResult) => void;
}

function makeCommandResult(
  isOk: boolean,
  init: CommandPromiseInit,
  overrides?: Partial<CommandResult>,
): CommandResult {
  const eventId = overrides?.eventId ?? init.eventId ?? "evt-1";
  return {
    kind: init.kind ?? null,
    value: init.value,
    isOk,
    eventId,
    payload: { eventId } as SentCommand["payload"],
    receipt: {
      eventId,
      receipt: { status: isOk ? "OK" : "ERR" },
    } as CommandResult["receipt"],
    ...overrides,
  };
}

/**
 * Create a controllable `SentCommand` promise for tests that `await` command
 * settlement (e.g. `SelectVideoSource`). Rejections are pre-observed to match
 * the real client's fire-and-forget safety.
 */
export function createCommandPromise(
  init: CommandPromiseInit = {},
): MockCommandPromise {
  const eventId = init.eventId ?? "evt-1";
  let settled = false;
  let resolvePromise!: (value: CommandResult) => void;
  let rejectPromise!: (reason?: unknown) => void;

  const promise = new Promise<CommandResult>((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  promise.catch(() => {});

  return Object.assign(promise, {
    eventId,
    payload: { eventId } as SentCommand["payload"],
    resolve(overrides?: Partial<CommandResult>) {
      if (settled) return;
      settled = true;
      const result = makeCommandResult(true, init, overrides);
      resolvePromise(result);
      init.onSettle?.(result);
    },
    reject(error?: unknown) {
      if (settled) return;
      settled = true;
      if (error instanceof Error) {
        rejectPromise(error);
        if (error instanceof CommandFailedError) {
          init.onSettle?.(error.result);
        }
        return;
      }
      const failedResult = makeCommandResult(
        false,
        init,
        error as Partial<CommandResult> | undefined,
      );
      rejectPromise(new CommandFailedError(failedResult));
      init.onSettle?.(failedResult);
    },
  });
}

/** Memoize factory results by key so repeated lookups share one spy object. */
function memoizeByKey<Key, Value>(factory: (key: Key) => Value) {
  const cache = new Map<Key, Value>();
  return (key: Key): Value => {
    if (!cache.has(key)) {
      cache.set(key, factory(key));
    }
    return cache.get(key)!;
  };
}

/**
 * Create a `[subscribeSpy, emit]` pair for an incoming channel.
 *
 * When `acquirePin` is provided, each active subscription increments the
 * station's `pinCount` and its `Unsubscribe` releases that pin idempotently.
 */
function createChannel<Message>(acquirePin?: () => Unsubscribe) {
  const subscribers = new Set<(message: Message) => void>();

  const subscribe = vi.fn((callback: (message: Message) => void): Unsubscribe => {
    subscribers.add(callback);
    const releasePin = acquirePin?.();

    return () => {
      subscribers.delete(callback);
      releasePin?.();
    };
  });

  const emit = (message: TestFixture<Message>) => {
    for (const callback of [...subscribers]) {
      callback(message as Message);
    }
  };

  return [subscribe, emit] as const;
}

/**
 * Create the `onCommandResult` channel pair, supporting the optional
 * `shouldDeliver` source filter and isolating subscriber exceptions.
 */
function createCommandResultChannel() {
  interface Subscriber {
    callback: (result: CommandResult) => void;
    shouldDeliver?: (result: CommandResult) => boolean;
  }

  const subscribers = new Set<Subscriber>();

  const subscribe = vi.fn(
    (
      callback: (result: CommandResult) => void,
      shouldDeliver?: (result: CommandResult) => boolean,
    ): Unsubscribe => {
      const entry: Subscriber = { callback, shouldDeliver };
      subscribers.add(entry);
      return () => {
        subscribers.delete(entry);
      };
    },
  );

  const emit = (result: TestFixture<CommandResult>) => {
    const fullResult = result as CommandResult;
    for (const { callback, shouldDeliver } of [...subscribers]) {
      try {
        if (!shouldDeliver || shouldDeliver(fullResult)) {
          callback(fullResult);
        }
      } catch (err) {
        console.error("onCommandResult subscriber threw", err);
      }
    }
  };

  return [subscribe, emit] as const;
}

function createMockPanTiltDrive(releasePin: Unsubscribe) {
  let active = true;
  const finish = () => {
    if (active) {
      active = false;
      releasePin();
    }
  };

  return {
    update: vi.fn((_move: PanTiltMove) => {}),
    end: vi.fn((_move?: PanTiltMove) => {
      finish();
    }),
    cancel: vi.fn(() => {
      finish();
    }),
  };
}

interface CommandFactoryContext {
  nextEventId: () => string;
  onSettle: (result: CommandResult) => void;
}

function makeCommandSpy<Args extends unknown[]>(
  ctx: CommandFactoryContext,
  kind: CommandKind | null,
  extractValue?: (...args: Args) => unknown,
) {
  return vi.fn((...args: Args) =>
    createCommandPromise({
      eventId: ctx.nextEventId(),
      kind,
      value: extractValue ? extractValue(...args) : args[0],
      onSettle: ctx.onSettle,
    }),
  );
}

function createMockCameraHandle(
  id: string | null,
  ctx: CommandFactoryContext,
  acquirePin: () => Unsubscribe,
) {
  const getDrive = memoizeByKey((kind: DriveKind) => ({
    move: makeCommandSpy<
      [control: FocusControl | ZoomControl | string, speed?: number]
    >(
      ctx,
      kind === "zoom" ? COMMAND_KINDS.ZOOM : COMMAND_KINDS.FOCUS,
      (control) => control,
    ),
    stop: vi.fn(() => {}),
  }));

  const handle = {
    id,
    /** Most recent pan/tilt drive returned by `startPanTilt()`, for assertions. */
    lastPanTiltDrive: null as ReturnType<typeof createMockPanTiltDrive> | null,
    setIso: makeCommandSpy<[value: string]>(ctx, COMMAND_KINDS.SET_ISO),
    setShutter: makeCommandSpy<[value: string]>(ctx, COMMAND_KINDS.SET_SHUTTER),
    setIris: makeCommandSpy<[value: string]>(ctx, COMMAND_KINDS.SET_IRIS),
    setExposureMode: makeCommandSpy<[value: string]>(
      ctx,
      COMMAND_KINDS.SET_EXPOSURE_MODE,
    ),
    setFocusMode: makeCommandSpy<[value: string]>(
      ctx,
      COMMAND_KINDS.SET_FOCUS_MODE,
    ),
    setWhiteBalance: makeCommandSpy<[value: string]>(
      ctx,
      COMMAND_KINDS.SET_WHITE_BALANCE,
    ),
    triggerOnePushWhiteBalance: makeCommandSpy<[]>(
      ctx,
      COMMAND_KINDS.TRIGGER_ONE_PUSH_WHITE_BALANCE,
      () => undefined,
    ),
    focus: makeCommandSpy<[control: FocusControl | string]>(
      ctx,
      COMMAND_KINDS.FOCUS,
    ),
    zoom: makeCommandSpy<[control: ZoomControl | string, speed?: number]>(
      ctx,
      COMMAND_KINDS.ZOOM,
      (control) => control,
    ),
    drive: vi.fn((kind: DriveKind) => getDrive(kind)),
    panTilt: makeCommandSpy<[value: unknown]>(ctx, COMMAND_KINDS.PAN_TILT),
    startPanTilt: vi.fn((_move: PanTiltMove) => {
      const drive = createMockPanTiltDrive(acquirePin());
      handle.lastPanTiltDrive = drive;
      return drive;
    }),
    captureStill: makeCommandSpy<[options?: { transferImage?: boolean }]>(
      ctx,
      COMMAND_KINDS.CAPTURE_STILL,
      (options) => ({
        interval: 0,
        imgTransferChecked: options?.transferImage ?? false,
      }),
    ),
    setCaptureInterval: makeCommandSpy<[seconds: string]>(
      ctx,
      COMMAND_KINDS.SET_CAPTURE_INTERVAL,
    ),
  };

  return handle;
}

function createMockStation(id: StationId, nextEventId: () => string) {
  const acquirePin = (): Unsubscribe => {
    station.pinCount += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        station.pinCount -= 1;
      }
    };
  };

  const [onCamHeartbeat, camHeartbeat] =
    createChannel<CamHeartbeat>(acquirePin);
  const [onRecorderHeartbeat, recorderHeartbeat] =
    createChannel<RecorderHeartbeat>(acquirePin);
  const [onRecordingStarted, recordingStarted] =
    createChannel<string>(acquirePin);
  const [onConnectionStatus, connectionStatus] =
    createChannel<ConnectionStatusEvent>(acquirePin);
  const [onCameraList, cameraList] =
    createChannel<CameraListEntry[]>(acquirePin);
  const [onRouterInputs, routerInputs] =
    createChannel<RouterPortEntry[]>(acquirePin);
  const [onRouterOutputs, routerOutputs] =
    createChannel<RouterPortEntry[]>(acquirePin);
  const [onCameraSettings, cameraSettings] =
    createChannel<CameraSettings>(acquirePin);
  // Matches the real client: `onCommandResult` rides outgoing command sends
  // and does not pin the station connection on its own.
  const [onCommandResult, commandResult] = createCommandResultChannel();

  const ctx: CommandFactoryContext = {
    nextEventId,
    onSettle: (result) => commandResult(result),
  };

  const getCamera = memoizeByKey((cameraId: string | null) =>
    createMockCameraHandle(cameraId, ctx, acquirePin),
  );

  const station = {
    id,
    /** Number of active `acquire()` holds, `startPanTilt` drives, and pinning subscriptions. */
    pinCount: 0,
    acquire: vi.fn(acquirePin),
    camera: vi.fn((cameraId: string | null) => getCamera(cameraId)),

    // Station-level commands
    selectCamera: makeCommandSpy<[cameraId: string]>(
      ctx,
      COMMAND_KINDS.SELECT_CAMERA,
    ),
    requestCameraSettings: makeCommandSpy<[cameraId: string]>(
      ctx,
      COMMAND_KINDS.SELECT_CAMERA,
    ),
    record: makeCommandSpy<[cameraId: string, options?: RecordOptions]>(
      ctx,
      COMMAND_KINDS.RECORD,
      (cameraId) => cameraId,
    ),
    stopRecording: makeCommandSpy<[options?: { as?: StationId }]>(
      ctx,
      COMMAND_KINDS.STOP_RECORDING,
      () => undefined,
    ),
    takeRoute: makeCommandSpy<[input: string, output: string]>(
      ctx,
      COMMAND_KINDS.TAKE_ROUTE,
      (input, output) => ({ input, output }),
    ),
    send: makeCommandSpy<Parameters<Station["send"]>>(
      ctx,
      null,
      (body) => body?.action?.value,
    ),

    // Station-level subscriptions
    onCamHeartbeat,
    onRecorderHeartbeat,
    onRecordingStarted,
    onConnectionStatus,
    onCameraList,
    onRouterInputs,
    onRouterOutputs,
    onCameraSettings,
    onCommandResult,

    /** Test helpers for pushing synthetic incoming station events. */
    emit: {
      camHeartbeat,
      recorderHeartbeat,
      recordingStarted,
      connectionStatus,
      cameraList,
      routerInputs,
      routerOutputs,
      cameraSettings,
      commandResult,
    },
  };

  return station;
}

export function createMockImagingClient() {
  let nextEventNumber = 1;
  const nextEventId = () => `evt-${nextEventNumber++}`;

  const getStation = memoizeByKey((id: StationId) =>
    createMockStation(id, nextEventId),
  );
  const [onNavHeartbeat, navHeartbeat] = createChannel<NavHeartbeat>();
  const [onSensorHeartbeat, sensorHeartbeat] = createChannel<SensorHeartbeat>();
  const [onSystemMessage, systemMessage] = createChannel<SystemMessage>();

  const client = {
    station: vi.fn((stationId: StationId) => {
      if (!VALID_STATION_IDS.has(stationId)) {
        throw new Error(`Invalid station ID: ${String(stationId)}`);
      }
      return getStation(stationId);
    }),

    // Vehicle-wide subscriptions
    onNavHeartbeat,
    onSensorHeartbeat,
    onSystemMessage,

    // v1.5 REST actions
    restartEncoder: vi.fn(async (_name: string) => {}),
    rebootEncoder: vi.fn(async (_name: string) => {}),
    restartServer: vi.fn(async () => {}),
    close: vi.fn(() => {}),

    /** Test helpers for pushing synthetic vehicle-wide events. */
    emit: {
      navHeartbeat,
      sensorHeartbeat,
      systemMessage,
    },
  };

  // Compile-time check that every mock method satisfies `ImagingClient`.
  const _checkContract: ImagingClient = client;
  void _checkContract;

  return client;
}

export type MockImagingClient = ReturnType<typeof createMockImagingClient>;
export type MockStation = ReturnType<MockImagingClient["station"]>;
export type MockCameraHandle = ReturnType<MockStation["camera"]>;
