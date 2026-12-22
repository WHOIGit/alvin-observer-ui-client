import { useState } from "react";
import { useDispatch } from "react-redux";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormControl from "@mui/material/FormControl";
import FormLabel from "@mui/material/FormLabel";
import { STATIONS } from "../../lib/imaging-client";
import { setOwnStationId } from "../camera-controls/cameraControlsSlice";

export default function ObserverSideSelect() {
  const [value, setValue] = useState(null);
  const dispatch = useDispatch();

  const handleChange = event => {
    setValue(event.target.value);
    dispatch(setOwnStationId(event.target.value));
  };

  return (
    <FormControl variant="standard" component="fieldset">
      <FormLabel component="legend">Select Observer Side</FormLabel>
      <RadioGroup
        aria-label="observerSide"
        name="observerSide"
        value={value}
        onChange={handleChange}
      >
        <FormControlLabel value={STATIONS.PORT} control={<Radio />} label="Port" />
        <FormControlLabel value={STATIONS.STARBOARD} control={<Radio />} label="Starboard" />
      </RadioGroup>
    </FormControl>
  );
}
