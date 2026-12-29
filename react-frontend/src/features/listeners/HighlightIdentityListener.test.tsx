import React from "react";
import { act } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { H } from "highlight.run";
import { afterEach, describe, expect, test, vi } from "vitest";
import cameraControlsReducer, {
  setOwnStationId,
  storeCamHeartbeat,
} from "../camera-controls/cameraControlsSlice";
import systemMessagesReducer from "../system-messages/systemMessagesSlice";
import { STATIONS } from "../../lib/imaging-client";
import {
  getObservabilityAttributes,
  resetObservabilityContext,
} from "../../lib/observability-context";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import HighlightIdentityListener from "./HighlightIdentityListener.jsx";

function makeStore() {
  return configureStore({
    reducer: {
      cameraControls: cameraControlsReducer,
      systemMessages: systemMessagesReducer,
    },
  });
}

describe("HighlightIdentityListener", () => {
  afterEach(() => {
    delete (window as any).PILOT_MODE;
    resetObservabilityContext();
    vi.restoreAllMocks();
  });

  test("identifies observer role transitions and syncs dive/cruise attributes", () => {
    const identifySpy = vi.spyOn(H, "identify").mockImplementation(() => {});
    const store = makeStore();

    renderWithProviders(<HighlightIdentityListener />, { store });

    expect(identifySpy).toHaveBeenLastCalledWith("observer-unassigned", {
      station: "observer-unassigned",
      consoleMode: "observer",
    });
    expect(getObservabilityAttributes()).toEqual({
      "alvin.station": "observer-unassigned",
    });

    act(() => {
      store.dispatch(setOwnStationId(STATIONS.STARBOARD));
      store.dispatch(
        storeCamHeartbeat({
          stationId: STATIONS.STARBOARD,
          heartbeat: {
            eventId: "e1",
            timestamp: "2026-09-18T00:00:00Z",
            camera: "stbd_brow_4k",
            dive: "AL5393",
            cruise: "AT50-20",
            version: "1.0",
          },
        })
      );
    });

    expect(identifySpy).toHaveBeenLastCalledWith("stbd", {
      station: "stbd",
      consoleMode: "observer",
      dive: "AL5393",
      cruise: "AT50-20",
      version: "1.0",
    });
    expect(getObservabilityAttributes()).toEqual({
      "alvin.station": "stbd",
      "alvin.dive": "AL5393",
      "alvin.cruise": "AT50-20",
    });
  });

  test("identifies pilot console immediately when PILOT_MODE is enabled", () => {
    (window as any).PILOT_MODE = true;
    const identifySpy = vi.spyOn(H, "identify").mockImplementation(() => {});
    const store = makeStore();
    store.dispatch(setOwnStationId(STATIONS.PILOT));

    renderWithProviders(<HighlightIdentityListener />, { store });

    expect(identifySpy).toHaveBeenLastCalledWith("pilot", {
      station: "pilot",
      consoleMode: "pilot",
    });
    expect(getObservabilityAttributes()).toEqual({ "alvin.station": "pilot" });
  });
});
