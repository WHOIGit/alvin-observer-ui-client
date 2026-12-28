import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import RecordingStatusChip from "./RecordingStatusChip.jsx";

const ACTIVE_CAMERA = {
  camera: "port_brow_4k",
  cam_name: "Port Brow 4K",
} as any;

afterEach(() => {
  cleanup();
});

test("shows RECORDING when pilot heartbeat reports active camera by ID", () => {
  const store = makeCameraControlsStore({
    activeCamera: ACTIVE_CAMERA,
    recorderHeartbeatData: {
      isPortRecording: true,
      port_camera: "port_brow_4k",
      isStbdRecording: false,
      stbd_camera: "stbd_brow_4k",
    } as any,
  });

  const { getByText } = renderWithProviders(<RecordingStatusChip />, { store });
  expect(getByText("RECORDING")).toBeTruthy();
});

test("falls back to matching active camera by legacy ICS display name", () => {
  const store = makeCameraControlsStore({
    activeCamera: ACTIVE_CAMERA,
    recorderHeartbeatData: {
      isPortRecording: false,
      port_camera: "Port PaTZ",
      isStbdRecording: true,
      stbd_camera: "Port Brow 4K",
    } as any,
  });

  const { getByText } = renderWithProviders(<RecordingStatusChip />, { store });
  expect(getByText("RECORDING")).toBeTruthy();
});

test("shows NOT RECORDING when neither ID nor display name matches active camera", () => {
  const store = makeCameraControlsStore({
    activeCamera: ACTIVE_CAMERA,
    recorderHeartbeatData: {
      isPortRecording: true,
      port_camera: "stbd_brow_4k",
      isStbdRecording: false,
      stbd_camera: "port_brow_4k",
    } as any,
  });

  const { getByText } = renderWithProviders(<RecordingStatusChip />, { store });
  expect(getByText("NOT RECORDING")).toBeTruthy();
});
