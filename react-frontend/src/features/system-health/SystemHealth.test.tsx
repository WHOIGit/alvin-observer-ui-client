import { afterEach, beforeEach, expect, test, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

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

test("computes feed and drawer check ages accurately when iPad and server clocks are unsynchronized", () => {
  // iPad clock lags AIS server clock by 10 minutes (iPad = 14:50:00Z, server = 15:00:00Z).
  vi.setSystemTime(new Date("2026-12-28T14:50:00Z"));
  renderHealthView();

  emitSocketSnapshot({
    schema_version: 1,
    generated_at: "2026-12-28T15:00:00Z",
    overall: "warn",
    services: [
      {
        id: "host-disk",
        label: "/data RAID0",
        status: "warn",
        checked_at: "2026-12-28T14:59:53Z", // 7s before server generated_at
        detail: "81% full",
      },
    ],
    paths: [],
  });

  expect(screen.getByText("updated 0s ago")).toBeTruthy();

  // Open detail drawer on the service card: probe age is 7s on arrival.
  act(() => {
    fireEvent.click(screen.getByText("/data RAID0"));
  });
  expect(screen.getByText("7s ago")).toBeTruthy();

  // Feed dies: 16s later on the iPad (14:50:16Z, still >9m behind server
  // generated_at), feed age must read "updated 16s ago" (not "updated 0s ago")
  // and drawer probe age must read "23s ago".
  act(() => {
    vi.advanceTimersByTime(16_000);
  });
  expect(screen.getByText(/Health feed stale/i)).toBeTruthy();
  expect(screen.getByText("updated 16s ago")).toBeTruthy();
  expect(screen.getByText("23s ago")).toBeTruthy();

  // Now simulate the opposite skew: iPad clock is 10 minutes AHEAD of server
  // (server generated_at = 14:40:20Z while iPad is at 14:50:16Z).
  emitSocketSnapshot({
    schema_version: 1,
    generated_at: "2026-12-28T14:40:20Z",
    overall: "ok",
    services: [
      {
        id: "host-disk",
        label: "/data RAID0",
        status: "ok",
        checked_at: "2026-12-28T14:40:18Z", // 2s before server generated_at
        detail: "70% full",
      },
    ],
    paths: [],
  });

  act(() => {
    fireEvent.click(screen.getAllByText("/data RAID0")[0]);
  });
  expect(screen.queryByText(/Health feed stale/i)).toBeNull();
  expect(screen.getByText("updated 0s ago")).toBeTruthy();
  expect(screen.getByText("2s ago")).toBeTruthy();
});

test("HealthDetailDrawer resolves live check and service updates by ID while open", () => {
  renderHealthView();

  emitSocketSnapshot({
    schema_version: 1,
    generated_at: "2026-12-28T15:00:00Z",
    overall: "fault",
    services: [],
    paths: [
      {
        id: "port_prores_rec",
        label: "port ProRes",
        kind: "recorder",
        station: "port",
        in_use: true,
        rollup: "fault",
        endpoint: { host: "10.0.0.12", port: 9993, proto: "tcp" },
        checks: [
          {
            id: "free_space",
            label: "free space",
            status: "fault",
            checked_at: "2026-12-28T14:59:50Z", // 10s old at generation
            detail: "2% free",
            value: 2,
            remediation: "swap SSD",
          },
        ],
      },
    ],
  });

  // Click the matrix cell to open HealthDetailDrawer.
  act(() => {
    fireEvent.click(screen.getByTitle("2% free"));
  });

  expect(screen.getByText("2% free")).toBeTruthy();
  expect(screen.getByText("swap SSD")).toBeTruthy();
  expect(screen.getByText("10s ago")).toBeTruthy();

  // 2s later, a fresh snapshot arrives where the check recovered and was
  // re-probed 1s before generation.
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  emitSocketSnapshot({
    schema_version: 1,
    generated_at: "2026-12-28T15:00:02Z",
    overall: "ok",
    services: [],
    paths: [
      {
        id: "port_prores_rec",
        label: "port ProRes",
        kind: "recorder",
        station: "port",
        in_use: true,
        rollup: "ok",
        endpoint: { host: "10.0.0.12", port: 9993, proto: "tcp" },
        checks: [
          {
            id: "free_space",
            label: "free space",
            status: "ok",
            checked_at: "2026-12-28T15:00:01Z", // 1s old at generation
            detail: "94% free",
            value: 94,
            remediation: null,
          },
        ],
      },
    ],
  });

  // Drawer updates live in place instead of staying frozen on the click-time object.
  expect(screen.getByText("94% free")).toBeTruthy();
  expect(screen.queryByText("2% free")).toBeNull();
  expect(screen.queryByText("swap SSD")).toBeNull();
  expect(screen.getByText("1s ago")).toBeTruthy();
});
