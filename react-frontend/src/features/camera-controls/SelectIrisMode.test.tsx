import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXPOSURE_MODES, STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectIrisMode from "./SelectIrisMode.jsx";

afterEach(cleanup);

test("sets iris on the observed camera when selected", async () => {
  const user = userEvent.setup();
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    currentCamData: { IRS: ["1.8", "2.8", "4.0"] },
    camHeartbeats: { [STATIONS.PORT]: { exposure: EXPOSURE_MODES.MANUAL, iris: "1.8" } },
    exposureControlsEnabled: true,
  });

  const { getByRole, getByText } = renderWithProviders(
    <ObservedCameraProvider>
      <SelectIrisMode />
    </ObservedCameraProvider>,
    { store, client },
  );

  await user.click(getByRole("combobox"));
  await user.click(getByText("IRIS: 2.8"));

  expect(client.station(STATIONS.PORT).camera("cam-1").setIris).toHaveBeenCalledWith("2.8");
});
