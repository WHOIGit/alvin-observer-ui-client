# Repository Guidelines

## Project Structure & Module Organization
This repo hosts multiple services. The primary UI lives in `react-frontend/` and is a Vite + React app.
- `react-frontend/src/` React components, hooks, Redux store, and feature modules.
- `react-frontend/src/features/` domain UI (observer, pilot, camera-controls, listeners).
- `react-frontend/tests/` integration harnesses and shared test helpers.
- `compose/` Docker/Nginx assets used by `docker-compose.yml`.
- Root config and scripts (for example, `configEnv-pilot.js`, `configEnv-observer.js`, `docker-build-prod-image.sh`).

## Build, Test, and Development Commands
Run these from the noted directory.
```sh
# repo root
docker-compose up        # start all services in a dev network

# react-frontend/
npm install              # install dependencies
npm run dev              # local dev server (Vite)
npm run build            # production build
npm run preview          # serve the build locally
npm run test             # vitest run
```

## Coding Style & Naming Conventions
- Indentation: 2 spaces in JS/JSX/TSX (match existing files).
- Components/hooks: `PascalCase` for components, `useThing` for hooks.
- Tests: colocate with source (`*.test.tsx`) or place in `react-frontend/tests/`.
- Keep changes focused; avoid reformatting unrelated code.

## Testing Guidelines
Tests run with Vitest. Prefer adding coverage for new hooks/components.
- Unit/component tests: `react-frontend/src/**/**/*.test.tsx`.
- Shared/test harnesses: `react-frontend/tests/`.
Run locally with `npm run test` from `react-frontend/`.

## Commit & Pull Request Guidelines
Recent history uses short, imperative summaries (e.g., “Add …”, “Adopt …”).
- Write commit messages as a single concise, imperative line (no multi-line commit bodies), with each commit scoped to one logical, independent change.
- PRs should describe the UI/behavior change, link issues if relevant, and include screenshots/GIFs for visual updates.

## Configuration Notes
Runtime config is injected via `react-frontend/public/configEnv.js` and production templates under `configEnv-*.js`. When changing config keys, update both the runtime file and any docker/runtime usage.

## Observability
Frontend telemetry uses `highlight.run` and `@opentelemetry/api`, proxied same-origin through `/gaslight/` for air-gapped operation.
- **Instrument at boundaries, not in UI controls**: DOM replay and OTel auto-instrumentation already record clicks and `fetch` calls. Place manual instrumentation in I/O and lifecycle layers (`src/lib/`, `src/utils/webrtcplayer.js`, `WebRtcProvider.jsx`, `src/features/listeners/`), not as click breadcrumbs in control components.
- **Attribution**: Spread `getObservabilityAttributes()` (`alvin.station`, `alvin.dive`, `alvin.cruise`) onto new manual spans and `H.track` / `H.consumeError` payloads. Update `HighlightIdentityListener` and `src/lib/observability-context.ts` if session identity fields change.
- **Discrete commands & REST actions**: Wrap new client operations in `H.startSpan`, set `SpanStatusCode.ERROR` and call `H.consumeError` on failure, and treat `AbortError`s as aborted rather than errors.
- **Continuous controls**: Emit one parent span per gesture (`imaging.gesture.<name>`) with aggregate counters (`tick_count`, `error_count`)—never a sub-span per tick.
- **Backend trace correlation**: When `HIGHLIGHT_CONFIG.propagateWsTraceContext` is enabled (default `true`), `imaging-client` passes `highlightSessionId` in Socket.IO `auth` and injects W3C trace context plus `highlight.session_id` baggage into an isolated `_trace` map on outgoing `newCameraCommand` payloads—never top-level ICS command fields.
- **Outages, errors, and page lifecycle**: Record transport drops with `H.startManualSpan` (`<transport>.outage`) using explicit `Date.now()` `startTime`/`endTime`, close open manual spans in a capture-phase `pagehide` (`!event.persisted`) handler before OTel flushes, and report non-bubbling DOM/transport errors via `H.consumeError` (throttled when retryable) rather than `console.error`.
- **MobileSafari clocks & iframes**: Detect hardware sleep via wall-clock minus `performance.now()` drift—not raw timer gaps, since MobileSafari freezes timers in awake hidden tabs. Keep third-party iframes (`Sealog`) marked with `highlight-block`.
