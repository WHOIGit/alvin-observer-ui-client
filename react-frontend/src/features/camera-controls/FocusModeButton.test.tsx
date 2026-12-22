import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FOCUS_MODES, STATIONS } from "../../lib/imaging-client";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { ObservedCameraProvider } from "./ObservedCameraProvider";
import FocusModeButton from "./FocusModeButton.jsx";

afterEach(cleanup);

function renderFocusButton(focusMode: string) {
  const client = createMockImagingClient();
  const store = makeCameraControlsStore({
    ownStationId: STATIONS.PORT,
    activeCamera: { camera: "cam-1", cam_name: "Cam 1" } as any,
    camHeartbeats: { [STATIONS.PORT]: { focus_mode: focusMode } },
  });
  const view = renderWithProviders(
    <ObservedCameraProvider>
      <FocusModeButton />
    </ObservedCameraProvider>,
    { store, client },
  );
  return { ...view, cam: client.station(STATIONS.PORT).camera("cam-1") };
}

test("toggles focus from AF to MF", async () => {
  const user = userEvent.setup();
  const { cam, getByRole } = renderFocusButton(FOCUS_MODES.AUTOFOCUS);

  await user.click(getByRole("button", { name: /Focus AF/i }));

  expect(cam.setFocusMode).toHaveBeenCalledWith(FOCUS_MODES.MANUAL);
});

test("toggles focus from MF to AF", async () => {
  const user = userEvent.setup();
  const { cam, getByRole } = renderFocusButton(FOCUS_MODES.MANUAL);

  await user.click(getByRole("button", { name: /Focus MF/i }));

  expect(cam.setFocusMode).toHaveBeenCalledWith(FOCUS_MODES.AUTOFOCUS);
});
