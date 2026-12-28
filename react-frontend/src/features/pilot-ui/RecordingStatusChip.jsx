import React, { useState, useEffect } from "react";
import clsx from "clsx";
import { useSelector } from "react-redux";
import makeStyles from '@mui/styles/makeStyles';
import Chip from "@mui/material/Chip";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
// local imports
import {
  selectActiveCameraConfig,
  selectRecorderHeartbeatData,
} from "../camera-controls/cameraControlsSlice";

const useStyles = makeStyles((theme) => ({
  root: {
    position: "relative",
  },
  formControl: {
    margin: theme.spacing(1),
    minWidth: 120,
  },
  chipOn: {
    backgroundColor: "red",
  },
}));

export default function RecordingStatusChip() {
  const classes = useStyles();
  const lastMessage = useSelector(selectRecorderHeartbeatData);
  const activeCameraConfig = useSelector(selectActiveCameraConfig);
  const [isRecording, setIsRecording] = useState(false);

  const chipStyle = clsx({
    [classes.chipOn]: isRecording, //only when condition === true
  });

  useEffect(() => {
    if (lastMessage && activeCameraConfig) {
      // get list of recording cameras from Pilot Heartbeat
      let recordingCams = [];
      if (lastMessage.isPortRecording) {
        recordingCams.push(lastMessage.port_camera);
      }

      if (lastMessage.isStbdRecording) {
        recordingCams.push(lastMessage.stbd_camera);
      }

      // Legacy ICS reported recorder sources by display name (cam_name);
      // changed to camera ID in suboptica commit ecf35f4.
      const isActiveRecording =
        recordingCams.includes(activeCameraConfig.camera) ||
        (activeCameraConfig.cam_name !== undefined &&
          recordingCams.includes(activeCameraConfig.cam_name));
      setIsRecording(isActiveRecording);
    }
  }, [lastMessage, activeCameraConfig]);
  return (
    <div>
      <Chip
        icon={isRecording ? <VideocamIcon /> : <VideocamOffIcon />}
        label={isRecording ? "RECORDING" : "NOT RECORDING"}
        color="default"
        className={chipStyle}
      />
    </div>
  );
}
