// Shared Redux store builder for camera-control and listener unit tests.

import { configureStore } from "@reduxjs/toolkit";
import cameraControlsReducer from "../src/features/camera-controls/cameraControlsSlice.js";

type CameraControlsState = ReturnType<typeof cameraControlsReducer>;

/** Redux store with the camera-controls slice, preloaded with overrides. */
export function makeCameraControlsStore(
  overrides: Partial<CameraControlsState> = {},
) {
  const baseState = cameraControlsReducer(
    undefined,
    { type: "@@INIT" } as any,
  );
  return configureStore({
    reducer: { cameraControls: cameraControlsReducer },
    preloadedState: { cameraControls: { ...baseState, ...overrides } },
  });
}
