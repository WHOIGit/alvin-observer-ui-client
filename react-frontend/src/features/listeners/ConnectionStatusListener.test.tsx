import { afterEach, describe, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import cameraControlsReducer from "../camera-controls/cameraControlsSlice";
import systemMessagesReducer, {
  selectSystemMessages,
} from "../system-messages/systemMessagesSlice";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import { STATIONS } from "../../lib/imaging-client";
import ConnectionStatusListener from "./ConnectionStatusListener.jsx";

afterEach(cleanup);

function setup() {
  const client = createMockImagingClient();
  const store = configureStore({
    reducer: {
      cameraControls: cameraControlsReducer,
      systemMessages: systemMessagesReducer,
    },
  });
  renderWithProviders(<ConnectionStatusListener station={STATIONS.STARBOARD} />, {
    store,
    client,
  });
  const emitStatus = (status: "connected" | "disconnected" | "error") =>
    act(() => client.station(STATIONS.STARBOARD).emit.connectionStatus({ status }));
  return { store, client, emitStatus };
}

describe("ConnectionStatusListener", () => {
  test("posts a CRITICAL alert when the connection drops", () => {
    const { store, emitStatus } = setup();
    expect(selectSystemMessages(store.getState())).toHaveLength(0);

    emitStatus("disconnected");

    const messages = selectSystemMessages(store.getState());
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      level: "CRITICAL",
      source: "connection",
      sticky: true,
    });
    expect(messages[0].message).toMatch(/Starboard/);
  });

  test("does not duplicate the alert while the outage continues", () => {
    const { store, client } = setup();
    const station = client.station(STATIONS.STARBOARD);

    act(() => {
      station.emit.connectionStatus({ status: "error" });
      station.emit.connectionStatus({ status: "error" });
      station.emit.connectionStatus({ status: "disconnected" });
    });

    expect(
      selectSystemMessages(store.getState()).filter((m) => m.level === "CRITICAL")
    ).toHaveLength(1);
  });

  test("clears the alert and posts a recovery notice on reconnect", () => {
    const { store, emitStatus } = setup();

    emitStatus("disconnected");
    emitStatus("connected");

    const messages = selectSystemMessages(store.getState());
    expect(messages.filter((m) => m.level === "CRITICAL")).toHaveLength(0);
    expect(messages.filter((m) => m.level === "INFO")).toHaveLength(1);
  });

  test("stays silent on a clean first connect", () => {
    const { store, emitStatus } = setup();

    emitStatus("connected");

    expect(selectSystemMessages(store.getState())).toHaveLength(0);
  });
});
