// This code is run before each test file.

import { initInterceptor } from "./ws-interceptor";

// Initialize the WebSocket interceptor once. This must be done before any
// imported modules take any references to the real WebSocket APIs.
initInterceptor();

// Populate settings used for Socket.IO connections
window.WS_ENDPOINTS = {
  "1":   { server: "http://example.invalid", path: "/imaging-server/" },
  "1.5": { server: "http://example.invalid", path: "/api/v1.5/" },
};

// jsdom leaves HTMLMediaElement.play() unimplemented (returning undefined) and
// omits MediaStream, both of which MobileSafari always provides.
HTMLMediaElement.prototype.play = () => Promise.resolve();
if (!globalThis.MediaStream) {
  class FakeMediaStream extends EventTarget {
    tracks: EventTarget[] = [];
    getTracks() {
      return this.tracks;
    }
    addTrack(track: EventTarget) {
      this.tracks.push(track);
    }
    removeTrack(track: EventTarget) {
      this.tracks = this.tracks.filter((t) => t !== track);
    }
  }
  globalThis.MediaStream = FakeMediaStream as unknown as typeof MediaStream;
}
