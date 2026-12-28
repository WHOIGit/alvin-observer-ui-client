import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import clsx from "clsx";
import makeStyles from '@mui/styles/makeStyles';
import { CardHeader } from "@mui/material";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
// local import
import {
  selectActiveCameraConfig,
  selectAllCameras,
  selectRecorderResponseError,
  selectRecorderHeartbeatData,
} from "../camera-controls/cameraControlsSlice";
import { getCameraConfigFromId } from "../../utils/getCamConfigFromId";

const useStyles = makeStyles((theme) => ({
  headerRoot: {
    padding: "0 2px",
  },
  headerRecording: {
    backgroundColor: "red",
  },
  headerError: {
    backgroundColor: "#ffc107",
  },
  title: {
    fontSize: ".9em",
  },
  cardAction: {
    marginTop: "0",
    marginRight: 0,
    height: "30px",
  },
  actionIcon: {
    position: "absolute",
  },
}));

export default function MiniVideoHeader({ videoType }) {
  const classes = useStyles();
  const [cameraName, setCameraName] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const activeCameraConfig = useSelector(selectActiveCameraConfig);
  const allCameras = useSelector(selectAllCameras);
  const recorderResponseError = useSelector(selectRecorderResponseError);
  const recorderHeartbeatData = useSelector(selectRecorderHeartbeatData);

  const cardHeaderStyle = clsx({
    [classes.headerRoot]: true, //always applies
    [classes.headerRecording]: recorderHeartbeatData && isRecording, //only when condition === true
    [classes.headerError]: videoType === "REC" && recorderResponseError, //only when condition === true
  });

  useEffect(() => {
    if (videoType === "REC" && recorderHeartbeatData) {
      // Legacy ICS reported the recorder source by display name (cam_name);
      // changed to camera ID in suboptica commit ecf35f4.
      const camConfig = getCameraConfigFromId(
        recorderHeartbeatData.camera,
        allCameras
      );
      setCameraName(camConfig?.cam_name ?? recorderHeartbeatData.camera);
      setIsRecording(recorderHeartbeatData.isRecording);
      // only check Recorder error status if RECORDER_HEARTBEAT recording status is false
      if (!recorderHeartbeatData.isRecording) {
        if (recorderResponseError) {
          setErrorMessage("Connection Error!");
        } else {
          setErrorMessage("");
        }
      }
    } else if (videoType === "OBS" && activeCameraConfig) {
      setCameraName(activeCameraConfig.cam_name);
      setIsRecording(false);
    }
  }, [
    recorderHeartbeatData,
    allCameras,
    videoType,
    activeCameraConfig,
    recorderResponseError,
  ]);

  let title = videoType + ": " + cameraName + " " + errorMessage;

  return (
    <CardHeader
      title={title}
      action={
        <div>
          {isRecording && videoType === "REC" && <VideocamIcon />}
          {!isRecording && videoType === "REC" && <VideocamOffIcon />}
        </div>
      }
      classes={{
        root: cardHeaderStyle,
        title: classes.title,
        action: classes.cardAction,
      }}
    />
  );
}
