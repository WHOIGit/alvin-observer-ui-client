import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXPOSURE_MODES, STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectIsoMode from "./SelectIsoMode.jsx";

afterEach(cleanup);

test("sets ISO on the observed camera when selected", async () => {
  const user = userEvent.setup();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    currentCamData: { ISO: ["100", "200", "400"] },
    camHeartbeats: { [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, iso: "100" } },
    exposureControlsEnabled: true,
  });

  const { getByRole, getByText } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIsoMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  await user.click(getByRole("combobox"));
  await user.click(getByText("ISO: 400"));

  expect(client.station(STATIONS.PORT).camera("cam-1").setIso).toHaveBeenCalledWith("400");
});
