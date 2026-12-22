/**
 * Library-in-isolation tests: the ImagingClient talking to a mock server at
 * the WebSocket layer, with no React or Redux involved.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import formatISO from "date-fns/formatISO";
import { toSocketIo } from "@mswjs/socket.io-binding";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import { getInterceptor } from "../../../tests/ws-interceptor";
import { SOCKET_USER_SCENARIOS } from "../../../tests/socket-user-scenarios";
import { emitTo, stationConnected } from "../../../tests/imaging-test-utils";
import {
  CommandFailedError,
  EXPOSURE_MODES,
  FOCUS_CONTROLS,
  FOCUS_MODES,
  WHITE_BALANCE_MODES,
  WHITE_BALANCE_ONE_PUSH_TRIGGER,
  ZOOM_CONTROLS,
  createImagingClient,
} from "./index";
import type {
  CommandResult,
  ConnectionStatusEvent,
  ImagingClient,
  ImagingClientOptions,
  SentCommand,
  Station,
} from "./index";
import { buildCameraCommand, normalizeStationId } from "./protocol";

// Sockets that outlive their test keep the shared Engine.IO transport open,
// so the next test's harness would never observe a fresh connection. Tear
// every client down after each test.
const liveClients: ImagingClient[] = [];

function makeClient(options?: ImagingClientOptions): ImagingClient {
  const client = createImagingClient(options);
  liveClients.push(client);
  return client;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const client of liveClients.splice(0)) {
    client.close();
  }
});

describe("protocol helpers", () => {
  test("normalizes side aliases", () => {
    expect(normalizeStationId("port")).toBe("P");
    expect(normalizeStationId("/stbd")).toBe("S");
    expect(normalizeStationId("STARBOARD")).toBe("S");
    expect(normalizeStationId("pilot")).toBe("PL");
    expect(normalizeStationId("nonsense")).toBe(null);
    expect(normalizeStationId(null)).toBe(null);
  });

  test("omits the command field when the station is unknown", () => {
    const payload = buildCameraCommand({
      station: null,
      body: { action: { name: "ISO", value: "100" } },
      uuid: () => "u",
      now: () => new Date(0),
    });
    expect("command" in payload).toBe(false);
  });
});

describe("station commands", () => {
  test.each(SOCKET_USER_SCENARIOS)(
    "camera settings go to the station's namespace with its command prefix ($name)",
    async (scenario) => {
      const h = createSocketIoHarness((h, expectEmit) => {
        h.gotCmd = expectEmit("newCameraCommand");
      });

      const client = makeClient();
      client.station(scenario.stationId).camera(null).setIso("200");

      await h.connected;
      const { namespace, args } = await h.gotCmd;
      expect(namespace).toBe(scenario.namespace);
      expect(args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: null,
        command: scenario.cameraCommand,
        action: { name: "ISO", value: "200" },
      });
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "camera handle setting commands encode wire actions and active camera context ($name)",
    async (scenario) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      const h = createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const fixedNow = new Date("2026-06-15T12:34:56.000Z");
      const expectedTimestamp = formatISO(fixedNow);
      let seq = 0;
      const client = makeClient({
        uuid: () => `evt-${++seq}`,
        now: () => fixedNow,
      });
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      const results: CommandResult[] = [];
      station.onCommandResult((result) => results.push(result));

      const cases: Array<{
        cameraId: string | null;
        invoke: (cam: ReturnType<Station["camera"]>) => SentCommand;
        expectedAction: { name: string; value: string };
        expectedKind: string;
      }> = [
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setIso("400"),
          expectedAction: { name: "ISO", value: "400" },
          expectedKind: "setIso",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setIso("100"),
          expectedAction: { name: "ISO", value: "100" },
          expectedKind: "setIso",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setShutter("1/120"),
          expectedAction: { name: "SHU", value: "1/120" },
          expectedKind: "setShutter",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setShutter("1/60"),
          expectedAction: { name: "SHU", value: "1/60" },
          expectedKind: "setShutter",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setIris("2.8"),
          expectedAction: { name: "IRS", value: "2.8" },
          expectedKind: "setIris",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setIris("4.0"),
          expectedAction: { name: "IRS", value: "4.0" },
          expectedKind: "setIris",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setExposureMode(EXPOSURE_MODES.MANUAL),
          expectedAction: { name: "EXP", value: "MAN" },
          expectedKind: "setExposureMode",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setExposureMode(EXPOSURE_MODES.AUTO),
          expectedAction: { name: "EXP", value: "AUTO" },
          expectedKind: "setExposureMode",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setExposureMode(EXPOSURE_MODES.SHUTTER_PRIORITY),
          expectedAction: { name: "EXP", value: "SP" },
          expectedKind: "setExposureMode",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setExposureMode(EXPOSURE_MODES.IRIS_PRIORITY),
          expectedAction: { name: "EXP", value: "IP" },
          expectedKind: "setExposureMode",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setFocusMode(FOCUS_MODES.MANUAL),
          expectedAction: { name: "FCM", value: "MF" },
          expectedKind: "setFocusMode",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setFocusMode(FOCUS_MODES.AUTOFOCUS),
          expectedAction: { name: "FCM", value: "AF" },
          expectedKind: "setFocusMode",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setWhiteBalance(WHITE_BALANCE_MODES.AUTO),
          expectedAction: { name: "WB", value: "AUTO" },
          expectedKind: "setWhiteBalance",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setWhiteBalance(WHITE_BALANCE_MODES.INDOOR),
          expectedAction: { name: "WB", value: "INDOOR" },
          expectedKind: "setWhiteBalance",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.setWhiteBalance(WHITE_BALANCE_MODES.OUTDOOR),
          expectedAction: { name: "WB", value: "OUTDOOR" },
          expectedKind: "setWhiteBalance",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.setWhiteBalance(WHITE_BALANCE_MODES.ONE_PUSH),
          expectedAction: { name: "WB", value: "ONE_PUSH_WB" },
          expectedKind: "setWhiteBalance",
        },
        {
          cameraId: "cam-1",
          invoke: (cam) => cam.triggerOnePushWhiteBalance(),
          expectedAction: {
            name: "WB",
            value: WHITE_BALANCE_ONE_PUSH_TRIGGER,
          },
          expectedKind: "triggerOnePushWhiteBalance",
        },
        {
          cameraId: null,
          invoke: (cam) => cam.triggerOnePushWhiteBalance(),
          expectedAction: { name: "WB", value: "ONE_PUSH_TRIGGER" },
          expectedKind: "triggerOnePushWhiteBalance",
        },
      ];

      for (let i = 0; i < cases.length; i++) {
        const testCase = cases[i];
        const expectedEventId = `evt-${i + 1}`;
        const emitted = expectEmitFn("newCameraCommand");
        const handle = station.camera(testCase.cameraId);
        expect(handle.id).toBe(testCase.cameraId);

        const sent = testCase.invoke(handle);
        const { namespace, args } = await emitted;
        expect(namespace).toBe(scenario.namespace);
        expect(args[0]).toEqual({
          eventId: expectedEventId,
          timestamp: expectedTimestamp,
          camera: testCase.cameraId,
          command: scenario.cameraCommand,
          action: testCase.expectedAction,
        });

        emitTo(h, scenario.namespace, "newCameraCommand", {
          eventId: sent.eventId,
          receipt: { command: scenario.cameraCommand, status: "OK" },
        });
        await expect(sent).resolves.toMatchObject({
          kind: testCase.expectedKind,
          value: testCase.expectedAction.value,
          isOk: true,
          eventId: expectedEventId,
        });
      }

      expect(results).toHaveLength(cases.length);
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "focus and zoom encode control tokens and continuous zoom speed ($name)",
    async (scenario) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const client = makeClient();
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      const cases: Array<{
        cameraId: string | null;
        invoke: () => SentCommand;
        expectedAction: { name: string; value: string };
      }> = [
        {
          cameraId: "cam-1",
          invoke: () => station.camera("cam-1").focus(FOCUS_CONTROLS.FAR_CONTINUOUS),
          expectedAction: { name: "FCS", value: "FC" },
        },
        {
          cameraId: "cam-1",
          invoke: () => station.camera("cam-1").focus(FOCUS_CONTROLS.FAR_ONE_STOP),
          expectedAction: { name: "FCS", value: "FS" },
        },
        {
          cameraId: "cam-1",
          invoke: () => station.camera("cam-1").focus(FOCUS_CONTROLS.NEAR_CONTINUOUS),
          expectedAction: { name: "FCS", value: "NC" },
        },
        {
          cameraId: null,
          invoke: () => station.camera(null).focus(FOCUS_CONTROLS.NEAR_ONE_STOP),
          expectedAction: { name: "FCS", value: "NS" },
        },
        {
          cameraId: null,
          invoke: () => station.camera(null).focus(FOCUS_CONTROLS.STOP),
          expectedAction: { name: "FCS", value: "ST" },
        },
        {
          cameraId: "cam-1",
          invoke: () =>
            station.camera("cam-1").zoom(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 3),
          expectedAction: { name: "ZCS", value: "TC:3" },
        },
        {
          cameraId: "cam-1",
          invoke: () =>
            station.camera("cam-1").zoom(ZOOM_CONTROLS.WIDE_CONTINUOUS, 2),
          expectedAction: { name: "ZCS", value: "WC:2" },
        },
        {
          cameraId: "cam-1",
          invoke: () =>
            station.camera("cam-1").zoom(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS),
          expectedAction: { name: "ZCS", value: "TC" },
        },
        {
          cameraId: "cam-1",
          invoke: () =>
            station.camera("cam-1").zoom(ZOOM_CONTROLS.WIDE_CONTINUOUS),
          expectedAction: { name: "ZCS", value: "WC" },
        },
        {
          cameraId: null,
          invoke: () =>
            station.camera(null).zoom(ZOOM_CONTROLS.TELEPHOTO_ONE_STOP),
          expectedAction: { name: "ZCS", value: "TS" },
        },
        {
          cameraId: "cam-1",
          invoke: () =>
            station.camera("cam-1").zoom(ZOOM_CONTROLS.WIDE_ONE_STOP),
          expectedAction: { name: "ZCS", value: "WS" },
        },
        {
          cameraId: null,
          invoke: () => station.camera(null).zoom(ZOOM_CONTROLS.STOP),
          expectedAction: { name: "ZCS", value: "ST" },
        },
      ];

      for (const testCase of cases) {
        const emitted = expectEmitFn("newCameraCommand");
        testCase.invoke();
        const { namespace, args } = await emitted;
        expect(namespace).toBe(scenario.namespace);
        expect(args[0]).toEqual({
          eventId: expect.any(String),
          timestamp: expect.any(String),
          camera: testCase.cameraId,
          command: scenario.cameraCommand,
          action: testCase.expectedAction,
        });
      }
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "drive routes moves to the matching channel and sends each drive's delayed stop ($name)",
    async (scenario) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const client = makeClient();
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      vi.useFakeTimers();
      try {
        const focusDrive = station.camera("cam-1").drive("focus");

        const focusStepEmit = expectEmitFn("newCameraCommand");
        focusDrive.move(FOCUS_CONTROLS.NEAR_ONE_STOP);
        const focusStep = await focusStepEmit;
        expect(focusStep.namespace).toBe(scenario.namespace);
        expect(focusStep.args[0]).toEqual({
          eventId: expect.any(String),
          timestamp: expect.any(String),
          camera: "cam-1",
          command: scenario.cameraCommand,
          action: { name: "FCS", value: "NS" },
        });

        // Focus ignores speed even if provided via the uniform drive signature.
        const focusHoldEmit = expectEmitFn("newCameraCommand");
        focusDrive.move(FOCUS_CONTROLS.FAR_CONTINUOUS, 3);
        const focusHold = await focusHoldEmit;
        expect(focusHold.args[0].action).toEqual({ name: "FCS", value: "FC" });

        let focusStopArrived = false;
        const focusStopEmit = expectEmitFn("newCameraCommand").then((msg) => {
          focusStopArrived = true;
          return msg;
        });
        focusDrive.stop();
        expect(focusStopArrived).toBe(false);
        await vi.advanceTimersByTimeAsync(5);
        expect(focusStopArrived).toBe(false);

        await vi.advanceTimersByTimeAsync(10);
        const focusStop = await focusStopEmit;
        expect(focusStop.namespace).toBe(scenario.namespace);
        expect(focusStop.args[0]).toEqual({
          eventId: expect.any(String),
          timestamp: expect.any(String),
          camera: "cam-1",
          command: scenario.cameraCommand,
          action: { name: "FCS", value: FOCUS_CONTROLS.STOP },
        });

        const zoomDrive = station.camera("cam-1").drive("zoom");

        const zoomStepEmit = expectEmitFn("newCameraCommand");
        zoomDrive.move(ZOOM_CONTROLS.TELEPHOTO_ONE_STOP);
        const zoomStep = await zoomStepEmit;
        expect(zoomStep.args[0].action).toEqual({ name: "ZCS", value: "TS" });

        const zoomHoldWithSpeedEmit = expectEmitFn("newCameraCommand");
        zoomDrive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 3);
        const zoomHoldWithSpeed = await zoomHoldWithSpeedEmit;
        expect(zoomHoldWithSpeed.namespace).toBe(scenario.namespace);
        expect(zoomHoldWithSpeed.args[0]).toEqual({
          eventId: expect.any(String),
          timestamp: expect.any(String),
          camera: "cam-1",
          command: scenario.cameraCommand,
          action: { name: "ZCS", value: "TC:3" },
        });

        const zoomHoldNoSpeedEmit = expectEmitFn("newCameraCommand");
        zoomDrive.move(ZOOM_CONTROLS.WIDE_CONTINUOUS);
        const zoomHoldNoSpeed = await zoomHoldNoSpeedEmit;
        expect(zoomHoldNoSpeed.args[0].action).toEqual({
          name: "ZCS",
          value: "WC",
        });

        let zoomStopArrived = false;
        const zoomStopEmit = expectEmitFn("newCameraCommand").then((msg) => {
          zoomStopArrived = true;
          return msg;
        });
        zoomDrive.stop();
        expect(zoomStopArrived).toBe(false);
        await vi.advanceTimersByTimeAsync(5);
        expect(zoomStopArrived).toBe(false);

        await vi.advanceTimersByTimeAsync(10);
        const zoomStop = await zoomStopEmit;
        expect(zoomStop.namespace).toBe(scenario.namespace);
        expect(zoomStop.args[0]).toEqual({
          eventId: expect.any(String),
          timestamp: expect.any(String),
          camera: "cam-1",
          command: scenario.cameraCommand,
          action: { name: "ZCS", value: ZOOM_CONTROLS.STOP },
        });
      } finally {
        vi.useRealTimers();
      }
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "still capture and capture interval encode SIC payloads ($name)",
    async (scenario) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      const h = createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const client = makeClient();
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      const defaultStillEmit = expectEmitFn("newCameraCommand");
      const defaultStillCmd = station.camera(null).captureStill();
      const defaultStill = await defaultStillEmit;
      expect(defaultStill.namespace).toBe(scenario.namespace);
      expect(defaultStill.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: null,
        command: scenario.cameraCommand,
        action: {
          name: "SIC",
          value: { interval: 0, imgTransferChecked: false },
        },
      });

      const transferStillEmit = expectEmitFn("newCameraCommand");
      const transferStillCmd = station
        .camera("cam-1")
        .captureStill({ transferImage: true });
      const transferStill = await transferStillEmit;
      expect(transferStill.namespace).toBe(scenario.namespace);
      expect(transferStill.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: scenario.cameraCommand,
        action: {
          name: "SIC",
          value: { interval: 0, imgTransferChecked: true },
        },
      });

      const startIntervalEmit = expectEmitFn("newCameraCommand");
      const startIntervalCmd = station.camera("cam-1").setCaptureInterval("20");
      const startInterval = await startIntervalEmit;
      expect(startInterval.namespace).toBe(scenario.namespace);
      expect(startInterval.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: scenario.cameraCommand,
        action: { name: "SIC", value: "20" },
      });

      const stopIntervalEmit = expectEmitFn("newCameraCommand");
      const stopIntervalCmd = station.camera(null).setCaptureInterval("0");
      const stopInterval = await stopIntervalEmit;
      expect(stopInterval.namespace).toBe(scenario.namespace);
      expect(stopInterval.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: null,
        command: scenario.cameraCommand,
        action: { name: "SIC", value: "0" },
      });

      for (const cmd of [
        defaultStillCmd,
        transferStillCmd,
        startIntervalCmd,
        stopIntervalCmd,
      ]) {
        emitTo(h, scenario.namespace, "newCameraCommand", {
          eventId: cmd.eventId,
          receipt: { command: scenario.cameraCommand, status: "OK" },
        });
      }
      await expect(defaultStillCmd).resolves.toMatchObject({
        kind: "captureStill",
      });
      await expect(transferStillCmd).resolves.toMatchObject({
        kind: "captureStill",
      });
      await expect(startIntervalCmd).resolves.toMatchObject({
        kind: "setCaptureInterval",
        value: "20",
      });
      await expect(stopIntervalCmd).resolves.toMatchObject({
        kind: "setCaptureInterval",
        value: "0",
      });
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "selectCamera and requestCameraSettings encode CAM payloads ($name)",
    async (scenario) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      const h = createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const client = makeClient();
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      const selectWithActiveEmit = expectEmitFn("newCameraCommand");
      const selectWithActiveCmd = station.selectCamera("cam-2", {
        activeCamera: "cam-1",
      });
      const selectWithActive = await selectWithActiveEmit;
      expect(selectWithActive.namespace).toBe(scenario.namespace);
      expect(selectWithActive.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: scenario.cameraCommand,
        action: { name: "CAM", value: "cam-2" },
      });

      const selectNoActiveEmit = expectEmitFn("newCameraCommand");
      station.selectCamera("cam-2");
      const selectNoActive = await selectNoActiveEmit;
      expect(selectNoActive.namespace).toBe(scenario.namespace);
      expect(selectNoActive.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: null,
        command: scenario.cameraCommand,
        action: { name: "CAM", value: "cam-2" },
      });

      const requestSettingsEmit = expectEmitFn("newCameraCommand");
      const requestSettingsCmd = station.requestCameraSettings("cam-1");
      const requestSettings = await requestSettingsEmit;
      expect(requestSettings.namespace).toBe(scenario.namespace);
      expect(requestSettings.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: scenario.cameraCommand,
        action: { name: "CAM", value: "cam-1" },
      });

      emitTo(h, scenario.namespace, "newCameraCommand", {
        eventId: selectWithActiveCmd.eventId,
        receipt: { command: scenario.cameraCommand, status: "OK" },
      });
      emitTo(h, scenario.namespace, "newCameraCommand", {
        eventId: requestSettingsCmd.eventId,
        receipt: { command: scenario.cameraCommand, status: "OK" },
      });
      await expect(selectWithActiveCmd).resolves.toMatchObject({
        kind: "selectCamera",
        value: "cam-2",
      });
      await expect(requestSettingsCmd).resolves.toMatchObject({
        kind: "selectCamera",
        value: "cam-1",
      });
    }
  );

  test("record carries the previous camera and delegation override", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    client.station("PL").record("stbd_sci_4k", {
      previousCamera: "stbd_brow_4k",
      as: "S",
    });

    await h.connected;
    const { namespace, args } = await h.gotCmd;
    expect(namespace).toBe("/pilot");
    expect(args[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: "stbd_brow_4k", // the previous camera overrides the context
      // Delegation swaps the command prefix to the target station's, even
      // though the message still travels over the pilot's namespace.
      command: "COVS",
      action: { name: "REC", value: "stbd_sci_4k" },
      oldCamera: "stbd_brow_4k",
      observerSideOverride: "stbd",
    });
  });

  test("record resolves the previous camera from recorder telemetry", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();

    const recs: any[] = [];
    station.onRecorderHeartbeat((msg) => recs.push(msg));
    const lists: any[] = [];
    station.onCameraList((cameras) => lists.push(cameras));

    await stationConnected(station);

    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRVP",
      camera: "Port Brow",
      recording: "true",
      filename: "clip_0001.mov",
    });
    emitTo(h, "/port", "newCameraCommand", {
      camera_array: [
        { camera: "port_brow_4k", cam_name: "Port Brow", owner: "none" },
        { camera: "sci_cam", cam_name: "Sci Cam", owner: "none" },
      ],
    });
    await vi.waitFor(() => {
      expect(recs).toHaveLength(1);
      expect(lists).toHaveLength(1);
    });

    station.record("sci_cam");

    const { args } = await h.gotCmd;
    expect(args[0].oldCamera).toBe("port_brow_4k");
    expect(args[0].camera).toBe("port_brow_4k"); // oldCamera overrides context
  });

  test("record falls back to the recorded camera when the source is unknown", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    client.station("P").record("sci_cam");

    await h.connected;
    const { args } = await h.gotCmd;
    // No recorder heartbeat seen: the protocol still validates that a
    // non-delegated record carries some previous camera ID.
    expect(args[0].oldCamera).toBe("sci_cam");
  });

  test("stopRecording sends the ST record action", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    client.station("P").stopRecording();

    await h.connected;
    const { args } = await h.gotCmd;
    expect(args[0].action).toEqual({ name: "REC", value: "ST" });
    expect("oldCamera" in args[0]).toBe(false);
  });

  test.each([
    { as: "P" as const, override: "port", command: "COVP", target: "cam-1" },
    { as: "S" as const, override: "stbd", command: "COVS", target: "cam-2" },
  ])(
    "pilot delegated record and stopRecording omit oldCamera and route over /pilot ($override)",
    async ({ as, override, command, target }) => {
      let expectEmitFn!: (event: string) => Promise<any>;
      createSocketIoHarness((_h, expectEmit) => {
        expectEmitFn = expectEmit;
      });

      const client = makeClient();
      const pilot = client.station("PL");
      pilot.acquire();
      await stationConnected(pilot);

      const recEmit = expectEmitFn("newCameraCommand");
      pilot.record(target, { as });
      const rec = await recEmit;
      expect(rec.namespace).toBe("/pilot");
      expect(rec.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: null,
        command,
        observerSideOverride: override,
        action: { name: "REC", value: target },
      });
      expect("oldCamera" in rec.args[0]).toBe(false);

      const stopEmit = expectEmitFn("newCameraCommand");
      pilot.stopRecording({ as, activeCamera: "cam-1" });
      const stop = await stopEmit;
      expect(stop.namespace).toBe("/pilot");
      expect(stop.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command,
        observerSideOverride: override,
        action: { name: "REC", value: "ST" },
      });
    }
  );

  test.each(SOCKET_USER_SCENARIOS)(
    "record encodes namespace, command prefix, and telemetry-resolved oldCamera ($name)",
    async (scenario) => {
      const h = createSocketIoHarness((h, expectEmit) => {
        h.gotCmd = expectEmit("newCameraCommand");
      });

      const client = makeClient();
      const station = client.station(scenario.stationId);
      station.acquire();
      await stationConnected(station);

      const recs: any[] = [];
      const lists: any[] = [];
      station.onRecorderHeartbeat((msg) => recs.push(msg));
      station.onCameraList((cameras) => lists.push(cameras));

      emitTo(h, scenario.namespace, "RecorderHeartbeat", {
        camera: "Cam 1",
        recording: "true",
        filename: "rec-file-001",
      });
      emitTo(h, scenario.namespace, "newCameraCommand", {
        camera_array: [
          { camera: "cam-1", cam_name: "Cam 1", owner: "none" },
          { camera: "cam-2", cam_name: "Cam 2", owner: "none" },
        ],
      });
      await vi.waitFor(() => {
        expect(recs).toHaveLength(1);
        expect(lists).toHaveLength(1);
      });

      station.record("cam-2");

      const { namespace, args } = await h.gotCmd;
      expect(namespace).toBe(scenario.namespace);
      expect(args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: scenario.cameraCommand,
        oldCamera: "cam-1",
        action: { name: "REC", value: "cam-2" },
      });
    }
  );

  test("pan/tilt actions carry their own timestamp", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const move = { actionType: "end", position: { x: 1, y: 2 } };
    client.station("S").camera("stbd_brow_4k").panTilt(move);

    await h.connected;
    const { args } = await h.gotCmd;
    expect(args[0].camera).toBe("stbd_brow_4k");
    expect(args[0].action).toEqual({
      name: "PANTILT",
      value: move,
      timestamp: expect.any(String),
    });
  });

  test("startPanTilt keeps the station connection pinned until end() sends the final stop", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const station = client.station("P");
    const releaseStation = station.acquire();
    await stationConnected(station);

    const firstEmit = expectEmitFn("newCameraCommand");
    const secondEmit = expectEmitFn("newCameraCommand");

    vi.useFakeTimers();
    try {
      const drive = station.camera("cam-1").startPanTilt({
        actionType: "start",
        position: { x: 100, y: 200 },
      });
      drive.update({
        actionType: "move",
        position: { x: 145, y: 175 },
        distance: 51,
        angle: { radian: 0.5, degree: 28.6 },
      });

      // Releasing the caller's station reference mid-gesture must not drop the
      // connection before end() transmits the stop command.
      releaseStation();
      drive.end();
      drive.end();

      const startMsg = await firstEmit;
      expect(startMsg.args[0].action.value).toEqual({
        actionType: "start",
        position: { x: 100, y: 200 },
      });

      const endMsg = await secondEmit;
      expect(endMsg.args[0].action.value).toEqual({
        actionType: "end",
        position: { x: 145, y: 175 },
      });

      let extraSent = false;
      expectEmitFn("newCameraCommand").then(() => {
        extraSent = true;
      });
      await vi.advanceTimersByTimeAsync(500);
      expect(extraSent).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("startPanTilt re-sends hold-still and updated moves on its keepalive cadence until cancel() releases the connection", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const station = client.station("P");
    const releaseStation = station.acquire();
    await stationConnected(station);

    vi.useFakeTimers();
    try {
      const startMove = {
        actionType: "start",
        position: { x: 100, y: 200 },
        distance: 15,
      };
      const initialEmit = expectEmitFn("newCameraCommand");
      const drive = station.camera("cam-1").startPanTilt(startMove);
      const initialMsg = await initialEmit;
      expect(initialMsg.namespace).toBe("/port");
      expect(initialMsg.args[0]).toEqual({
        eventId: expect.any(String),
        timestamp: expect.any(String),
        camera: "cam-1",
        command: "COVP",
        action: {
          name: "PANTILT",
          value: startMove,
          timestamp: expect.any(String),
        },
      });

      // Before any update(), each keepalive tick re-sends the start move
      // rewritten as a distance-0 hold-still move.
      const holdTick1Emit = expectEmitFn("newCameraCommand");
      await vi.advanceTimersByTimeAsync(100);
      const holdTick1 = await holdTick1Emit;
      expect(holdTick1.args[0].action.value).toEqual({
        position: { x: 100, y: 200 },
        distance: 0,
        actionType: "move",
      });

      const holdTick2Emit = expectEmitFn("newCameraCommand");
      await vi.advanceTimersByTimeAsync(100);
      const holdTick2 = await holdTick2Emit;
      expect(holdTick2.args[0].action.value).toEqual({
        position: { x: 100, y: 200 },
        distance: 0,
        actionType: "move",
      });

      // After update(nextMove), subsequent keepalive ticks re-send nextMove.
      const nextMove = {
        actionType: "move",
        position: { x: 145, y: 175 },
        distance: 51,
        angle: { radian: 0.5, degree: 28.6 },
      };
      drive.update(nextMove);

      const moveTick1Emit = expectEmitFn("newCameraCommand");
      await vi.advanceTimersByTimeAsync(100);
      const moveTick1 = await moveTick1Emit;
      expect(moveTick1.args[0].action.value).toEqual(nextMove);

      const moveTick2Emit = expectEmitFn("newCameraCommand");
      await vi.advanceTimersByTimeAsync(100);
      const moveTick2 = await moveTick2Emit;
      expect(moveTick2.args[0].action.value).toEqual(nextMove);

      // Release the station's outer pin so only the active drive keeps /port open.
      releaseStation();

      let postCancelCommandSent = false;
      expectEmitFn("newCameraCommand").then(() => {
        postCancelCommandSent = true;
      });
      const goodbyeEmit = expectEmitFn("disconnectEvent");

      // cancel() stops keepalives and releases the pinned connection without
      // emitting a final "end" move, and subsequent calls are no-ops.
      drive.cancel();
      drive.cancel();
      drive.update({ actionType: "move", position: { x: 0, y: 0 }, distance: 5 });
      drive.end();

      const goodbye = await goodbyeEmit;
      expect(goodbye.namespace).toBe("/port");
      expect(goodbye.args[0]).toEqual({ client: "port" });

      await vi.advanceTimersByTimeAsync(500);
      expect(postCancelCommandSent).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("startPanTilt end() forwards an explicit final move or synthesizes a positionless end when needed", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const station = client.station("S");
    station.acquire();
    await stationConnected(station);

    const cam = station.camera("cam-1");

    const start1 = expectEmitFn("newCameraCommand");
    const end1 = expectEmitFn("newCameraCommand");
    const driveWithExplicitEnd = cam.startPanTilt({
      actionType: "start",
      position: { x: 10, y: 20 },
    });
    const explicitFinal = {
      actionType: "end",
      position: { x: 30, y: 40 },
    };
    driveWithExplicitEnd.end(explicitFinal);
    await start1;
    expect((await end1).args[0].action.value).toEqual(explicitFinal);

    const start2 = expectEmitFn("newCameraCommand");
    const end2 = expectEmitFn("newCameraCommand");
    const driveWithoutPosition = cam.startPanTilt({ actionType: "start" });
    driveWithoutPosition.end();
    await start2;
    expect((await end2).args[0].action.value).toEqual({ actionType: "end" });
  });

  test("takeRoute sends the router input/output pair", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    client.station("PL").takeRoute("input3", "output7", { activeCamera: "pilot_cam" });

    await h.connected;
    const { args } = await h.gotCmd;
    expect(args[0].camera).toBe("pilot_cam");
    expect(args[0].action).toEqual({
      name: "RTR",
      value: { input: "input3", output: "output7" },
    });
  });

  test("commands settle with the receipt matching their eventId", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd1 = expectEmit("newCameraCommand");
      h.gotCmd2 = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    // Keep the connection pinned so the transient status subscription in
    // stationConnected() isn't the last reference when it unsubscribes.
    station.acquire();
    await stationConnected(station);

    const first = station.camera(null).setIso("100");
    const second = station.camera(null).setIso("400");
    // payload and eventId are available synchronously on the promise.
    expect(first.eventId).toBe(first.payload.eventId);
    expect(second.payload.action).toEqual({ name: "ISO", value: "400" });
    await h.gotCmd1;
    await h.gotCmd2;

    // Acknowledge in reverse order to prove correlation is by eventId.
    emitTo(h, "/port", "newCameraCommand", {
      eventId: second.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, "/port", "newCameraCommand", {
      eventId: first.eventId,
      receipt: { command: "COVP", status: "ERR" },
    });

    await expect(second).resolves.toMatchObject({
      kind: "setIso",
      value: "400",
      isOk: true,
    });
    await expect(first).rejects.toThrow(CommandFailedError);
    await expect(first).rejects.toMatchObject({
      result: { kind: "setIso", value: "100", isOk: false },
    });
  });

  test("onCommandResult delivers each settled command exactly once", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const results: any[] = [];
    station.onCommandResult((result) => results.push(result));

    const cmd = station.camera("port_brow_4k").setIso("400");
    await h.gotCmd;

    emitTo(h, "/port", "newCameraCommand", {
      eventId: cmd.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toMatchObject({
      kind: "setIso",
      value: "400",
      isOk: true,
      eventId: cmd.eventId,
    });

    // A duplicate (now unmatched) receipt produces nothing further.
    emitTo(h, "/port", "newCameraCommand", {
      eventId: cmd.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(results).toHaveLength(1);
  });

  test("failed receipts report isOk false without unhandled rejections", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const results: any[] = [];
    station.onCommandResult((result) => results.push(result));

    // Deliberately not awaited: the library pre-observes the rejection, so a
    // BUSY receipt for a fire-and-forget command must not fail this test run
    // with an unhandled rejection.
    const cmd = station.camera(null).setShutter("1/60");
    await h.gotCmd;

    emitTo(h, "/port", "newCameraCommand", {
      eventId: cmd.eventId,
      receipt: { command: "COVP", status: "BUSY" },
    });
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toMatchObject({ kind: "setShutter", isOk: false });
  });

  test("kinds identify the issuing method; the escape hatch carries null", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd1 = expectEmit("newCameraCommand");
      h.gotCmd2 = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const unsubscribed: any[] = [];
    const stop = station.onCommandResult((result) => unsubscribed.push(result));
    const delivered: any[] = [];
    station.onCommandResult((result) => delivered.push(result));
    stop();

    const select = station.selectCamera("c2");
    const generic = station.send({ action: { name: "QCV", value: null } });
    await h.gotCmd1;
    await h.gotCmd2;

    emitTo(h, "/port", "newCameraCommand", {
      eventId: select.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, "/port", "newCameraCommand", {
      eventId: generic.eventId,
      receipt: { command: "COVP", status: "OK" },
    });

    await vi.waitFor(() => expect(delivered).toHaveLength(2));
    expect(delivered.map((result) => result.kind)).toEqual([
      "selectCamera",
      null,
    ]);
    // The callback that unsubscribed before the sends received nothing.
    expect(unsubscribed).toHaveLength(0);
  });

  test("onCommandResult skips callbacks when shouldDeliver returns false", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    const h = createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const filteredCb = vi.fn();
    const unfilteredCb = vi.fn();
    station.onCommandResult(
      filteredCb,
      (result) => result.kind === "setIso"
    );
    station.onCommandResult(unfilteredCb);

    const focusEmit = expectEmitFn("newCameraCommand");
    const focusCmd = station.camera("cam-1").focus(FOCUS_CONTROLS.NEAR_ONE_STOP);
    await focusEmit;

    const isoEmit = expectEmitFn("newCameraCommand");
    const isoCmd = station.camera("cam-1").setIso("400");
    await isoEmit;

    emitTo(h, "/port", "newCameraCommand", {
      eventId: focusCmd.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, "/port", "newCameraCommand", {
      eventId: isoCmd.eventId,
      receipt: { command: "COVP", status: "OK" },
    });

    await vi.waitFor(() => expect(unfilteredCb).toHaveBeenCalledTimes(2));
    expect(filteredCb).toHaveBeenCalledTimes(1);
    expect(filteredCb.mock.calls[0][0]).toMatchObject({
      kind: "setIso",
      value: "400",
      eventId: isoCmd.eventId,
    });
  });

  test("onCommandResult isolates subscriber exceptions so later subscribers still run", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const healthyResults: CommandResult[] = [];
    station.onCommandResult(() => {
      throw new Error("subscriber callback failure");
    });
    station.onCommandResult(
      () => {
        healthyResults.push({} as CommandResult);
      },
      () => {
        throw new Error("shouldDeliver predicate failure");
      }
    );
    station.onCommandResult((result) => {
      healthyResults.push(result);
    });

    const cmd = station.camera("cam-1").setIso("200");
    await h.gotCmd;

    emitTo(h, "/port", "newCameraCommand", {
      eventId: cmd.eventId,
      receipt: { command: "COVP", status: "OK" },
    });

    await expect(cmd).resolves.toMatchObject({ kind: "setIso", value: "200" });
    expect(healthyResults).toHaveLength(1);
    expect(healthyResults[0]).toMatchObject({
      kind: "setIso",
      value: "200",
      eventId: cmd.eventId,
    });
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  test("pending-ack overflow evicts high-rate drive commands before meaningful station commands", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");
    station.acquire();
    await stationConnected(station);

    const results: CommandResult[] = [];
    station.onCommandResult((result) => results.push(result));

    // Issue meaningful station commands first, then overflow the pending table
    // with a burst of unacknowledged panTilt, focus, and zoom commands.
    const selectCmd = station.selectCamera("cam-2", { activeCamera: "cam-1" });
    const recordCmd = station.record("cam-2", { previousCamera: "cam-1" });

    const cam = station.camera("cam-1");
    const panTilts: SentCommand[] = [];
    const focuses: SentCommand[] = [];
    const zooms: SentCommand[] = [];
    for (let i = 0; i < 60; i++) {
      panTilts.push(cam.panTilt({ actionType: "move", distance: i }));
    }
    for (let i = 0; i < 60; i++) {
      focuses.push(cam.focus(FOCUS_CONTROLS.NEAR_ONE_STOP));
    }
    for (let i = 0; i < 260; i++) {
      zooms.push(cam.zoom(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 2));
    }

    // Oldest high-rate commands across panTilt, focus, and zoom were evicted.
    for (const evictedCmd of [panTilts[0], focuses[0], zooms[0]]) {
      emitTo(h, "/port", "newCameraCommand", {
        eventId: evictedCmd.eventId,
        receipt: { command: "COVP", status: "OK" },
      });
    }

    // The earlier selectCamera and record commands — plus recent drives within
    // the cap — remain tracked and settle when acknowledged.
    const latestZoom = zooms[zooms.length - 1];
    for (const retainedCmd of [selectCmd, recordCmd, latestZoom]) {
      emitTo(h, "/port", "newCameraCommand", {
        eventId: retainedCmd.eventId,
        receipt: { command: "COVP", status: "OK" },
      });
    }

    await expect(selectCmd).resolves.toMatchObject({
      kind: "selectCamera",
      value: "cam-2",
    });
    await expect(recordCmd).resolves.toMatchObject({
      kind: "record",
      value: "cam-2",
    });
    await expect(latestZoom).resolves.toMatchObject({
      kind: "zoom",
      value: "TC:2",
    });

    expect(results.map((r) => r.eventId)).toEqual([
      selectCmd.eventId,
      recordCmd.eventId,
      latestZoom.eventId,
    ]);

    // When no high-rate commands remain, overflow falls back to FIFO eviction.
    const isoBatch: SentCommand[] = [];
    for (let i = 0; i < 260; i++) {
      isoBatch.push(cam.setIso(`${i}`));
    }
    emitTo(h, "/port", "newCameraCommand", {
      eventId: isoBatch[0].eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    const latestIso = isoBatch[isoBatch.length - 1];
    emitTo(h, "/port", "newCameraCommand", {
      eventId: latestIso.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    await expect(latestIso).resolves.toMatchObject({
      kind: "setIso",
      value: "259",
    });
    expect(results[results.length - 1].eventId).toBe(latestIso.eventId);
    expect(results.some((r) => r.eventId === isoBatch[0].eventId)).toBe(false);
  });
});

describe("station subscriptions", () => {
  test("heartbeats fan out to every subscriber and unsubscribe individually", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const first: any[] = [];
    const second: any[] = [];
    const unsubFirst = station.onCamHeartbeat((msg) => first.push(msg));
    station.onCamHeartbeat((msg) => second.push(msg));

    await stationConnected(station);

    emitTo(h, "/port", "CamHeartbeat", { camera: "port_brow_4k" });
    await vi.waitFor(() => expect(second).toHaveLength(1));
    expect(first).toHaveLength(1);

    unsubFirst();
    emitTo(h, "/port", "CamHeartbeat", { camera: "port_sci_4k" });
    await vi.waitFor(() => expect(second).toHaveLength(2));
    expect(first).toHaveLength(1);
  });

  test("messages on one station's namespace do not reach another's", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const port = client.station("P");
    const stbd = client.station("S");

    const portSeen: any[] = [];
    const stbdSeen: any[] = [];
    port.onCamHeartbeat((msg) => portSeen.push(msg));
    stbd.onCamHeartbeat((msg) => stbdSeen.push(msg));

    await stationConnected(port);
    await stationConnected(stbd);

    emitTo(h, "/stbd", "CamHeartbeat", { camera: "stbd_brow_4k" });
    await vi.waitFor(() => expect(stbdSeen).toHaveLength(1));
    expect(portSeen).toHaveLength(0);
  });

  test("heartbeat flags are delivered as booleans", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const camSeen: any[] = [];
    const recSeen: any[] = [];
    station.onCamHeartbeat((msg) => camSeen.push(msg));
    station.onRecorderHeartbeat((msg) => recSeen.push(msg));

    await stationConnected(station);

    emitTo(h, "/port", "CamHeartbeat", {
      camera: "port_brow_4k",
      pantilt: "y",
      camctrl: "n",
    });
    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRVP",
      camera: "Port Brow",
      recording: "true",
      filename: "clip_0001.mov",
    });
    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRPL",
      port_camera: "Port Brow",
      stbd_camera: "Stbd Brow",
      port_recording: "true",
      stbd_recording: "false",
      filename: "none",
      processing_complete: "false",
    });

    await vi.waitFor(() => expect(recSeen).toHaveLength(2));
    expect(camSeen[0]).toMatchObject({
      camera: "port_brow_4k",
      hasPanTilt: true,
      isControllable: false,
    });
    expect(recSeen[0]).toMatchObject({ isRecording: true });
    expect(recSeen[1]).toMatchObject({
      isPortRecording: true,
      isStbdRecording: false,
      isProcessingComplete: false,
    });
  });

  test("onRecordingStarted fires once per new clip", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const clips: string[] = [];
    station.onRecordingStarted((camera) => clips.push(camera));

    await stationConnected(station);

    const beat = (camera: string, recording: string, filename: string) =>
      emitTo(h, "/port", "RecorderHeartbeat", {
        command: "SRVP",
        camera,
        recording,
        filename,
      });

    // First heartbeat only establishes the baseline, even mid-recording.
    beat("Port Brow", "true", "clip_0001.mov");
    // Same clip continuing: no event.
    beat("Port Brow", "true", "clip_0001.mov");
    // New filename while recording: one event.
    beat("Port Brow", "true", "clip_0002.mov");
    // Recorder goes idle: no event.
    beat("Port Brow", "false", "none");
    // A new clip after idle fires again.
    beat("Sci Cam", "true", "clip_0003.mov");
    // The pilot-shaped heartbeat never fires.
    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRPL",
      port_camera: "Port Brow",
      stbd_camera: "Stbd Brow",
      port_recording: "true",
      stbd_recording: "false",
      filename: "none",
      processing_complete: "false",
    });

    await vi.waitFor(() => expect(clips).toHaveLength(2));
    expect(clips).toEqual(["Port Brow", "Sci Cam"]);
  });

  test("onRecordingStarted fires on the first heartbeat when record() was already issued", async () => {
    const h = createSocketIoHarness();
    const client = makeClient();
    const station = client.station("P");

    const clips: string[] = [];
    station.onRecordingStarted((camera) => clips.push(camera));
    await stationConnected(station);

    station.record("cam-1");
    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRVP",
      camera: "Cam 1",
      recording: "true",
      filename: "clip_0100.mov",
    });

    await vi.waitFor(() => expect(clips).toEqual(["Cam 1"]));
  });

  test("onRecordingStarted fires on the target station's first heartbeat after a pilot-delegated record()", async () => {
    const h = createSocketIoHarness();
    const client = makeClient();
    const pilot = client.station("PL");
    const port = client.station("P");

    pilot.acquire();
    const clips: string[] = [];
    port.onRecordingStarted((camera) => clips.push(camera));
    await stationConnected(pilot);
    await stationConnected(port);

    pilot.record("cam-1", { as: "P" });
    emitTo(h, "/port", "RecorderHeartbeat", {
      command: "SRVP",
      camera: "Cam 1",
      recording: "true",
      filename: "clip_0100.mov",
    });

    await vi.waitFor(() => expect(clips).toEqual(["Cam 1"]));
  });

  test("onRecordingStarted detects clips across multi-heartbeat transitions", async () => {
    const h = createSocketIoHarness();
    const client = makeClient();
    const station = client.station("P");

    const clips: string[] = [];
    station.onRecordingStarted((camera) => clips.push(camera));
    await stationConnected(station);

    const beat = (camera: string, recording: string, filename: string) =>
      emitTo(h, "/port", "RecorderHeartbeat", {
        command: "SRVP",
        camera,
        recording,
        filename,
      });

    // Baseline idle state.
    beat("Cam 1", "false", "none");
    // Filename updates a beat before recording flips true.
    beat("Cam 1", "false", "clip_0101.mov");
    beat("Cam 1", "true", "clip_0101.mov");
    await vi.waitFor(() => expect(clips).toEqual(["Cam 1"]));

    // Filename updates a beat before camera switches.
    beat("Cam 1", "true", "clip_0102.mov");
    beat("Cam 2", "true", "clip_0102.mov");
    await vi.waitFor(() => expect(clips).toEqual(["Cam 1", "Cam 1", "Cam 2"]));
  });

  test("null sentinels normalize to null; fault strings raise hasFault", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const camSeen: any[] = [];
    station.onCamHeartbeat((msg) => camSeen.push(msg));

    await stationConnected(station);

    emitTo(h, "/port", "CamHeartbeat", {
      camera: "port_brow_4k",
      iso: "NULL_PORT_ISO",
      shutter: "null",
      iris: "F2.8",
      exposure: "AUTO",
      focus_mode: "MF",
    });
    emitTo(h, "/port", "CamHeartbeat", {
      camera: "port_brow_4k",
      iso: "100",
      focus_mode: "Driver Recv Socket timed out!",
      exposure: "ERR",
    });

    await vi.waitFor(() => expect(camSeen).toHaveLength(2));
    expect(camSeen[0]).toMatchObject({
      iso: null,
      shutter: null,
      iris: "F2.8",
      exposure: "AUTO",
      focus_mode: "MF",
      hasFault: false,
    });
    // A missing-because-absent setting is not a fault; a driver error is.
    expect(camSeen[1]).toMatchObject({
      iso: "100",
      focus_mode: null,
      exposure: null,
      hasFault: true,
    });
    // Pilot-only fields stay absent on observer heartbeats.
    expect("white_balance" in camSeen[0]).toBe(false);
    expect("capture_interval" in camSeen[0]).toBe(false);
    expect("white_balance" in camSeen[0].faults).toBe(false);
    expect("capture_interval" in camSeen[0].faults).toBe(false);
  });

  test("pilot heartbeat normalizes white_balance and capture_interval sentinels and faults", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const pilot = client.station("PL");

    const seen: any[] = [];
    pilot.onCamHeartbeat((msg) => seen.push(msg));
    await stationConnected(pilot);

    emitTo(h, "/pilot", "CamHeartbeat", {
      camera: "cam-1",
      iso: "200",
      shutter: "1/60",
      iris: "2.8",
      exposure: "AUTO",
      focus_mode: "AF",
      white_balance: "NULL_PILOT_WB",
      capture_interval: "20",
    });
    emitTo(h, "/pilot", "CamHeartbeat", {
      camera: "cam-1",
      iso: "200",
      shutter: "1/60",
      iris: "2.8",
      exposure: "AUTO",
      focus_mode: "AF",
      white_balance: "ERR",
      capture_interval: "Driver Recv Socket timed out!",
    });

    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[0]).toMatchObject({
      white_balance: null,
      capture_interval: "20",
      hasFault: false,
      faults: {
        white_balance: false,
        capture_interval: false,
      },
    });
    expect(seen[1]).toMatchObject({
      white_balance: null,
      capture_interval: null,
      hasFault: true,
      faults: {
        white_balance: true,
        capture_interval: true,
      },
    });
  });

  test("camera settings arrive with normalized current values", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const settings: any[] = [];
    station.onCameraSettings((msg) => settings.push(msg));

    await stationConnected(station);

    emitTo(h, "/port", "newCameraCommand", {
      ISO: ["100", "400"],
      SHU: ["1/30"],
      current_settings: {
        iso: "NULL_PORT_ISO",
        shu: "1/30",
        focus_mode: "AF",
        exposure: "null",
      },
    });

    await vi.waitFor(() => expect(settings).toHaveLength(1));
    expect(settings[0]).toMatchObject({
      ISO: ["100", "400"],
      SHU: ["1/30"],
      hasFault: false,
      current_settings: {
        iso: null,
        shu: "1/30",
        focus_mode: "AF",
        exposure: null,
      },
    });

    emitTo(h, "/port", "newCameraCommand", {
      current_settings: {
        iso: "100",
        white_balance: "ERR",
      },
    });
    await vi.waitFor(() => expect(settings).toHaveLength(2));
    expect(settings[1]).toMatchObject({
      hasFault: true,
      current_settings: {
        iso: "100",
        white_balance: null,
      },
    });
  });

  test("splits incoming newCameraCommand messages by shape", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const cameras: any[] = [];
    const inputs: any[] = [];
    const outputs: any[] = [];
    const settings: any[] = [];
    station.onCameraList((msg) => cameras.push(msg));
    station.onRouterInputs((msg) => inputs.push(msg));
    station.onRouterOutputs((msg) => outputs.push(msg));
    station.onCameraSettings((msg) => settings.push(msg));

    await stationConnected(station);

    const cameraArray = [{ camera: "c1", cam_name: "Brow", owner: "port" }];
    const inputArray = [{ label: "Brow", value: "input1" }];
    const outputArray = [{ label: "Port Rec", value: "output1" }];
    const settingsMsg = { ISO: ["100"], current_settings: { iso: "100" } };

    emitTo(h, "/port", "newCameraCommand", { camera_array: cameraArray });
    emitTo(h, "/port", "newCameraCommand", { router_input_array: inputArray });
    emitTo(h, "/port", "newCameraCommand", { router_output_array: outputArray });
    emitTo(h, "/port", "newCameraCommand", settingsMsg);

    await vi.waitFor(() => expect(settings).toHaveLength(1));
    expect(cameras).toEqual([cameraArray]);
    expect(inputs).toEqual([inputArray]);
    expect(outputs).toEqual([outputArray]);
    // Settings arrive normalized: unreported fields become null.
    expect(settings).toEqual([
      {
        ISO: ["100"],
        hasFault: false,
        current_settings: {
          iso: "100",
          shu: null,
          irs: null,
          focus_mode: null,
          exposure: null,
          white_balance: null,
        },
      },
    ]);
  });

  test("the last release sends the historical good-bye for the namespace", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    const h = createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const station = client.station("P");

    const unsubA = station.onCamHeartbeat(() => {});
    const unsubB = station.onCamHeartbeat(() => {});
    await stationConnected(station);

    const goodbye = expectEmitFn("disconnectEvent");
    unsubA();
    unsubB();

    const { namespace, args } = await goodbye;
    expect(namespace).toBe("/port");
    expect(args[0]).toEqual({ client: "port" });
  });

  test("onConnectionStatus replays connected to late subscribers and replays disconnected mid-outage", async () => {
    const rawConnections: any[] = [];
    getInterceptor().on("connection", (connection: any) => {
      rawConnections.push(connection);
    });
    createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const primaryEvents: ConnectionStatusEvent[] = [];
    station.onConnectionStatus((event) => primaryEvents.push(event));
    // A brand-new socket with no lifecycle history yet does not replay before handshake.
    expect(primaryEvents).toEqual([]);

    await vi.waitFor(() =>
      expect(primaryEvents).toEqual([{ status: "connected" }])
    );

    // Late subscriber attaching while already connected receives an immediate replay.
    const lateConnected: ConnectionStatusEvent[] = [];
    const unsubLateConnected = station.onConnectionStatus((event) =>
      lateConnected.push(event)
    );
    expect(lateConnected).toEqual([{ status: "connected" }]);
    unsubLateConnected();

    // Drop the underlying transport so the pooled socket enters an outage.
    rawConnections[0].client.close();
    await vi.waitFor(() =>
      expect(primaryEvents).toEqual([
        { status: "connected" },
        { status: "disconnected" },
      ])
    );

    // A subscriber attaching mid-outage after prior activity receives an immediate disconnected replay.
    const midOutage: ConnectionStatusEvent[] = [];
    station.onConnectionStatus((event) => midOutage.push(event));
    expect(midOutage).toEqual([{ status: "disconnected" }]);
  });

  test("onConnectionStatus reports error when namespace authorization fails", async () => {
    getInterceptor().on("connection", (connection: any) => {
      const io = toSocketIo(connection);
      io.setAuthorizer(() => false);
    });

    const client = makeClient();
    const station = client.station("S");

    const events: ConnectionStatusEvent[] = [];
    station.onConnectionStatus((event) => events.push(event));

    await vi.waitFor(() =>
      expect(events).toContainEqual({ status: "error" })
    );
  });
});

describe("vehicle-wide channels", () => {
  test("nav and sensor heartbeats arrive from the root namespace", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const nav: any[] = [];
    const sensor: any[] = [];
    client.onNavHeartbeat((msg) => nav.push(msg));
    client.onSensorHeartbeat((msg) => sensor.push(msg));

    await h.connected;
    // Give the root-namespace handshake a beat to complete.
    await new Promise((resolve) => setTimeout(resolve, 10));

    emitTo(h, "/", "NavHeartbeat", { alt: 2.5, dep: 1000 });
    emitTo(h, "/", "SensorHeartbeat", { t1: 4.1, t2: 4.2, t3: 4.3 });

    await vi.waitFor(() => expect(nav).toHaveLength(1));
    await vi.waitFor(() => expect(sensor).toHaveLength(1));
    expect(nav[0]).toMatchObject({ alt: 2.5 });
    expect(sensor[0]).toMatchObject({ t2: 4.2 });
  });

  test("releasing the last root-namespace subscription sends its good-bye", async () => {
    let expectEmitFn!: (event: string) => Promise<any>;
    const h = createSocketIoHarness((_h, expectEmit) => {
      expectEmitFn = expectEmit;
    });

    const client = makeClient();
    const unsubscribe = client.onNavHeartbeat(() => {});

    await h.connected;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const goodbye = expectEmitFn("disconnectEvent");
    unsubscribe();

    const { namespace, args } = await goodbye;
    expect(namespace).toBe("/");
    expect(args[0]).toEqual({ client: "" });
  });

  test("system messages arrive from the v1.5 /system namespace", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const seen: any[] = [];
    client.onSystemMessage((msg) => seen.push(msg));

    await h.connected;
    await new Promise((resolve) => setTimeout(resolve, 10));

    emitTo(h, "/system", "SystemMessage", {
      message: "Recorder unreachable",
      level: "CRITICAL",
    });

    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ level: "CRITICAL" });
  });
});

describe("station identity", () => {
  test("station lookups normalize aliases to one instance", () => {
    const client = makeClient();
    expect(client.station("port")).toBe(client.station("P"));
    expect(client.station("/stbd")).toBe(client.station("S"));
    expect(client.station("PL").id).toBe("PL");
  });
});

describe("v1.5 REST actions", () => {
  test("restartEncoder and rebootEncoder POST to the encoded v1.5 encoder endpoints", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({ ok: true, status: 200 } as Response);

    const client = makeClient();

    await expect(client.restartEncoder("enc-1")).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "http://example.invalid/api/v1.5/encoder/enc-1/restart_encoder",
      { method: "POST" }
    );

    await expect(client.rebootEncoder("enc-1")).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "http://example.invalid/api/v1.5/encoder/enc-1/reboot",
      { method: "POST" }
    );

    await expect(client.restartEncoder("enc 1/a")).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "http://example.invalid/api/v1.5/encoder/enc%201%2Fa/restart_encoder",
      { method: "POST" }
    );

    await expect(client.rebootEncoder("enc 1/a")).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "http://example.invalid/api/v1.5/encoder/enc%201%2Fa/reboot",
      { method: "POST" }
    );

    const lazyClient = makeClient({
      endpoints: () => ({
        "1.5": { server: "http://custom.invalid", path: "/v1.5" },
      }),
    });
    await expect(lazyClient.restartEncoder("enc-2")).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      "http://custom.invalid/v1.5/encoder/enc-2/restart_encoder",
      { method: "POST" }
    );
  });

  test("encoder actions reject on non-2xx HTTP responses", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response);

    const client = makeClient();

    await expect(client.restartEncoder("enc-1")).rejects.toThrow(
      "Encoder restart_encoder failed for enc-1: HTTP 404"
    );
    await expect(client.rebootEncoder("enc-1")).rejects.toThrow(
      "Encoder reboot failed for enc-1: HTTP 503"
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  test("encoder actions reject when the v1.5 endpoint is not configured", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = makeClient({
      endpoints: {
        "1": { server: "http://example.invalid", path: "/imaging-server/" },
      },
    });

    await expect(client.restartEncoder("enc-1")).rejects.toThrow(
      "No WS_ENDPOINTS entry for API version 1.5"
    );
    await expect(client.rebootEncoder("enc-1")).rejects.toThrow(
      "No WS_ENDPOINTS entry for API version 1.5"
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("restartServer issues a no-cors GET to the current host's restart endpoint", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({
        ok: false,
        status: 0,
        type: "opaque",
      } as Response);

    const client = makeClient();

    await expect(client.restartServer()).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://${globalThis.location.hostname}/restart`,
      { method: "GET", mode: "no-cors" }
    );
  });
});
