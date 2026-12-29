import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";

type SnapshotHandler = (doc: unknown) => void;

let socketListeners: Set<SnapshotHandler>;
let fetchHealthImpl: () => Promise<unknown>;
let configuredFlag: boolean;
let restUrlValue: string | null;

vi.mock("../../lib/vitals-client", () => ({
  subscribeHealthSnapshot: (cb: SnapshotHandler) => {
    socketListeners.add(cb);
    return () => {
      socketListeners.delete(cb);
    };
  },
  fetchHealthSnapshot: () => fetchHealthImpl(),
  getVitalsRestUrl: () => restUrlValue,
  isVitalsConfigured: () => configuredFlag,
}));

import { HealthProvider, useHealthContext } from "./HealthContext";
import SystemHealthPanel from "./SystemHealthPanel";

function emitSocketSnapshot(doc: unknown) {
  act(() => {
    for (const cb of socketListeners) {
      cb(doc);
    }
  });
}

function OverallProbe() {
  const health = useHealthContext();
  return (
    <div data-testid="overall-probe">
      {health?.overall === null ? "null" : String(health?.overall)}
    </div>
  );
}

function renderHealthView() {
  return render(
    <HealthProvider>
      <OverallProbe />
      <SystemHealthPanel />
    </HealthProvider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  socketListeners = new Set();
  fetchHealthImpl = async () => null;
  configuredFlag = true;
  restUrlValue = "https://128.128.184.62/vitals";
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("REST fallback returning an unchanged generated_at does not suppress staleness", async () => {
  const frozenDoc = {
    schema_version: 1,
    generated_at: "2026-12-28T15:00:00Z",
    overall: "ok",
    services: [
      {
        id: "suboptica",
        label: "Suboptica",
        status: "ok",
        checked_at: "2026-12-28T14:59:58Z",
        detail: "healthy",
      },
    ],
    paths: [],
  };

  fetchHealthImpl = async () => frozenDoc;
  renderHealthView();

  // Flush initial REST poll on mount.
  await act(async () => {
    await Promise.resolve();
  });

  expect(screen.getByTestId("overall-probe").textContent).toBe("ok");
  expect(screen.queryByText(/Health feed stale/i)).toBeNull();

  // At t = 10s, REST fallback polls GET /health and receives the exact same
  // cached document (generated_at unchanged), as happens when alvin-vitals's
  // aggregate loop stalls.
  await act(async () => {
    vi.advanceTimersByTime(10_000);
    await Promise.resolve();
  });
  expect(screen.getByTestId("overall-probe").textContent).toBe("ok");

  // Past the 15s staleness TTL (t = 16s), the feed MUST go stale despite the
  // 10s REST poll and even if a socket reconnect replays the frozen snapshot.
  emitSocketSnapshot(frozenDoc);
  await act(async () => {
    vi.advanceTimersByTime(6_000);
    await Promise.resolve();
  });

  expect(screen.getByTestId("overall-probe").textContent).toBe("unknown");
  expect(screen.getByText(/Health feed stale/i)).toBeTruthy();

  // Once a newly generated document arrives, staleness clears immediately.
  emitSocketSnapshot({
    ...frozenDoc,
    generated_at: "2026-12-28T15:00:16Z",
  });
  expect(screen.getByTestId("overall-probe").textContent).toBe("ok");
  expect(screen.queryByText(/Health feed stale/i)).toBeNull();
});

test("unreachable alvin-vitals degrades overall to unknown after startup grace window and normalizes unknown status strings", async () => {
  fetchHealthImpl = async () => null;
  renderHealthView();

  await act(async () => {
    await Promise.resolve();
  });

  // During initial startup (< 15s), overall stays null so the SYSTEM tab does
  // not flash an alarm before the first snapshot arrives.
  expect(screen.getByTestId("overall-probe").textContent).toBe("null");
  expect(screen.getByText("Waiting for system health feed…")).toBeTruthy();

  act(() => {
    vi.advanceTimersByTime(14_000);
  });
  expect(screen.getByTestId("overall-probe").textContent).toBe("null");

  // Past 15s with no snapshot, overall degrades to "unknown" so SystemTabLabel
  // lights the grey "?" badge instead of looking identical to OK.
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  expect(screen.getByTestId("overall-probe").textContent).toBe("unknown");
  expect(
    screen.getByText("Health feed unavailable — no data from alvin-vitals.")
  ).toBeTruthy();

  // An unrecognized overall string in a snapshot also normalizes to "unknown".
  emitSocketSnapshot({
    schema_version: 1,
    generated_at: "2026-12-28T15:00:16Z",
    overall: "unexpected_status",
    services: [],
    paths: [],
  });
  expect(screen.getByTestId("overall-probe").textContent).toBe("unknown");
});
