import AppPilot from "./AppPilot.jsx";
import AppObserver from "./AppObserver.jsx";
import HighlightErrorBoundary from "./components/HighlightErrorBoundary.jsx";
import BrowserLifecycleListener from "./features/listeners/BrowserLifecycleListener.jsx";
import HighlightIdentityListener from "./features/listeners/HighlightIdentityListener.jsx";
import SystemMessageListener from "./features/listeners/SystemMessageListener.jsx";
import { WebRtcProvider } from "./features/camera-controls/WebRtcProvider.jsx";

export default function App() {
  return (
    <>
      <SystemMessageListener />
      <HighlightIdentityListener />
      <BrowserLifecycleListener />
      <WebRtcProvider>
        {window.PILOT_MODE === true ? (
          <HighlightErrorBoundary>
            <AppPilot />
          </HighlightErrorBoundary>
        ) : (
          <AppObserver />
        )}
      </WebRtcProvider>
    </>
  );
}
