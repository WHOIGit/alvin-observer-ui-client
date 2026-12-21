import React, { useEffect, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import makeStyles from '@mui/styles/makeStyles';
import {
  MenuItem,
  FormControl,
  Select,
  Grid,
  Typography,
} from "@mui/material";
import {
  selectActiveCamera,
  selectAllCameras,
  selectCamHeartbeatData,
  selectOwnStationId,
  selectVideoSourceEnabled,
  setRecordControlsEnabled,
  setVideoSourceEnabled,
} from "./cameraControlsSlice";
import { useObservedStation } from "./ObservedCameraProvider";
import { isStationOwner } from "../../hooks/useIsOwner";

const useStyles = makeStyles((theme) => ({
  formControl: {
    margin: theme.spacing(1),
    minWidth: 120,
  },
  horizLabel: {
    paddingTop: theme.spacing(2),
    paddingRight: theme.spacing(1),
  },
}));

// How long a camera select waits for its receipt before handing control
// back; the server's confirmation can take several seconds.
const CONFIRM_TIMEOUT_MS = 12000;
export const NON_OWNER_UNLOCK_DELAY_MS = 2000;

export default function SelectVideoSource({ showLabel }) {
  const classes = useStyles();
  const dispatch = useDispatch();
  const activeCamera = useSelector(selectActiveCamera);
  const videoSourceEnabled = useSelector(selectVideoSourceEnabled);
  const cameras = useSelector(selectAllCameras);
  const ownStationId = useSelector(selectOwnStationId);
  const camHeartbeat = useSelector(selectCamHeartbeatData);
  const labelText = "SOURCE:";

  const station = useObservedStation();

  // Keep latest slices in refs so the post-receipt continuation checks
  // ownership against the newly selected camera rather than closing over
  // pre-selection ownership.
  const camerasRef = useRef(cameras);
  camerasRef.current = cameras;
  const ownStationIdRef = useRef(ownStationId);
  ownStationIdRef.current = ownStationId;
  const camHeartbeatRef = useRef(camHeartbeat);
  camHeartbeatRef.current = camHeartbeat;

  const mountedRef = useRef(true);
  const selectionIdRef = useRef(0);
  const timersRef = useRef(new Set());
  const videoSourceLockedRef = useRef(false);
  const recordControlsLockedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timerId of timersRef.current) {
        clearTimeout(timerId);
      }
      timersRef.current.clear();
      if (videoSourceLockedRef.current) {
        videoSourceLockedRef.current = false;
        dispatch(setVideoSourceEnabled(true));
      }
      if (recordControlsLockedRef.current) {
        recordControlsLockedRef.current = false;
        dispatch(setRecordControlsEnabled(true));
      }
    };
  }, [dispatch]);

  const isSelectedCameraOwned = (selectedCameraId) => {
    const entry = camerasRef.current.find(
      (item) => item.camera === selectedCameraId
    );
    const rawOwner =
      entry?.owner ??
      (camHeartbeatRef.current?.camera === selectedCameraId
        ? camHeartbeatRef.current?.owner
        : null);
    return isStationOwner(ownStationIdRef.current, rawOwner);
  };

  const handleSendMessage = async (event) => {
    const selectedCameraId = event.target.value;
    const selectionId = ++selectionIdRef.current;

    for (const timerId of timersRef.current) {
      clearTimeout(timerId);
    }
    timersRef.current.clear();

    videoSourceLockedRef.current = true;
    recordControlsLockedRef.current = true;
    dispatch(setVideoSourceEnabled(false));
    dispatch(setRecordControlsEnabled(false));

    // The command's promise settles on the server's receipt — the same
    // outcome that updates activeCamera in the store. A failed or missing
    // receipt hands control back (via the timeout) instead of wedging the
    // menu until the receipt shows up.
    const command = station.selectCamera(selectedCameraId, { activeCamera });
    let confirmTimer;
    try {
      await Promise.race([
        command.catch(() => {}),
        new Promise((resolve) => {
          confirmTimer = setTimeout(resolve, CONFIRM_TIMEOUT_MS);
          timersRef.current.add(confirmTimer);
        }),
      ]);
    } finally {
      if (confirmTimer !== undefined) {
        clearTimeout(confirmTimer);
        timersRef.current.delete(confirmTimer);
      }
    }

    if (!mountedRef.current || selectionId !== selectionIdRef.current) {
      return;
    }

    videoSourceLockedRef.current = false;
    dispatch(setVideoSourceEnabled(true));

    if (isSelectedCameraOwned(selectedCameraId)) {
      recordControlsLockedRef.current = false;
      dispatch(setRecordControlsEnabled(true));
    } else {
      // non-owned camera changes confirm change too fast,
      // add a "fake" delay to UI to show users that camera change is happening
      const unlockTimer = setTimeout(() => {
        timersRef.current.delete(unlockTimer);
        if (!mountedRef.current || selectionId !== selectionIdRef.current) {
          return;
        }
        recordControlsLockedRef.current = false;
        dispatch(setRecordControlsEnabled(true));
      }, NON_OWNER_UNLOCK_DELAY_MS);
      timersRef.current.add(unlockTimer);
    }
  };

  return (
    <Grid container spacing={0}>
      {showLabel && (
        <Grid item xs className={classes.horizLabel}>
          <Typography variant="body1">{labelText}</Typography>
        </Grid>
      )}

      <Grid item xs>
        <FormControl variant="standard" className={classes.formControl}>
          <Select
            id="video-select"
            value={activeCamera || ""}
            onChange={handleSendMessage}
            displayEmpty
            disabled={!videoSourceEnabled}
            inputProps={{ "aria-label": "Video Source" }}
          >
            {cameras.map((item) => (
              <MenuItem value={item.camera} key={item.camera}>
                {item.cam_name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Grid>
    </Grid>
  );
}
