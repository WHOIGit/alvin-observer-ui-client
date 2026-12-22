import React from "react";
import { Box, IconButton, Tooltip } from "@mui/material";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import PowerSettingsNewIcon from "@mui/icons-material/PowerSettingsNew";
// local
import { useImagingClient } from "../../hooks/useImagingClient";

function encoderAction(client, name, action) {
  const request =
    action === "reboot" ? client.rebootEncoder(name) : client.restartEncoder(name);
  return request.catch((error) => {
    console.error(`encoder ${action} failed for ${name}`, error);
  });
}

// Small restart/reboot controls for a single encoder, shown under its router
// preview.
export default function EncoderActions({ name }) {
  const client = useImagingClient();

  return (
    <Box sx={{ display: "flex", justifyContent: "center", gap: 0.5, mt: 0.5 }}>
      <Tooltip title={`Restart encoder — ${name}`}>
        <IconButton
          size="small"
          color="inherit"
          aria-label={`Restart encoder ${name}`}
          onClick={() => encoderAction(client, name, "restart_encoder")}
        >
          <RestartAltIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip title={`Reboot — ${name}`}>
        <IconButton
          size="small"
          color="inherit"
          aria-label={`Reboot ${name}`}
          onClick={() => encoderAction(client, name, "reboot")}
        >
          <PowerSettingsNewIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
}
