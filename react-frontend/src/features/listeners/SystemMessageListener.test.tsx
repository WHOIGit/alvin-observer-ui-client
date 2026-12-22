import { afterEach, expect, test } from "vitest";
import React from "react";
import { act, cleanup } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import systemMessagesReducer, {
  selectSystemMessages,
} from "../system-messages/systemMessagesSlice";
import { createMockImagingClient } from "../../../tests/mock-imaging-client";
import { renderWithProviders } from "../../../tests/renderWithProviders";
import SystemMessageListener from "./SystemMessageListener.jsx";

afterEach(cleanup);

test("stores incoming system messages in Redux", () => {
  const client = createMockImagingClient();
  const store = configureStore({
    reducer: { systemMessages: systemMessagesReducer },
  });
  renderWithProviders(<SystemMessageListener />, { store, client });

  act(() => {
    client.emit.systemMessage({
      message: "Recorder unreachable",
      level: "CRITICAL",
      source: "device",
      sticky: true,
    });
  });

  expect(selectSystemMessages(store.getState())).toEqual([
    expect.objectContaining({
      message: "Recorder unreachable",
      level: "CRITICAL",
      source: "device",
      sticky: true,
    }),
  ]);
});
