/**
 * Library-in-isolation tests: the ImagingClient talking to a mock server at
 * the WebSocket layer, with no React or Redux involved.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { createSocketIoHarness } from "../../../tests/socket.io-harness";
import type { SocketIoHarness } from "../../../tests/socket.io-harness";
import { getInterceptor } from "../../../tests/ws-interceptor";
import {
  COMMAND_KINDS,
  CommandFailedError,
  EXPOSURE_MODES,
  FOCUS_CONTROLS,
  FOCUS_MODES,
  STATIONS,
  WHITE_BALANCE_MODES,
  ZOOM_CONTROLS,
  createImagingClient,
} from "./index";
import type {
  ImagingClient,
  SentCommand,
  Station,
  StationId,
} from "./index";
import {
  ACTIONS,
  EVENTS,
  NAMESPACE_PILOT,
  NAMESPACE_PORT,
  NAMESPACE_ROOT,
  NAMESPACE_STARBOARD,
  NAMESPACE_SYSTEM,
  WHITE_BALANCE_ONE_PUSH_TRIGGER,
  WS_SERVER_NAMESPACE_PORT,
  WS_SERVER_NAMESPACE_STARBOARD,
  buildCameraCommand,
  normalizeStationId,
} from "./protocol";

const SOCKET_USER_SCENARIOS: Array<{
  name: string;
  stationId: StationId;
  namespace: string;
  cameraCommand: string;
}> = [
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

function emitTo(
  h: SocketIoHarness,
  namespace: string,
  event: string,
  ...args: any[]
) {
  h.emit({ event, namespace } as any, ...args);
}

function stationConnected(station: Station): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = station.onConnectionStatus(({ status }) => {
      if (status === "connected") {
        queueMicrotask(() => {
          unsubscribe();
          resolve();
        });
      }
    });
  });
}

// Sockets that outlive their test keep the shared Engine.IO transport open,
// so the next test's harness would never observe a fresh connection. Tear
// every client down after each test.
const liveClients: ImagingClient[] = [];

function makeClient(opts?: Parameters<typeof createImagingClient>[0]): ImagingClient {
  const client = createImagingClient(opts);
  liveClients.push(client);
  return client;
}

function captureCommands() {
  const sent: any[] = [];
  const h = createSocketIoHarness((_h, expectEmit) => {
    const arm = () => {
      expectEmit(EVENTS.newCameraCommand).then(({ args }) => {
        sent.push(args[0]);
        arm();
      });
    };
    for (let i = 0; i < 8; i++) {
      arm();
    }
  });
  return { h, sent };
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
    expect(namespace).toBe(NAMESPACE_PILOT);
    expect(args[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: "stbd_brow_4k", // the previous camera overrides the context
      // Delegation swaps the command prefix to the target station's, even
      // though the message still travels over the pilot's namespace.
      command: "COVS",
      action: { name: "REC", value: "stbd_sci_4k" },
      oldCamera: "stbd_brow_4k",
      observerSideOverride: WS_SERVER_NAMESPACE_STARBOARD,
    });
  });

  test("delegated record omits oldCamera and clears camera even when pilot has an active camera", async () => {
    const { h, sent } = captureCommands();
    const client = makeClient();
    const pilot = client.station(STATIONS.PILOT);
    const port = client.station(STATIONS.PORT);

    const pilotBeats: any[] = [];
    pilot.onCamHeartbeat((msg) => pilotBeats.push(msg));
    await stationConnected(pilot);

    emitTo(h, NAMESPACE_PILOT, EVENTS.camHeartbeat, { camera: "pilot_cam" });
    await vi.waitFor(() => expect(pilotBeats).toHaveLength(1));

    const portClips: string[] = [];
    port.onRecordingStarted((cam) => portClips.push(cam));
    await stationConnected(port);

    pilot.record("port_sci_4k", { as: STATIONS.PORT });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      eventId: expect.any(String),
      timestamp: expect.any(String),
      camera: null,
      command: "COVP",
      action: { name: ACTIONS.recordSource, value: "port_sci_4k" },
      observerSideOverride: WS_SERVER_NAMESPACE_PORT,
    });
    expect("oldCamera" in sent[0]).toBe(false);

    // Delegated record also bumps the target observer station's record
    // generation so its first RecorderHeartbeat fires onRecordingStarted.
    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
      command: "SRVP",
      camera: "port_sci_4k",
      recording: "true",
      filename: "clip_0200.mov",
    });
    await vi.waitFor(() => expect(portClips).toEqual(["port_sci_4k"]));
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

    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
      command: "SRVP",
      camera: "Port Brow",
      recording: "true",
      filename: "clip_0001.mov",
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

  test("takeRoute sends the router input/output pair", async () => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });

    const client = makeClient();
    client.station(STATIONS.PILOT).takeRoute("input3", "output7");

    await h.connected;
    const { args } = await h.gotCmd;
    expect(args[0].camera).toBe(null);
    expect(args[0].action).toEqual({
      name: ACTIONS.router,
      value: { input: "input3", output: "output7" },
    });
  });

  test.each<
    [string, (s: Station) => SentCommand, { name: string; value: unknown }]
  >([
    [
      "setIso",
      (s) => s.camera("cam-1").setIso("400"),
      { name: ACTIONS.iso, value: "400" },
    ],
    [
      "setShutter",
      (s) => s.camera("cam-1").setShutter("1/120"),
      { name: ACTIONS.shutter, value: "1/120" },
    ],
    [
      "setIris",
      (s) => s.camera("cam-1").setIris("F2.8"),
      { name: ACTIONS.iris, value: "F2.8" },
    ],
    [
      "setExposureMode",
      (s) => s.camera("cam-1").setExposureMode(EXPOSURE_MODES.MANUAL),
      { name: ACTIONS.exposureMode, value: EXPOSURE_MODES.MANUAL },
    ],
    [
      "setFocusMode",
      (s) => s.camera("cam-1").setFocusMode(FOCUS_MODES.MANUAL),
      { name: ACTIONS.focusMode, value: FOCUS_MODES.MANUAL },
    ],
    [
      "setWhiteBalance",
      (s) => s.camera("cam-1").setWhiteBalance(WHITE_BALANCE_MODES.AUTO),
      { name: ACTIONS.whiteBalance, value: WHITE_BALANCE_MODES.AUTO },
    ],
    [
      "triggerOnePushWhiteBalance",
      (s) => s.camera("cam-1").triggerOnePushWhiteBalance(),
      { name: ACTIONS.whiteBalance, value: WHITE_BALANCE_ONE_PUSH_TRIGGER },
    ],
    [
      "focus",
      (s) => s.camera("cam-1").focus(FOCUS_CONTROLS.NEAR_ONE_STOP),
      { name: ACTIONS.focusControl, value: FOCUS_CONTROLS.NEAR_ONE_STOP },
    ],
    [
      "zoom one-stop ignores speed",
      (s) => s.camera("cam-1").zoom(ZOOM_CONTROLS.TELEPHOTO_ONE_STOP, 3),
      { name: ACTIONS.zoomControl, value: ZOOM_CONTROLS.TELEPHOTO_ONE_STOP },
    ],
    [
      "zoom continuous with speed",
      (s) => s.camera("cam-1").zoom(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 3),
      { name: ACTIONS.zoomControl, value: "TC:3" },
    ],
    [
      "zoom continuous without speed",
      (s) => s.camera("cam-1").zoom(ZOOM_CONTROLS.WIDE_CONTINUOUS),
      { name: ACTIONS.zoomControl, value: "WC" },
    ],
    [
      "captureStill default",
      (s) => s.camera("cam-1").captureStill(),
      {
        name: ACTIONS.stillImageCapture,
        value: { interval: 0, imgTransferChecked: false },
      },
    ],
    [
      "captureStill transferImage",
      (s) => s.camera("cam-1").captureStill({ transferImage: true }),
      {
        name: ACTIONS.stillImageCapture,
        value: { interval: 0, imgTransferChecked: true },
      },
    ],
    [
      "setCaptureInterval 20",
      (s) => s.camera("cam-1").setCaptureInterval("20"),
      { name: ACTIONS.stillImageCapture, value: "20" },
    ],
    [
      "setCaptureInterval 0",
      (s) => s.camera("cam-1").setCaptureInterval("0"),
      { name: ACTIONS.stillImageCapture, value: "0" },
    ],
    [
      "requestCameraSettings",
      (s) => s.requestCameraSettings("cam-1"),
      { name: ACTIONS.videoSource, value: "cam-1" },
    ],
  ])("encodes wire payload for %s", async (_label, invoke, expectedAction) => {
    const h = createSocketIoHarness((h, expectEmit) => {
      h.gotCmd = expectEmit("newCameraCommand");
    });
    const cmd = invoke(makeClient().station(STATIONS.PORT));
    await h.connected;
    const { namespace, args } = await h.gotCmd;
    expect(namespace).toBe(NAMESPACE_PORT);
    expect(cmd.payload).toEqual(args[0]);
    expect(args[0]).toMatchObject({
      camera: "cam-1",
      command: "COVP",
      action: expectedAction,
    });
  });

  test("tracks latestActiveCamera across CamHeartbeat, selectCamera OK, takeRoute, and stopRecording", async () => {
    const { h, sent } = captureCommands();
    const client = makeClient();
    const pilot = client.station(STATIONS.PILOT);
    const beats: any[] = [];
    pilot.onCamHeartbeat((msg) => beats.push(msg));
    await stationConnected(pilot);

    emitTo(h, NAMESPACE_PILOT, EVENTS.camHeartbeat, { camera: "cam-1" });
    await vi.waitFor(() => expect(beats).toHaveLength(1));

    const select = pilot.selectCamera("cam-2");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      camera: "cam-1",
      command: "COPL",
      action: { name: ACTIONS.videoSource, value: "cam-2" },
    });

    emitTo(h, NAMESPACE_PILOT, EVENTS.newCameraCommand, {
      eventId: select.eventId,
      receipt: { command: "COPL", status: "OK" },
    });
    await select;

    pilot.takeRoute("in1", "out1");
    pilot.stopRecording();
    pilot.stopRecording({ as: STATIONS.PORT });
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[1]).toMatchObject({
      camera: "cam-2",
      command: "COPL",
      action: { name: ACTIONS.router, value: { input: "in1", output: "out1" } },
    });
    expect(sent[2]).toMatchObject({
      camera: "cam-2",
      command: "COPL",
      action: { name: ACTIONS.recordSource, value: "ST" },
    });
    expect(sent[3]).toMatchObject({
      camera: null,
      command: "COVP",
      observerSideOverride: WS_SERVER_NAMESPACE_PORT,
      action: { name: ACTIONS.recordSource, value: "ST" },
    });

    const port = client.station(STATIONS.PORT);
    port.requestCameraSettings("cam-seed");
    expect(port.stopRecording().payload.camera).toBe("cam-seed");
  });

  test("drive delays focus/zoom STOP and startPanTilt repeats moves until cancel()", async () => {
    const { sent } = captureCommands();
    const station = makeClient().station(STATIONS.PORT);
    station.acquire();
    await stationConnected(station);

    vi.useFakeTimers();
    try {
      const cam = station.camera("cam-1");
      const [focusDrive, zoomDrive] = [cam.drive("focus"), cam.drive("zoom")];
      focusDrive.move(FOCUS_CONTROLS.FAR_CONTINUOUS);
      focusDrive.stop();
      zoomDrive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 4);
      zoomDrive.stop();

      await vi.advanceTimersByTimeAsync(9);
      expect(sent.map((p) => p.action)).toEqual([
        { name: ACTIONS.focusControl, value: FOCUS_CONTROLS.FAR_CONTINUOUS },
        { name: ACTIONS.zoomControl, value: "TC:4" },
      ]);
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.slice(2).map((p) => p.action)).toEqual([
        { name: ACTIONS.focusControl, value: FOCUS_CONTROLS.STOP },
        { name: ACTIONS.zoomControl, value: ZOOM_CONTROLS.STOP },
      ]);

      sent.length = 0;
      const start = { actionType: "start", position: { x: 10, y: 20 }, distance: 15 };
      const moved = { actionType: "move", position: { x: 30, y: 40 }, distance: 42 };
      const hold = { ...start, distance: 0, actionType: "move" };
      const pt = cam.startPanTilt(start);
      await vi.advanceTimersByTimeAsync(200);
      pt.update(moved);
      await vi.advanceTimersByTimeAsync(100);
      pt.cancel();
      pt.cancel();
      await vi.advanceTimersByTimeAsync(300);
      expect(sent.map((p) => p.action.value)).toEqual([start, hold, hold, moved]);
    } finally {
      vi.useRealTimers();
    }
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
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: second.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: select.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

  test("onCommandResult filters via shouldDeliver and isolates throwing subscribers", async () => {
    const h = createSocketIoHarness();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const station = makeClient().station(STATIONS.PORT);
    station.acquire();
    await stationConnected(station);

    const filtered: string[] = [];
    station.onCommandResult(() => {
      throw new Error("boom");
    });
    station.onCommandResult(
      (r) => filtered.push(`${r.kind}:${r.value}`),
      (r) => r.kind === COMMAND_KINDS.SET_ISO,
    );

    const shu = station.camera("cam-1").setShutter("1/60");
    const iso = station.camera("cam-1").setIso("800");
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: shu.eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: iso.eventId,
      receipt: { command: "COVP", status: "OK" },
    });

    await Promise.all([shu, iso]);
    expect(filtered).toEqual(["setIso:800"]);
    expect(errSpy).toHaveBeenCalledTimes(2);
  });

  test("evicts high-rate panTilt moves before selectCamera when pending acks overflow", async () => {
    const h = createSocketIoHarness();
    const station = makeClient().station(STATIONS.PORT);
    station.acquire();
    await stationConnected(station);

    const settledIds: string[] = [];
    station.onCommandResult((r) => settledIds.push(r.eventId));
    const select = station.selectCamera("cam-2");
    const moves = Array.from({ length: 260 }, (_, i) =>
      station.camera("cam-1").panTilt({ actionType: "move", step: i }),
    );

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: moves[0].eventId,
      receipt: { command: "COVP", status: "OK" },
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
      eventId: select.eventId,
      receipt: { command: "COVP", status: "OK" },
    });

    await expect(select).resolves.toMatchObject({
      kind: COMMAND_KINDS.SELECT_CAMERA,
      value: "cam-2",
      isOk: true,
    });
    expect(settledIds).toEqual([select.eventId]);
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

    emitTo(h, NAMESPACE_PORT, EVENTS.camHeartbeat, { camera: "port_brow_4k" });
    await vi.waitFor(() => expect(second).toHaveLength(1));
    expect(first).toHaveLength(1);

    unsubFirst();
    emitTo(h, NAMESPACE_PORT, EVENTS.camHeartbeat, { camera: "port_sci_4k" });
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

    emitTo(h, NAMESPACE_STARBOARD, EVENTS.camHeartbeat, { camera: "stbd_brow_4k" });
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

    emitTo(h, NAMESPACE_PORT, EVENTS.camHeartbeat, {
      camera: "port_brow_4k",
      pantilt: "y",
      camctrl: "n",
      owner: "pilot",
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
      command: "SRVP",
      camera: "Port Brow",
      recording: "true",
      filename: "clip_0001.mov",
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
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
      owner: STATIONS.PILOT,
    });
    expect(recSeen[0]).toMatchObject({
      isRecording: true,
      filename: "clip_0001.mov",
    });
    expect(recSeen[1]).toMatchObject({
      isPortRecording: true,
      isStbdRecording: false,
      isProcessingComplete: false,
      filename: null,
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
      emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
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
    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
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
    emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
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
      emitTo(h, NAMESPACE_PORT, EVENTS.recorderHeartbeat, {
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

    emitTo(h, NAMESPACE_PORT, EVENTS.camHeartbeat, {
      camera: "port_brow_4k",
      owner: "none",
      iso: "NULL_PORT_ISO",
      shutter: "null",
      iris: "F2.8",
      exposure: "AUTO",
      focus_mode: "MF",
    });
    emitTo(h, NAMESPACE_PORT, EVENTS.camHeartbeat, {
      camera: "port_brow_4k",
      owner: "stbd",
      iso: "100",
      focus_mode: "Driver Recv Socket timed out!",
      exposure: "ERR",
    });

    await vi.waitFor(() => expect(camSeen).toHaveLength(2));
    expect(camSeen[0]).toMatchObject({
      owner: null,
      iso: null,
      shutter: null,
      iris: "F2.8",
      exposure: "AUTO",
      focus_mode: "MF",
      hasFault: false,
    });
    // A missing-because-absent setting is not a fault; a driver error is.
    expect(camSeen[1]).toMatchObject({
      owner: STATIONS.STARBOARD,
      iso: "100",
      focus_mode: null,
      exposure: null,
      hasFault: true,
    });
  });

  test("camera settings arrive with normalized current values", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const station = client.station("P");

    const settings: any[] = [];
    station.onCameraSettings((msg) => settings.push(msg));

    await stationConnected(station);

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, {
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

    const cameraArray = [
      { camera: "c1", cam_name: "Brow", owner: "port" },
      { camera: "c2", cam_name: "Sci", owner: "none" },
      { camera: "c3", cam_name: "Stbd", owner: "stbd" },
      { camera: "c4", cam_name: "Pilot", owner: "pilot" },
    ];
    const inputArray = [{ label: "Brow", value: "input1" }];
    const outputArray = [{ label: "Port Rec", value: "output1" }];
    const settingsMsg = { ISO: ["100"], current_settings: { iso: "100" } };

    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, { camera_array: cameraArray });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, { router_input_array: inputArray });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, { router_output_array: outputArray });
    emitTo(h, NAMESPACE_PORT, EVENTS.newCameraCommand, settingsMsg);

    await vi.waitFor(() => expect(settings).toHaveLength(1));
    expect(cameras).toEqual([[
      { camera: "c1", cam_name: "Brow", owner: STATIONS.PORT },
      { camera: "c2", cam_name: "Sci", owner: null },
      { camera: "c3", cam_name: "Stbd", owner: STATIONS.STARBOARD },
      { camera: "c4", cam_name: "Pilot", owner: STATIONS.PILOT },
    ]]);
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
    expect(namespace).toBe(NAMESPACE_PORT);
    expect(args[0]).toEqual({ client: WS_SERVER_NAMESPACE_PORT });
  });

  test("onConnectionStatus replays connected and mid-outage disconnected to late subscribers", async () => {
    let wsClient!: { close(): void };
    getInterceptor().on("connection", (conn) => { wsClient = conn.client; });
    createSocketIoHarness();

    const station = makeClient().station(STATIONS.PORT);
    const live: string[] = [];
    station.onConnectionStatus(({ status }) => live.push(status));
    expect(live).toEqual([]);
    await vi.waitFor(() => expect(live).toEqual(["connected"]));

    const lateConnected: string[] = [];
    station.onConnectionStatus(({ status }) => lateConnected.push(status))();
    expect(lateConnected).toEqual(["connected"]);

    wsClient.close();
    await vi.waitFor(() => expect(live).toEqual(["connected", "disconnected"]));

    const lateOutage: string[] = [];
    station.onConnectionStatus(({ status }) => lateOutage.push(status))();
    expect(lateOutage).toEqual(["disconnected"]);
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

    emitTo(h, NAMESPACE_ROOT, EVENTS.navHeartbeat, { alt: 2.5, dep: 1000 });
    emitTo(h, NAMESPACE_ROOT, EVENTS.sensorHeartbeat, { t1: 4.1, t2: 4.2, t3: 4.3 });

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
    expect(namespace).toBe(NAMESPACE_ROOT);
    expect(args[0]).toEqual({ client: "" });
  });

  test("system messages arrive from the v1.5 /system namespace", async () => {
    const h = createSocketIoHarness();

    const client = makeClient();
    const seen: any[] = [];
    client.onSystemMessage((msg) => seen.push(msg));

    await h.connected;
    await new Promise((resolve) => setTimeout(resolve, 10));

    emitTo(h, NAMESPACE_SYSTEM, EVENTS.systemMessage, {
      message: "Recorder unreachable",
      level: "CRITICAL",
    });

    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ level: "CRITICAL" });
  });
});

describe("station identity", () => {
  test("repeated station lookups return the same instance and reject invalid IDs", () => {
    const client = makeClient();
    expect(client.station(STATIONS.PORT)).toBe(client.station(STATIONS.PORT));
    expect(client.station(STATIONS.STARBOARD)).not.toBe(
      client.station(STATIONS.PORT),
    );
    expect(client.station(STATIONS.PILOT).id).toBe(STATIONS.PILOT);

    expect(() => client.station(null as unknown as StationId)).toThrow();
    expect(() => client.station(undefined as unknown as StationId)).toThrow();
    expect(() =>
      client.station(WS_SERVER_NAMESPACE_PORT as unknown as StationId),
    ).toThrow();
  });
});

describe("v1.5 REST actions", () => {
  test("restartEncoder and rebootEncoder POST to v1.5 endpoints and reject on non-2xx or missing endpoint", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response)
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response);

    const client = makeClient();
    await client.restartEncoder("port/enc 1");
    await client.rebootEncoder("enc-2");
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://example.invalid/api/v1.5/encoder/port%2Fenc%201/restart_encoder",
      { method: "POST" },
    );
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      "http://example.invalid/api/v1.5/encoder/enc-2/reboot",
      { method: "POST" },
    );
    await expect(client.restartEncoder("enc-1")).rejects.toThrow(/503/);
    await expect(client.rebootEncoder("enc-2")).rejects.toThrow(/404/);

    const noV15 = makeClient({
      endpoints: { "1": { server: "http://example.invalid", path: "/" } },
    });
    await expect(noV15.restartEncoder("enc-1")).rejects.toThrow(/1\.5/);
  });

  test("restartServer issues a no-cors GET to the current host's /restart", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({ ok: true, status: 200 } as Response);
    await makeClient().restartServer();
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://${globalThis.location.hostname}/restart`,
      { method: "GET", mode: "no-cors" },
    );
  });
});
