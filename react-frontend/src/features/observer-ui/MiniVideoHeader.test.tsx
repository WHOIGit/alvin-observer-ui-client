import { afterEach, expect, test } from "vitest";
import React from "react";
import { cleanup } from "@testing-library/react";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import MiniVideoHeader from "./MiniVideoHeader.jsx";

const ALL_CAMERAS = [
  { camera: "port_brow_4k", cam_name: "Port Brow 4K" },
] as any;

afterEach(() => {
  cleanup();
});

test("resolves recorder camera ID to display name", () => {
  const store = makeCameraControlsStore({
    allCameras: ALL_CAMERAS,
    recorderHeartbeatData: {
      camera: "port_brow_4k",
      isRecording: true,
    } as any,
  });

  const { getByText } = renderWithProviders(
    <MiniVideoHeader videoType="REC" />,
    { store },
  );
  expect(getByText("REC: Port Brow 4K")).toBeTruthy();
});

test("falls back to raw recorder camera value for legacy ICS display names", () => {
  const store = makeCameraControlsStore({
    allCameras: ALL_CAMERAS,
    recorderHeartbeatData: {
      camera: "Port Brow 4K",
      isRecording: true,
    } as any,
  });

  const { getByText } = renderWithProviders(
    <MiniVideoHeader videoType="REC" />,
    { store },
  );
  expect(getByText("REC: Port Brow 4K")).toBeTruthy();
});
