import { afterEach, describe, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";

import cameraControlsReducer from "../camera-controls/cameraControlsSlice";
import systemMessagesReducer, {
  selectSystemMessages,
} from "../system-messages/systemMessagesSlice";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import ConnectionStatusListener from "./ConnectionStatusListener.jsx";

afterEach(() => {
  cleanup();
});

function makeStore() {
  return configureStore({
    reducer: {
      cameraControls: cameraControlsReducer,
      systemMessages: systemMessagesReducer,
    },
  });
}

describe("ConnectionStatusListener", () => {
  test("posts a CRITICAL alert when the connection drops", () => {
    const client = createFakeImagingClient();
    const store = makeStore();
    const { unmount } = renderWithProviders(
      <ConnectionStatusListener station={STATIONS.STARBOARD} />,
      { store, client }
    );

    const starboard = client.station(STATIONS.STARBOARD);
    expect(starboard.pinCount).toBe(1);
    expect(selectSystemMessages(store.getState())).toHaveLength(0);

    act(() => {
      starboard.emitConnectionStatus("disconnected");
    });

    const messages = selectSystemMessages(store.getState());
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      level: "CRITICAL",
      source: "connection",
      sticky: true,
    });
    expect(messages[0].message).toMatch(/Starboard/);

    unmount();
    expect(starboard.pinCount).toBe(0);
  });

  test("does not duplicate the alert while the outage continues", () => {
    const client = createFakeImagingClient();
    const store = makeStore();
    renderWithProviders(
      <ConnectionStatusListener station={STATIONS.STARBOARD} />,
      { store, client }
    );

    const starboard = client.station(STATIONS.STARBOARD);
    act(() => {
      starboard.emitConnectionStatus("error");
      starboard.emitConnectionStatus("error");
      starboard.emitConnectionStatus("disconnected");
    });

    expect(
      selectSystemMessages(store.getState()).filter(
        (m) => m.level === "CRITICAL"
      )
    ).toHaveLength(1);
  });

  test("clears the alert and posts a recovery notice on reconnect", () => {
    const client = createFakeImagingClient();
    const store = makeStore();
    renderWithProviders(
      <ConnectionStatusListener station={STATIONS.STARBOARD} />,
      { store, client }
    );

    const starboard = client.station(STATIONS.STARBOARD);
    act(() => {
      starboard.emitConnectionStatus("disconnected");
    });
    act(() => {
      starboard.emitConnectionStatus("connected");
    });

    const messages = selectSystemMessages(store.getState());
    // The loss alert is dismissed; an INFO recovery notice remains.
    expect(messages.filter((m) => m.level === "CRITICAL")).toHaveLength(0);
    expect(messages.filter((m) => m.level === "INFO")).toHaveLength(1);
  });

  test("stays silent on a clean first connect", () => {
    const client = createFakeImagingClient();
    const store = makeStore();
    renderWithProviders(
      <ConnectionStatusListener station={STATIONS.STARBOARD} />,
      { store, client }
    );

    act(() => {
      client.station(STATIONS.STARBOARD).emitConnectionStatus("connected");
    });

    expect(selectSystemMessages(store.getState())).toHaveLength(0);
  });
});
