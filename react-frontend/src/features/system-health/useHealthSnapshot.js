// System health data hook. Subscribes to the alvin-vitals HealthSnapshot event
// via vitals-client (REST GET /health as fallback) and stores the latest
// document plus its arrival time so the view can detect a stale feed.
import { useCallback, useEffect, useRef, useState } from "react";
import { MOCK_HEALTH, VITALS_REST_URL } from "../../config";
import {
  fetchHealthSnapshot,
  subscribeHealthSnapshot,
} from "../../lib/vitals-client";
import HEALTH_FIXTURE from "./healthFixture";

// How often the REST fallback polls, and how recent a socket push must be to
// suppress that poll (socket is preferred, REST only fills gaps).
const REST_POLL_MS = 10000;
const SOCKET_FRESH_MS = 8000;
// Mock keepalive cadence — re-stamps the fixture so the preview stays "live".
const MOCK_KEEPALIVE_MS = 5000;

export default function useHealthSnapshot() {
  const [document, setDocument] = useState(MOCK_HEALTH ? HEALTH_FIXTURE : null);
  const [receivedAt, setReceivedAt] = useState(MOCK_HEALTH ? Date.now() : null);
  const lastSocketAtRef = useRef(0);

  const store = useCallback((doc, viaSocket) => {
    if (!doc) return;
    if (viaSocket) lastSocketAtRef.current = Date.now();
    setDocument(doc);
    setReceivedAt(Date.now());
  }, []);

  // --- Socket push (preferred) ---
  const storeRef = useRef(store);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  useEffect(() => {
    if (MOCK_HEALTH) return undefined;
    return subscribeHealthSnapshot((doc) => storeRef.current(doc, true));
  }, []);

  // --- REST fallback poll (only when the socket has gone quiet) ---
  useEffect(() => {
    if (MOCK_HEALTH || !VITALS_REST_URL) return undefined;
    let cancelled = false;

    const poll = async () => {
      if (Date.now() - lastSocketAtRef.current < SOCKET_FRESH_MS) return;
      try {
        const doc = await fetchHealthSnapshot(VITALS_REST_URL);
        if (doc && !cancelled) store(doc, false);
      } catch (_) {
        // Leave the last document in place; staleness will grey the view.
      }
    };

    poll();
    const id = window.setInterval(poll, REST_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [store]);

  // --- Mock keepalive: keep the fixture fresh so the preview doesn't grey ---
  useEffect(() => {
    if (!MOCK_HEALTH) return undefined;
    const id = window.setInterval(() => {
      const nowIso = new Date().toISOString();
      store(
        {
          ...HEALTH_FIXTURE,
          generated_at: nowIso,
          sources: {
            ...HEALTH_FIXTURE.sources,
            vitals: { ...HEALTH_FIXTURE.sources.vitals, generated_at: nowIso },
          },
        },
        false
      );
    }, MOCK_KEEPALIVE_MS);
    return () => window.clearInterval(id);
  }, [store]);

  return { document, receivedAt };
}
