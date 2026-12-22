import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { STATIONS, WHITE_BALANCE_MODES } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import SelectWhiteBalance from "./SelectWhiteBalance.jsx";

afterEach(cleanup);

function renderWhiteBalance(whiteBalance: string | null) {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    camHeartbeats: { [STATIONS.PORT]: { white_balance: whiteBalance } },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <SelectWhiteBalance showLabel={true} />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { ...view, cam: client.station(STATIONS.PORT).camera("cam-1") };
}

test("sets white balance mode on select", async () => {
  const user = userEvent.setup();
  const { cam, getByRole, getByText } = renderWhiteBalance(WHITE_BALANCE_MODES.INDOOR);

  await user.click(getByRole("combobox"));
  await user.click(getByText(WHITE_BALANCE_MODES.AUTO));

  expect(cam.setWhiteBalance).toHaveBeenCalledWith(WHITE_BALANCE_MODES.AUTO);
});

test("triggers one-push white balance on button click", async () => {
  const user = userEvent.setup();
  const { cam, getByText } = renderWhiteBalance(WHITE_BALANCE_MODES.ONE_PUSH);

  await user.click(getByText("WB One Push"));

  expect(cam.triggerOnePushWhiteBalance).toHaveBeenCalledOnce();
});

test("renders with an empty selection when the camera reports no white balance", () => {
  const { getByRole, queryByText } = renderWhiteBalance(null);

  expect(getByRole("combobox")).toBeTruthy();
  // The one-push trigger only appears for ONE_PUSH modes.
  expect(queryByText("WB One Push")).toBe(null);
});
