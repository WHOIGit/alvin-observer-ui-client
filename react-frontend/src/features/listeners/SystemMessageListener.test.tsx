import { afterEach, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import systemMessagesReducer, {
  selectSystemMessages,
} from "../system-messages/systemMessagesSlice";
import { createFakeImagingClient } from "../../../tests/fake-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import SystemMessageListener from "./SystemMessageListener.jsx";

function makeStore() {
  return configureStore({
    reducer: { systemMessages: systemMessagesReducer },
  });
}

afterEach(() => {
  cleanup();
});

test("stores incoming system messages and unsubscribes on unmount", () => {
  const client = createFakeImagingClient();
  const store = makeStore();
  const { unmount } = renderWithProviders(<SystemMessageListener />, {
    store,
    client,
  });

  expect(client.systemPinCount).toBe(1);

  act(() => {
    client.emitSystemMessage({
      message: "Recorder unreachable",
      level: "CRITICAL",
      source: "device",
      sticky: true,
    });
  });

  expect(selectSystemMessages(store.getState())).toHaveLength(1);
  expect(selectSystemMessages(store.getState())[0]).toMatchObject({
    message: "Recorder unreachable",
    level: "CRITICAL",
    source: "device",
    sticky: true,
  });

  unmount();
  expect(client.systemPinCount).toBe(0);

  act(() => {
    client.emitSystemMessage({
      message: "Ignored after unmount",
      level: "WARN",
    });
  });
  expect(selectSystemMessages(store.getState())).toHaveLength(1);
});
