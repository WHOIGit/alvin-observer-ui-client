import { afterEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { makeCameraControlsStore } from "../../../tests/imaging-test-utils";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import MiniVideoHeader from "./MiniVideoHeader.jsx";

let recorderListener: ((msg: any) => void) | null = null;

vi.mock("../camera-controls/ObservedCameraProvider", () => ({
  useObservedStation: () => ({ id: STATIONS.PORT }),
}));

vi.mock("../../hooks/useImagingClient", () => ({
  useRecorderHeartbeat: (_stationId: unknown, cb: (msg: any) => void) => {
    recorderListener = cb;
  },
}));

const ALL_CAMERAS = [
  { camera: "port_brow_4k", cam_name: "Port Brow 4K" },
] as any;

afterEach(() => {
  recorderListener = null;
  cleanup();
});

test("resolves recorder camera ID to display name", () => {
  const store = makeCameraControlsStore({
    allCameras: ALL_CAMERAS,
  });

  const { getByText } = renderWithProviders(
    <MiniVideoHeader videoType="REC" />,
    { store },
  );

  act(() => {
    recorderListener?.({ camera: "port_brow_4k", isRecording: true });
  });
  expect(getByText("REC: Port Brow 4K")).toBeTruthy();
});

test("falls back to raw recorder camera value for legacy ICS display names", () => {
  const store = makeCameraControlsStore({
    allCameras: ALL_CAMERAS,
  });

  const { getByText } = renderWithProviders(
    <MiniVideoHeader videoType="REC" />,
    { store },
  );

  act(() => {
    recorderListener?.({ camera: "Port Brow 4K", isRecording: true });
  });
  expect(getByText("REC: Port Brow 4K")).toBeTruthy();
});
