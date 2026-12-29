import { useEffect, useRef } from "react";
import { H } from "highlight.run";
import { getObservabilityAttributes } from "../../lib/observability-context";

const SLEEP_CHECK_INTERVAL_MS = 2000;
const DEEP_SLEEP_DRIFT_MS = 1000;
const HIDDEN_STATE_KEY = "alvin.hidden_state";

function readAndClearHiddenState() {
  try {
    const raw = sessionStorage.getItem(HIDDEN_STATE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(HIDDEN_STATE_KEY);
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function writeHiddenState(hiddenAt, attrs) {
  try {
    sessionStorage.setItem(
      HIDDEN_STATE_KEY,
      JSON.stringify({ hiddenAt, attrs })
    );
  } catch (_) {}
}

function clearHiddenState() {
  try {
    sessionStorage.removeItem(HIDDEN_STATE_KEY);
  } catch (_) {}
}

// Tracks browser-level context that explains apparent network or video drops:
// tab backgrounding, BFCache pagehide/pageshow, manual reload vs. background
// OS tab eviction, offline/online transitions, and device sleep (measuring both
// wall-clock suspension and monotonic uptime drift).
export default function BrowserLifecycleListener() {
  const hiddenSpanRef = useRef(null);

  useEffect(() => {
    let unloading = false;
    const mountWall = Date.now();
    const navType = performance.getEntriesByType("navigation")[0]?.type;

    // Read-once check: if the previous document went hidden without a
    // non-persisted pagehide, the OS evicted/reloaded the backgrounded tab.
    // Does not touch Redux/UI state (refresh still lands on station selector).
    const prevHidden = readAndClearHiddenState();
    if (prevHidden && typeof prevHidden.hiddenAt === "number") {
      const durationMs = Math.max(0, mountWall - prevHidden.hiddenAt);
      const prevAttrs = prevHidden.attrs ?? getObservabilityAttributes();
      H.startManualSpan(
        "browser.tab_evicted_while_hidden",
        {
          startTime: prevHidden.hiddenAt,
          attributes: {
            ...prevAttrs,
            hidden_duration_ms: durationMs,
            ...(navType ? { "navigation.type": navType } : {}),
          },
        },
        (span) => span.end(mountWall)
      );
      H.track("browser.tab_evicted_while_hidden", {
        hidden_duration_ms: durationMs,
        ...(navType ? { navigation_type: navType } : {}),
        ...prevAttrs,
      });
    } else if (navType === "reload") {
      H.track("browser.manual_reload", getObservabilityAttributes());
    }

    const closeHiddenSpan = (endedBy) => {
      if (!hiddenSpanRef.current) return;
      const { span, startedAt } = hiddenSpanRef.current;
      hiddenSpanRef.current = null;
      const now = Date.now();
      span.setAttribute("hidden_duration_ms", now - startedAt);
      if (endedBy) {
        span.setAttribute("ended_by", endedBy);
      }
      span.end(now);
    };

    let lastWallAt = mountWall;
    let lastPerfAt = performance.now();
    const checkForSleep = () => {
      const nowWall = Date.now();
      const nowPerf = performance.now();
      const wallElapsed = nowWall - lastWallAt;
      const perfElapsed = Math.max(0, Math.round(nowPerf - lastPerfAt));
      const deepSleepMs = Math.max(0, wallElapsed - perfElapsed);
      if (deepSleepMs > DEEP_SLEEP_DRIFT_MS) {
        H.startManualSpan(
          "device.sleep_detected",
          {
            startTime: lastWallAt,
            attributes: {
              ...getObservabilityAttributes(),
              "sleep.duration_ms": wallElapsed,
              "sleep.monotonic_ms": perfElapsed,
              "sleep.deep_ms": deepSleepMs,
            },
          },
          (span) => span.end(nowWall)
        );
        H.track("device.sleep_detected", {
          duration_ms: wallElapsed,
          monotonic_ms: perfElapsed,
          deep_sleep_ms: deepSleepMs,
          started_at: lastWallAt,
          resumed_at: nowWall,
          ...getObservabilityAttributes(),
        });
      }
      lastWallAt = nowWall;
      lastPerfAt = nowPerf;
    };

    const onVisibilityChange = () => {
      const state = document.visibilityState;
      if (state === "visible") {
        clearHiddenState();
        checkForSleep();
        closeHiddenSpan();
      }
      const attrs = getObservabilityAttributes();
      H.track("tab.visibility_changed", {
        state,
        ...attrs,
      });
      if (state === "hidden" && !unloading) {
        const startedAt = Date.now();
        writeHiddenState(startedAt, attrs);
        if (!hiddenSpanRef.current) {
          H.startManualSpan(
            "browser.tab_hidden",
            { startTime: startedAt, attributes: attrs },
            (span) => {
              hiddenSpanRef.current = { span, startedAt };
            }
          );
        }
      }
    };

    const onBeforeUnload = () => {
      unloading = true;
      clearHiddenState();
    };

    const onPageHide = (event) => {
      const persisted = Boolean(event.persisted);
      H.track("browser.pagehide", {
        persisted,
        ...getObservabilityAttributes(),
      });
      if (!persisted) {
        unloading = true;
        clearHiddenState();
        closeHiddenSpan("pagehide");
      }
    };

    const onPageShow = (event) => {
      unloading = false;
      clearHiddenState();
      checkForSleep();
      const persisted = Boolean(event.persisted);
      if (persisted) {
        H.track("browser.pageshow", {
          persisted: true,
          ...getObservabilityAttributes(),
        });
      }
    };

    const track = (event) => () => H.track(event, getObservabilityAttributes());
    const onOnline = track("browser.online");
    const onOffline = track("browser.offline");
    const onFreeze = track("browser.freeze");
    const onResume = () => {
      checkForSleep();
      H.track("browser.resume", getObservabilityAttributes());
    };

    const sleepTimer = window.setInterval(checkForSleep, SLEEP_CHECK_INTERVAL_MS);

    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("freeze", onFreeze);
    document.addEventListener("resume", onResume);
    window.addEventListener("beforeunload", onBeforeUnload, true);
    // Capture phase ensures open spans close before Highlight's bubble-phase pagehide forceFlush().
    window.addEventListener("pagehide", onPageHide, true);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      window.clearInterval(sleepTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("freeze", onFreeze);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("beforeunload", onBeforeUnload, true);
      window.removeEventListener("pagehide", onPageHide, true);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      closeHiddenSpan();
    };
  }, []);

  return null;
}
