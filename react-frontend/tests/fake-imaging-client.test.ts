import { describe, expect, test, vi } from "vitest";
import {
  ACTIONS,
  COMMAND_KINDS,
  CommandFailedError,
  EXPOSURE_MODES,
  FOCUS_CONTROLS,
  FOCUS_MODES,
  STATIONS,
  WHITE_BALANCE_MODES,
  ZOOM_CONTROLS,
} from "../src/lib/imaging-client";
import type { CommandResult } from "../src/lib/imaging-client";
import {
  STATION_SCENARIOS,
  createFakeImagingClient,
} from "./fake-imaging-client";

describe("createFakeImagingClient", () => {
  test("normalizes station aliases and caches a single station handle per canonical StationId", () => {
    const client = createFakeImagingClient();

    const port = client.station("P");
    expect(port.id).toBe(STATIONS.PORT);
    expect(client.station("port")).toBe(port);
    expect(client.station("/port")).toBe(port);
    expect(client.station("PORT")).toBe(port);

    const starboard = client.station("S");
    expect(starboard.id).toBe(STATIONS.STARBOARD);
    expect(client.station("stbd")).toBe(starboard);
    expect(client.station("/stbd")).toBe(starboard);
    expect(client.station("starboard")).toBe(starboard);

    const pilot = client.station("PL");
    expect(pilot.id).toBe(STATIONS.PILOT);
    expect(client.station("pilot")).toBe(pilot);
    expect(client.station("/pilot")).toBe(pilot);
    expect(client.station(null)).toBe(pilot);
    expect(client.station("")).toBe(pilot);
    expect(client.station("unknown")).toBe(pilot);

    expect(STATION_SCENARIOS.map((s) => s.stationId)).toEqual([
      STATIONS.PORT,
      STATIONS.STARBOARD,
      STATIONS.PILOT,
    ]);
  });

  test("rejects station and camera commands when unpinned by default", () => {
    const client = createFakeImagingClient();
    const station = client.station(STATIONS.PORT);
    const camera = station.camera("cam-1");

    expect(station.pinCount).toBe(0);
    const expectedMessage = "Station P has no active pin (acquire() not held)";

    expect(() => station.selectCamera("cam-1")).toThrow(expectedMessage);
    expect(() => station.requestCameraSettings("cam-1")).toThrow(expectedMessage);
    expect(() => station.record("cam-1")).toThrow(expectedMessage);
    expect(() => station.stopRecording()).toThrow(expectedMessage);
    expect(() => station.takeRoute("input1", "output1")).toThrow(expectedMessage);
    expect(() =>
      station.send({ action: { name: ACTIONS.quickClip, value: "1" } }),
    ).toThrow(expectedMessage);

    expect(() => camera.setIso("400")).toThrow(expectedMessage);
    expect(() => camera.setShutter("1/60")).toThrow(expectedMessage);
    expect(() => camera.setIris("F2.8")).toThrow(expectedMessage);
    expect(() => camera.setExposureMode(EXPOSURE_MODES.MANUAL)).toThrow(
      expectedMessage,
    );
    expect(() => camera.setFocusMode(FOCUS_MODES.MANUAL)).toThrow(
      expectedMessage,
    );
    expect(() => camera.setWhiteBalance(WHITE_BALANCE_MODES.AUTO)).toThrow(
      expectedMessage,
    );
    expect(() => camera.triggerOnePushWhiteBalance()).toThrow(expectedMessage);
    expect(() => camera.focus(FOCUS_CONTROLS.NEAR_ONE_STOP)).toThrow(
      expectedMessage,
    );
    expect(() => camera.zoom(ZOOM_CONTROLS.TELEPHOTO_ONE_STOP)).toThrow(
      expectedMessage,
    );
    expect(() =>
      camera.drive("zoom").move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS),
    ).toThrow(expectedMessage);
    expect(() => camera.drive("focus").stop()).toThrow(expectedMessage);
    expect(() => camera.panTilt({ actionType: "move" })).toThrow(expectedMessage);
    expect(() => camera.startPanTilt({ actionType: "start" })).toThrow(
      expectedMessage,
    );
    expect(() => camera.captureStill()).toThrow(expectedMessage);
    expect(() => camera.setCaptureInterval("20")).toThrow(expectedMessage);

    expect(station.commands).toEqual([]);
    expect(client.commands).toEqual([]);
  });

  test("permits commands while acquire() or a pinning channel subscription is held, with idempotent release", () => {
    const client = createFakeImagingClient();
    const station = client.station(STATIONS.STARBOARD);

    // onCommandResult does NOT pin the station connection.
    const unsubResult = station.onCommandResult(() => {});
    expect(station.pinCount).toBe(0);
    expect(() => station.camera("cam-1").setIso("400")).toThrow(
      "Station S has no active pin (acquire() not held)",
    );
    unsubResult();

    const release = station.acquire();
    expect(station.pinCount).toBe(1);

    station.camera("cam-1").setIso("400");
    expect(station.commands).toHaveLength(1);

    // Idempotent release never underflows pinCount.
    release();
    release();
    expect(station.pinCount).toBe(0);
    expect(() => station.camera("cam-1").setIso("800")).toThrow(
      "Station S has no active pin (acquire() not held)",
    );

    // Every incoming station channel pins on subscribe and releases idempotently.
    const unsubscribes = [
      station.onCamHeartbeat(() => {}),
      station.onRecorderHeartbeat(() => {}),
      station.onRecordingStarted(() => {}),
      station.onConnectionStatus(() => {}),
      station.onCameraList(() => {}),
      station.onRouterInputs(() => {}),
      station.onRouterOutputs(() => {}),
      station.onCameraSettings(() => {}),
    ];
    expect(station.pinCount).toBe(unsubscribes.length);

    station.selectCamera("cam-2");
    expect(station.commands).toHaveLength(2);

    for (const unsub of unsubscribes) {
      unsub();
      unsub();
    }
    expect(station.pinCount).toBe(0);
  });

  test("allows unpinned commands when enforcePinning is disabled", () => {
    const client = createFakeImagingClient({ enforcePinning: false });
    const station = client.station(STATIONS.PORT);

    expect(station.pinCount).toBe(0);
    station.camera("cam-1").setIso("200");
    expect(station.commands).toEqual([
      expect.objectContaining({
        stationId: STATIONS.PORT,
        cameraId: "cam-1",
        method: "setIso",
        kind: COMMAND_KINDS.SET_ISO,
        value: "200",
      }),
    ]);
  });

  test("records structured command entries and drive records across station and camera handles", () => {
    const client = createFakeImagingClient();
    const pilot = client.station(STATIONS.PILOT);
    const release = pilot.acquire();

    pilot.selectCamera("cam-1", { activeCamera: null });
    pilot.requestCameraSettings("cam-1");
    pilot.record("cam-2", { as: STATIONS.PORT });
    pilot.stopRecording({ activeCamera: "cam-1" });
    pilot.takeRoute("input1", "output2", { activeCamera: "cam-1" });
    pilot.send(
      { action: { name: ACTIONS.quickClip, value: "clip" } },
      { activeCamera: "cam-1" },
    );

    const cam = pilot.camera("cam-1");
    cam.setShutter("1/120");
    cam.setIris("F4.0");
    cam.setExposureMode(EXPOSURE_MODES.AUTO);
    cam.setFocusMode(FOCUS_MODES.AUTOFOCUS);
    cam.setWhiteBalance(WHITE_BALANCE_MODES.ONE_PUSH);
    cam.triggerOnePushWhiteBalance();
    cam.focus(FOCUS_CONTROLS.FAR_ONE_STOP);
    cam.zoom(ZOOM_CONTROLS.WIDE_CONTINUOUS, 4);
    cam.captureStill({ transferImage: true });
    cam.setCaptureInterval("15");

    // Unused drive handles (such as those created on component render) do not
    // leave empty records behind.
    cam.drive("focus");

    const zoomDrive = cam.drive("zoom");
    zoomDrive.move(ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, 5);
    zoomDrive.stop();

    expect(pilot.drives).toEqual([
      {
        kind: "zoom",
        cameraId: "cam-1",
        moves: [{ control: ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS, speed: 5 }],
        stops: 1,
      },
    ]);

    expect(pilot.commands).toEqual(client.commands);
    expect(pilot.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: null,
          method: "selectCamera",
          kind: COMMAND_KINDS.SELECT_CAMERA,
          value: "cam-1",
          context: { activeCamera: null },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: null,
          method: "record",
          kind: COMMAND_KINDS.RECORD,
          value: "cam-2",
          options: { as: STATIONS.PORT },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: null,
          method: "takeRoute",
          kind: COMMAND_KINDS.TAKE_ROUTE,
          value: { input: "input1", output: "output2" },
          context: { activeCamera: "cam-1" },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: "cam-1",
          method: "zoom",
          kind: COMMAND_KINDS.ZOOM,
          value: ZOOM_CONTROLS.WIDE_CONTINUOUS,
          options: { speed: 4 },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: "cam-1",
          method: "captureStill",
          kind: COMMAND_KINDS.CAPTURE_STILL,
          options: { transferImage: true },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: "cam-1",
          method: "drive.move",
          kind: COMMAND_KINDS.ZOOM,
          driveKind: "zoom",
          value: ZOOM_CONTROLS.TELEPHOTO_CONTINUOUS,
          options: { speed: 5 },
        }),
        expect.objectContaining({
          stationId: STATIONS.PILOT,
          cameraId: "cam-1",
          method: "drive.stop",
          kind: COMMAND_KINDS.ZOOM,
          driveKind: "zoom",
        }),
      ]),
    );

    release();
  });

  test("holds a drive pin across startPanTilt so UI unmount before drive.end() still sends synthesized lastPosition", () => {
    const client = createFakeImagingClient();
    const station = client.station(STATIONS.PORT);
    const releaseUiPin = station.acquire();
    expect(station.pinCount).toBe(1);

    const drive = station.camera("cam-1").startPanTilt({
      actionType: "start",
      position: { x: 100, y: 200 },
    });
    expect(station.pinCount).toBe(2);

    drive.update({
      actionType: "move",
      position: { x: 150, y: 240 },
      distance: 42,
    });
    // An update without position keeps the previously seen position.
    drive.update({
      actionType: "move",
      distance: 10,
    });

    // Simulate <ObservedCameraProvider> unmounting before Joystick's cleanup
    // finishes ending the active gesture.
    releaseUiPin();
    expect(station.pinCount).toBe(1);

    drive.end();
    expect(station.pinCount).toBe(0);

    // Idempotent after end(): subsequent updates, ends, and cancels are ignored.
    drive.update({ actionType: "move", position: { x: 999, y: 999 } });
    drive.end({ actionType: "end", position: { x: 0, y: 0 } });
    drive.cancel();
    expect(station.pinCount).toBe(0);

    expect(station.panTiltDrives).toEqual([
      {
        cameraId: "cam-1",
        startMove: { actionType: "start", position: { x: 100, y: 200 } },
        updates: [
          { actionType: "move", position: { x: 150, y: 240 }, distance: 42 },
          { actionType: "move", distance: 10 },
        ],
        endMove: { actionType: "end", position: { x: 150, y: 240 } },
        ended: true,
        canceled: false,
      },
    ]);
  });

  test("supports positionless startPanTilt end synthesis and idempotent cancel()", () => {
    const client = createFakeImagingClient();
    const station = client.station(STATIONS.PORT);
    const release = station.acquire();

    const endedDrive = station.camera("cam-1").startPanTilt({
      actionType: "start",
    });
    endedDrive.end();

    const canceledDrive = station.camera("cam-1").startPanTilt({
      actionType: "start",
      position: { x: 10, y: 20 },
    });
    expect(station.pinCount).toBe(2);
    canceledDrive.cancel();
    expect(station.pinCount).toBe(1);
    canceledDrive.cancel();
    canceledDrive.update({ actionType: "move", position: { x: 30, y: 40 } });
    canceledDrive.end();
    expect(station.pinCount).toBe(1);

    expect(station.panTiltDrives).toEqual([
      {
        cameraId: "cam-1",
        startMove: { actionType: "start" },
        updates: [],
        endMove: { actionType: "end" },
        ended: true,
        canceled: false,
      },
      {
        cameraId: "cam-1",
        startMove: { actionType: "start", position: { x: 10, y: 20 } },
        updates: [],
        endMove: null,
        ended: false,
        canceled: true,
      },
    ]);

    release();
  });

  test("settles FakeSentCommand promises, filters onCommandResult, isolates subscriber errors, and prevents unhandled rejections", async () => {
    const client = createFakeImagingClient();
    const station = client.station(STATIONS.PORT);
    const release = station.acquire();

    const allResults: CommandResult[] = [];
    const filteredResults: CommandResult[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    station.onCommandResult(() => {
      throw new Error("subscriber failure");
    });
    station.onCommandResult((result) => {
      allResults.push(result);
    });
    station.onCommandResult(
      (result) => {
        filteredResults.push(result);
      },
      (result) => result.kind === COMMAND_KINDS.SET_ISO || !result.isOk,
    );

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const isoCmd = station.camera("cam-1").setIso("400");
      const zoomCmd = station
        .camera("cam-1")
        .zoom(ZOOM_CONTROLS.TELEPHOTO_ONE_STOP);
      const awaitedFailCmd = station.camera("cam-1").setShutter("1/60");
      // Fire-and-forget command that rejects without any caller awaiting it.
      const unawaitedFailCmd = station.camera("cam-1").setIris("F2.8");

      isoCmd.resolve();
      zoomCmd.resolve();
      awaitedFailCmd.reject("BUSY");
      unawaitedFailCmd.reject("ERR");

      const resolved = await isoCmd;
      expect(resolved).toMatchObject({
        kind: COMMAND_KINDS.SET_ISO,
        value: "400",
        isOk: true,
        eventId: isoCmd.eventId,
      });

      await expect(awaitedFailCmd).rejects.toThrow(CommandFailedError);
      await expect(awaitedFailCmd).rejects.toThrow(/BUSY/);

      // Flush microtasks so Node would report any unhandled rejection.
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).toEqual([]);

      expect(allResults).toHaveLength(4);
      // zoom OK was filtered out by shouldDeliver; ISO OK + both failures delivered.
      expect(filteredResults.map((r) => [r.kind, r.isOk])).toEqual([
        [COMMAND_KINDS.SET_ISO, true],
        [COMMAND_KINDS.SET_SHUTTER, false],
        [COMMAND_KINDS.SET_IRIS, false],
      ]);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", onUnhandled);
      errorSpy.mockRestore();
      release();
    }
  });

  test("delivers station and vehicle-wide channel emissions, stops after unsubscribe, and tracks REST calls", async () => {
    const failError = new Error("encoder unreachable");
    const client = createFakeImagingClient({
      rebootEncoder: async (name) => {
        if (name === "enc-fail") throw failError;
      },
    });
    const station = client.station(STATIONS.PORT);
    const pilot = client.station(STATIONS.PILOT);

    const camHeartbeats: unknown[] = [];
    const obsRecHeartbeats: unknown[] = [];
    const pilotRecHeartbeats: unknown[] = [];
    const startedClips: string[] = [];
    const statuses: unknown[] = [];
    const cameraLists: unknown[] = [];
    const routerInputs: unknown[] = [];
    const routerOutputs: unknown[] = [];
    const settingsList: unknown[] = [];
    const navMsgs: unknown[] = [];
    const sensorMsgs: unknown[] = [];
    const systemMsgs: unknown[] = [];

    const unsubCam = station.onCamHeartbeat((m) => camHeartbeats.push(m));
    const unsubRec = station.onRecorderHeartbeat((m) => obsRecHeartbeats.push(m));
    const unsubPilotRec = pilot.onRecorderHeartbeat((m) =>
      pilotRecHeartbeats.push(m),
    );
    const unsubStarted = station.onRecordingStarted((c) => startedClips.push(c));
    const unsubStatus = station.onConnectionStatus((s) => statuses.push(s));
    const unsubList = station.onCameraList((c) => cameraLists.push(c));
    const unsubIn = station.onRouterInputs((i) => routerInputs.push(i));
    const unsubOut = station.onRouterOutputs((o) => routerOutputs.push(o));
    const unsubSettings = station.onCameraSettings((s) => settingsList.push(s));

    const unsubNav = client.onNavHeartbeat((m) => navMsgs.push(m));
    const unsubSensor = client.onSensorHeartbeat((m) => sensorMsgs.push(m));
    const unsubSystem = client.onSystemMessage((m) => systemMsgs.push(m));

    expect(client.navPinCount).toBe(1);
    expect(client.sensorPinCount).toBe(1);
    expect(client.systemPinCount).toBe(1);

    station.emitCamHeartbeat({ camera: "cam-1", hasPanTilt: true });
    station.emitRecorderHeartbeat({
      camera: "Cam 1",
      isRecording: true,
      filename: "clip.mov",
    });
    pilot.emitRecorderHeartbeat({ isPortRecording: true, port_camera: "Cam 1" });
    station.emitRecordingStarted("Cam 1");
    station.emitConnectionStatus({ status: "connected" });
    station.emitCameraList([{ camera: "cam-1", cam_name: "Cam 1", owner: "port" }]);
    station.emitRouterInputs([{ label: "Cam 1", value: "input1" }]);
    station.emitRouterOutputs([{ label: "Out 1", value: "output1" }]);
    station.emitCameraSettings({
      ISO: ["100", "400"],
      current_settings: { iso: "100" },
    });

    client.emitNavHeartbeat({ dep: 2400, alt: 12 });
    client.emitSensorHeartbeat({ t1: 20.5 });
    client.emitSystemMessage({ message: "Alert", level: "WARN" });

    expect(camHeartbeats).toEqual([
      expect.objectContaining({
        camera: "cam-1",
        hasPanTilt: true,
        hasFault: false,
      }),
    ]);
    expect(obsRecHeartbeats).toEqual([
      expect.objectContaining({
        command: "SRVP",
        camera: "Cam 1",
        isRecording: true,
      }),
    ]);
    expect(pilotRecHeartbeats).toEqual([
      expect.objectContaining({
        command: "SRPL",
        isPortRecording: true,
        port_camera: "Cam 1",
      }),
    ]);
    expect(startedClips).toEqual(["Cam 1"]);
    expect(statuses).toEqual([{ status: "connected" }]);
    expect(cameraLists).toHaveLength(1);
    expect(routerInputs).toHaveLength(1);
    expect(routerOutputs).toHaveLength(1);
    expect(settingsList).toEqual([
      expect.objectContaining({
        ISO: ["100", "400"],
        hasFault: false,
        current_settings: expect.objectContaining({ iso: "100", shu: null }),
      }),
    ]);
    expect(navMsgs).toEqual([expect.objectContaining({ dep: 2400, alt: 12 })]);
    expect(sensorMsgs).toEqual([expect.objectContaining({ t1: 20.5 })]);
    expect(systemMsgs).toEqual([{ message: "Alert", level: "WARN" }]);

    // Unsubscribing stops delivery and releases pins.
    unsubCam();
    unsubRec();
    unsubPilotRec();
    unsubStarted();
    unsubStatus();
    unsubList();
    unsubIn();
    unsubOut();
    unsubSettings();
    unsubNav();
    unsubSensor();
    unsubSystem();

    expect(station.pinCount).toBe(0);
    expect(pilot.pinCount).toBe(0);
    expect(client.navPinCount).toBe(0);
    expect(client.sensorPinCount).toBe(0);
    expect(client.systemPinCount).toBe(0);

    station.emitCamHeartbeat({ camera: "cam-2" });
    client.emitSystemMessage({ message: "Ignored", level: "INFO" });
    expect(camHeartbeats).toHaveLength(1);
    expect(systemMsgs).toHaveLength(1);

    // REST calls record in restCalls and work as Vitest spies.
    await client.restartEncoder("enc-1");
    await client.rebootEncoder("enc-1");
    await client.restartServer();
    await expect(client.rebootEncoder("enc-fail")).rejects.toThrow(
      "encoder unreachable",
    );

    expect(client.restartEncoder).toHaveBeenCalledWith("enc-1");
    expect(client.restCalls).toEqual([
      { method: "restartEncoder", name: "enc-1" },
      { method: "rebootEncoder", name: "enc-1" },
      { method: "restartServer" },
      { method: "rebootEncoder", name: "enc-fail" },
    ]);
  });

  test("matches real client fidelity for pilot CamHeartbeat faults, RecorderHeartbeat clip detection, oldCamera resolution, and status replay", () => {
    const client = createFakeImagingClient();
    const port = client.station(STATIONS.PORT);
    const pilot = client.station(STATIONS.PILOT);

    const releasePilot = pilot.acquire();
    const startedOnPort: string[] = [];
    const unsubStarted = port.onRecordingStarted((cam) => startedOnPort.push(cam));

    // Pilot CamHeartbeat includes white_balance & capture_interval and their fault flags.
    const pilotBeat = pilot.emitCamHeartbeat({ white_balance: WHITE_BALANCE_MODES.AUTO });
    expect(pilotBeat.white_balance).toBe(WHITE_BALANCE_MODES.AUTO);
    expect(pilotBeat.capture_interval).toBe(null);
    expect(pilotBeat.faults.white_balance).toBe(false);
    expect(pilotBeat.faults.capture_interval).toBe(false);

    // Delegated record() from pilot bumps port's record generation so the initial
    // active RecorderHeartbeat on port fires onRecordingStarted.
    pilot.record("cam-1", { as: STATIONS.PORT });
    port.emitRecorderHeartbeat({
      camera: "Cam 1",
      isRecording: true,
      filename: "clip-1.mov",
    });
    expect(startedOnPort).toEqual(["Cam 1"]);

    // Subsequent identical clip does not re-fire; new clip filename fires once.
    port.emitRecorderHeartbeat({
      camera: "Cam 1",
      isRecording: true,
      filename: "clip-1.mov",
    });
    port.emitRecorderHeartbeat({
      camera: "Cam 2",
      isRecording: true,
      filename: "clip-2.mov",
    });
    expect(startedOnPort).toEqual(["Cam 1", "Cam 2"]);

    // oldCamera resolves from latestCameraList + latestRecorderSource.
    port.emitCameraList([
      { camera: "cam-1", cam_name: "Cam 1", owner: "port" },
      { camera: "cam-2", cam_name: "Cam 2", owner: "port" },
    ]);
    const recCmd = port.record("cam-1");
    expect(recCmd.payload.oldCamera).toBe("cam-2");

    // Late onConnectionStatus subscribers receive connected/disconnected replay.
    port.emitConnectionStatus("disconnected");
    const lateStatuses: string[] = [];
    const unsubLate = port.onConnectionStatus((e) => lateStatuses.push(e.status));
    expect(lateStatuses).toEqual(["disconnected"]);

    unsubLate();
    unsubStarted();
    releasePilot();
  });
});
