import { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import ReactNipple from "react-nipple";
import makeStyles from '@mui/styles/makeStyles';
import { Box, Typography } from "@mui/material";
import { useGamepad } from "../../hooks/useGamepad";
import { useObservedCamera } from "./ObservedCameraProvider";
import { selectCamHeartbeatData } from "./cameraControlsSlice";
import { nippleDataFromVector } from "./nippleData";

const SIZE = 150;
const THRESHOLD = 0.3;

const useStyles = makeStyles((theme) => ({
  root: {
    textAlign: "center",
    userSelect: "none",
  },
}));

export default function Joystick() {
  const classes = useStyles();
  const camSettings = useSelector(selectCamHeartbeatData);
  const [isEnabled, setIsEnabled] = useState(true);
  const [showJoystick, setShowJoystick] = useState(false);

  const camera = useObservedCamera();

  useEffect(() => {
    // disable joystick if camera has no pan/tilt controls
    if (camSettings && !camSettings.hasPanTilt) {
      setIsEnabled(false);
    } else {
      setIsEnabled(true);
    }
  }, [camSettings]);

  useEffect(() => {
    // delay loading of the virtual joystick until CSS transtion ends (.4s)
    const timer = setTimeout(() => {
      setShowJoystick(true);
    }, 100); //was 800 - changed to be closer to zoom/focus load 07oct2024-mjs
    return () => clearTimeout(timer);
  }, []);

  // The in-flight drive; the library owns the keepalive that re-sends the
  // latest move until the gesture ends.
  const driveRef = useRef(null);
  const managerRef = useRef(null);

  const stopActiveDrive = () => {
    if (driveRef.current) {
      driveRef.current.end();
      driveRef.current = null;
    }
  };

  useEffect(() => {
    if (!isEnabled) {
      stopActiveDrive();
      managerRef.current?.destroy();
      managerRef.current = null;
    }
  }, [isEnabled]);

  // Send a final stop command and tear down the nipplejs document listeners if
  // we unmount mid-gesture (e.g. hiding Camera Controls or switching tabs).
  useEffect(
    () => () => {
      stopActiveDrive();
      managerRef.current?.destroy();
      managerRef.current = null;
    },
    []
  );

  const handleJoystickEvents = (evt, data) => {
    const move = {
      actionType: evt.type,
      position: data.position,
      distance: data.distance,
      angle: data.angle,
      direction: data.direction,
    };
    if (evt.type === "start") {
      if (!camera) return;
      driveRef.current?.cancel();
      driveRef.current = camera.startPanTilt(move);
    } else if (evt.type === "move") {
      driveRef.current?.update(move);
    } else if (evt.type === "end") {
      driveRef.current?.end(move);
      driveRef.current = null;
    }
  };

  // Drive the nipplejs knob so hardware input is visible on the virtual stick.
  const zoneRef = useRef(null);

  const nippleCenter = () => {
    const back = zoneRef.current?.querySelector(".back");
    if (!back) return { x: 0, y: 0 };
    const r = back.getBoundingClientRect();
    return {
      x: r.left + r.width / 2 + window.scrollX,
      y: r.top + r.height / 2 + window.scrollY,
    };
  };

  const moveKnob = (vx, vy) => {
    const front = zoneRef.current?.querySelector(".front");
    if (!front) return;
    front.style.transition = "none";
    front.style.left = `${vx * (SIZE / 2)}px`;
    front.style.top = `${vy * (SIZE / 2)}px`;
  };

  const restKnob = () => {
    const front = zoneRef.current?.querySelector(".front");
    if (!front) return;
    front.style.left = "0px";
    front.style.top = "0px";
  };

  const handleGamepad = (actionType) => (v) => {
    // `end` always passes: it is what stops the active drive and sends the stop.
    if (!isEnabled && actionType !== "end") return;
    const data = nippleDataFromVector(v.x, v.y, SIZE, nippleCenter(), THRESHOLD);
    // Route through the same builder as touch so the emitted payload is
    // identical — the backend rejects any extra fields.
    handleJoystickEvents({ type: actionType }, data);
    if (actionType === "end") restKnob();
    else moveKnob(v.x, v.y);
  };

  const { connected: gamepadConnected } = useGamepad({
    onStart: handleGamepad("start"),
    onMove: handleGamepad("move"),
    onEnd: handleGamepad("end"),
  });

  if (!showJoystick || !isEnabled) {
    return null;
  }

  return (
    <Box mt={3} className={classes.root}>
      <Box ref={zoneRef}>
        <ReactNipple
          options={{
            mode: "static",
            size: SIZE,
            position: { top: "50%", left: "50%" },
            color: "#e1f5fe",
            restOpacity: 0.8,
            dynamicPage: true,
            threshold: THRESHOLD,
          }}
          style={{
            position: "relative",
            width: "100%",
            height: SIZE,
            // if you pass position: 'relative', you don't need to import the stylesheet
          }}
          onCreated={(manager) => {
            managerRef.current = manager;
          }}
          onStart={(evt, data) => handleJoystickEvents(evt, data)}
          onEnd={(evt, data) => handleJoystickEvents(evt, data)}
          onMove={(evt, data) => handleJoystickEvents(evt, data)}
        />
      </Box>
      <Typography variant="h6">P & T</Typography>
      {gamepadConnected && (
        <Typography variant="caption">🎮 Gamepad connected</Typography>
      )}
    </Box>
  );
}
