import React, { useEffect, useRef, useState } from "react";
import { useSelector, useDispatch } from "react-redux";
import makeStyles from '@mui/styles/makeStyles';
import { Grid, Button, CircularProgress, Checkbox } from "@mui/material";
import { green } from "@mui/material/colors";
import { useObservedCamera, useObservedStation } from "./ObservedCameraProvider";
import { useRecordingStarted } from "../../hooks/useImagingClient";
import {
  selectActiveCameraConfig,
  selectAllCameras,
  selectCamHeartbeatData,
  selectRecordControlsEnabled,
  setRecorderError,
  setVideoSourceEnabled,
} from "./cameraControlsSlice";
import { getCameraConfigFromId } from "../../utils/getCamConfigFromId";

const useStyles = makeStyles((theme) => ({
  ctrlButton: {
    width: "100%",
    fontSize: ".7em",
  },
  buttonWrapper: {
    position: "relative",
  },
  imgCheckbox: {
    paddingLeft: 0,
  },
  buttonProgress: {
    color: green[500],
    position: "absolute",
    top: "50%",
    left: "50%",
    marginTop: -12,
    marginLeft: -12,
  },
}));

export default function CaptureButtons() {
  const classes = useStyles();
  const activeCamera = useSelector(selectActiveCameraConfig);
  const allCameras = useSelector(selectAllCameras);
  const recordControlsEnabled = useSelector(selectRecordControlsEnabled);
  const camSettings = useSelector(selectCamHeartbeatData);

  const station = useObservedStation();
  const camera = useObservedCamera();

  const [loading, setLoading] = useState(false);
  const [loadingImgCapture, setLoadingImgCapture] = useState(false);

  // The record command awaiting confirmation: its failure timer and the
  // camera it asked the recorder to switch to.
  const pendingRecordRef = useRef(null);
  const pendingCaptureTimerRef = useRef(null);

  const dispatch = useDispatch();

  useEffect(() => {
    if (recordControlsEnabled) {
      setLoading(false);
      setLoadingImgCapture(false);
    } else {
      setLoading(true);
      setLoadingImgCapture(true);
    }
  }, [recordControlsEnabled]);

  // The recorder confirms a record command by starting a new clip on the
  // requested camera (the library detects new clips from its heartbeat).
  useRecordingStarted(station?.id, (reportedCamera) => {
    const pending = pendingRecordRef.current;
    if (!pending) return;

    // Ignore clips started on a different camera than the one this pending
    // request asked to record. Legacy ICS reported the recorder source by
    // display name (cam_name); changed to camera ID in suboptica commit ecf35f4.
    const camConfig = getCameraConfigFromId(pending.cameraId, allCameras);
    const matchesRequestedCamera =
      reportedCamera === pending.cameraId ||
      (camConfig !== undefined && reportedCamera === camConfig.cam_name);
    if (!matchesRequestedCamera) return;

    clearTimeout(pending.timerId);
    pendingRecordRef.current = null;
    setLoading(false);
    dispatch(setVideoSourceEnabled(true));
  });

  // Don't leave timers running or leave Video Source locked past unmount.
  useEffect(
    () => () => {
      let lockedVideoSource = false;
      if (pendingRecordRef.current) {
        clearTimeout(pendingRecordRef.current.timerId);
        pendingRecordRef.current = null;
        lockedVideoSource = true;
      }
      if (pendingCaptureTimerRef.current !== null) {
        clearTimeout(pendingCaptureTimerRef.current);
        pendingCaptureTimerRef.current = null;
        lockedVideoSource = true;
      }
      if (lockedVideoSource) {
        dispatch(setVideoSourceEnabled(true));
      }
    },
    [dispatch]
  );

  const captureStillImage = () => {
    camera.captureStill();
  };

  const handleRecordAction = async () => {
    if (!activeCamera) {
      // No active camera selected yet; there is nothing to record. Bail
      // before setLoading so the button can't wedge.
      console.warn("Cannot start recording: no active camera");
      return;
    }
    if (pendingRecordRef.current) {
      clearTimeout(pendingRecordRef.current.timerId);
      pendingRecordRef.current = null;
    }
    setLoading(true);
    // The library resolves the legacy previousCamera requirement from the
    // recorder's own telemetry.
    station.record(activeCamera.camera);
    dispatch(setVideoSourceEnabled(false));
    dispatch(setRecorderError(false));

    // Maximum time the spinner shows; the onRecordingStarted subscription
    // above cancels it when the recorder confirms, which can take up to 10
    // seconds.
    const timerId = setTimeout(() => {
      pendingRecordRef.current = null;
      setLoading(false);
      dispatch(setRecorderError(true));
      dispatch(setVideoSourceEnabled(true));
    }, 12000);
    pendingRecordRef.current = { timerId, cameraId: activeCamera.camera };
  };

  const handleImgCapture = () => {
    if (pendingCaptureTimerRef.current !== null) {
      clearTimeout(pendingCaptureTimerRef.current);
      pendingCaptureTimerRef.current = null;
    }
    setLoadingImgCapture(true);
    captureStillImage();
    // set Video Source menu to be disabled
    console.log("disabling video source");
    dispatch(setVideoSourceEnabled(false));

    // add a "fake" delay to UI to show users that image capture is processing
    pendingCaptureTimerRef.current = setTimeout(() => {
      pendingCaptureTimerRef.current = null;
      setLoadingImgCapture(false);
      dispatch(setVideoSourceEnabled(true));
    }, 2000);
  };

  // check to make sure camera has controls, current Observer matches Cam Owner, camera is available
  if (camSettings === null || camSettings?.faults?.focus_mode) {
    return null;
  }

  return (
    <>
      <Grid item xs={6}>
        <div className={classes.buttonWrapper}>
          <Button
            variant="contained"
            color="primary"
            size="small"
            disabled={loadingImgCapture}
            className={classes.ctrlButton}
            onClick={() => handleImgCapture()}
          >
            Still Img Capture
          </Button>
          {loadingImgCapture && (
            <CircularProgress size={24} className={classes.buttonProgress} />
          )}
        </div>
      </Grid>
      <Grid item xs={6}>
        <div className={classes.buttonWrapper}>
          <Button
            variant="contained"
            color="primary"
            size="small"
            disabled={loading}
            className={classes.ctrlButton}
            onClick={() => handleRecordAction()}
          >
            Record Source
          </Button>
          {loading && (
            <CircularProgress size={24} className={classes.buttonProgress} />
          )}
        </div>
      </Grid>
    </>
  );
}
