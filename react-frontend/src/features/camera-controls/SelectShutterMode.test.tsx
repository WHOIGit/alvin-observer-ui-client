import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXPOSURE_MODES, STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectShutterMode from "./SelectShutterMode.jsx";

afterEach(cleanup);

test("sets shutter speed on the observed camera when selected", async () => {
  const user = userEvent.setup();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    currentCamData: { SHU: ["1/60", "1/120", "1/240"] },
    camHeartbeats: { [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, shutter: "1/60" } },
    exposureControlsEnabled: true,
  });

  const { getByRole, getByText } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectShutterMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  await user.click(getByRole("combobox"));
  await user.click(getByText("Shutter: 1/120"));

  expect(client.station(STATIONS.PORT).camera("cam-1").setShutter).toHaveBeenCalledWith("1/120");
});
