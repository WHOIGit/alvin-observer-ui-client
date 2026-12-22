// React bindings for the imaging-client library. These hooks are the only
// bridge between the UI and the network layer: components get a station and
// issue semantic commands on it, and listeners subscribe to typed channels
// with plain callbacks. Nothing at this level knows the wire protocol.

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { getSharedImagingClient } from "../lib/imaging-client";

const ImagingClientContext = createContext(null);

export function ImagingClientProvider({ client, children }) {
  return React.createElement(
    ImagingClientContext.Provider,
    { value: client },
    children
  );
}

export function useImagingClient() {
  return useContext(ImagingClientContext) ?? getSharedImagingClient();
}

// Keeps the latest callback in a ref so subscriptions survive re-renders
// without re-subscribing.
function useStableHandler(callback) {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);
  return useMemo(
    () => (message) => {
      if (callbackRef.current) {
        callbackRef.current(message);
      }
    },
    []
  );
}

function makeStationChannelHook(channelName) {
  return function useStationChannel(observerSide, callback) {
    const client = useImagingClient();
    const handler = useStableHandler(callback);
    useEffect(() => {
      // null/undefined means "no station" — subscribe nowhere rather than
      // letting the station lookup coerce it to the pilot.
      if (observerSide == null) return undefined;
      return client.station(observerSide)[channelName](handler);
    }, [client, observerSide, handler]);
  };
}

function makeClientChannelHook(channelName) {
  return function useClientChannel(callback) {
    const client = useImagingClient();
    const handler = useStableHandler(callback);
    useEffect(() => client[channelName](handler), [client, handler]);
  };
}

// Station-scoped channels
export const useCamHeartbeat = makeStationChannelHook("onCamHeartbeat");
export const useRecorderHeartbeat = makeStationChannelHook("onRecorderHeartbeat");
export const useRecordingStarted = makeStationChannelHook("onRecordingStarted");
export const useConnectionStatus = makeStationChannelHook("onConnectionStatus");
export const useCameraList = makeStationChannelHook("onCameraList");
export const useRouterInputs = makeStationChannelHook("onRouterInputs");
export const useRouterOutputs = makeStationChannelHook("onRouterOutputs");
export const useCameraSettings = makeStationChannelHook("onCameraSettings");

// Like the other station-channel hooks, but with an optional stable predicate
// that filters results at the source (see Station.onCommandResult). Pass a
// module-level predicate so the subscription identity stays stable.
export function useCommandResult(observerSide, callback, shouldDeliver) {
  const client = useImagingClient();
  const handler = useStableHandler(callback);
  useEffect(() => {
    if (observerSide == null) return undefined;
    return client.station(observerSide).onCommandResult(handler, shouldDeliver);
  }, [client, observerSide, handler, shouldDeliver]);
}

// Vehicle-wide channels
export const useNavHeartbeat = makeClientChannelHook("onNavHeartbeat");
export const useSensorHeartbeat = makeClientChannelHook("onSensorHeartbeat");
export const useSystemMessage = makeClientChannelHook("onSystemMessage");
