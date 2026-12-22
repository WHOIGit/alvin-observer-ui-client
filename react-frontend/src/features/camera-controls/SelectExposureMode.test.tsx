import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXPOSURE_MODES, STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectExposureMode from "./SelectExposureMode.jsx";

afterEach(cleanup);

function renderExposureMode(heartbeatOverrides: Record<string, unknown> = {}) {
  const client = createMockImagingClient();
  const activeCamera = { camera: "cam-1", cam_name: "Cam 1" } as any;
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    allCameras: [activeCamera],
    activeCamera,
    camHeartbeats: {
      [STATIONS.PORT]: {
        exposure: EXPOSURE_MODES.AUTO,
        isControllable: true,
        camera: "cam-1",
        owner: STATIONS.PORT,
        ...heartbeatOverrides,
      },
    },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <SelectExposureMode showLabel="horizontal" />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { ...view, client };
}

test("sets exposure mode on the observed camera when selected", async () => {
  const user = userEvent.setup();
  const { client, getByRole, getByText } = renderExposureMode();

  await user.click(getByRole("combobox"));
  await user.click(getByText("Manual"));

  expect(client.station(STATIONS.PORT).camera("cam-1").setExposureMode).toHaveBeenCalledWith(
    EXPOSURE_MODES.MANUAL,
  );
});

test("hides the control when the camera reports a driver fault", () => {
  const { container } = renderExposureMode({ exposure: null, faults: { exposure: true } });
  expect(container.firstChild).toBe(null);
});

test("hides the control when not owner or camera is uncontrollable", () => {
  expect(renderExposureMode({ owner: STATIONS.STARBOARD }).container.firstChild).toBe(null);
  cleanup();
  expect(renderExposureMode({ isControllable: false }).container.firstChild).toBe(null);
});
