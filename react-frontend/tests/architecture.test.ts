/**
 * Architecture boundary: all network code lives in src/lib/imaging-client,
 * and the application talks to it only through its public entry point.
 * These rules are what make the eventual protocol rewrite a library-internal
 * change instead of an application-wide one.
 */

import { expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Vitest runs with the package root as its working directory.
const SRC_DIR = path.resolve(process.cwd(), "src");
const TESTS_DIR = path.resolve(process.cwd(), "tests");
const LIB_DIR = path.join(SRC_DIR, "lib", "imaging-client");

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx"]);

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

const isTestFile = (file: string) => /\.test\.[^.]+$/.test(file);
const appFiles = walk(SRC_DIR).filter((file) => !file.startsWith(LIB_DIR));
const nonTestAppFiles = appFiles.filter((file) => !isTestFile(file));
const appTestFiles = appFiles.filter(isTestFile);
const testSupportFiles = walk(TESTS_DIR).filter(
  (file) => path.basename(file) !== "architecture.test.ts"
);

function offenders(
  pattern: RegExp,
  files: string[] = appFiles,
  baseDir: string = SRC_DIR
): string[] {
  return files
    .filter((file) => pattern.test(fs.readFileSync(file, "utf8")))
    .map((file) => path.relative(baseDir, file));
}

// alvin-vitals is a separate vehicle-health service (/vitals/), distinct from
// the imaging-control protocol owned by imaging-client.
const SOCKET_IO_ALLOWLIST = new Set(["lib/vitals-client.js"]);

test("only the imaging-client and vitals-client libraries import socket.io-client", () => {
  const found = offenders(/from\s+["']socket\.io-client["']/).filter(
    (file) => !SOCKET_IO_ALLOWLIST.has(file)
  );
  expect(found).toEqual([]);
});

test("app and test helpers import only the library's public entry point", () => {
  // Deep imports like lib/imaging-client/protocol bypass the public API.
  const deepImport = /from\s+["'][^"']*lib\/imaging-client\/[^"']+["']/;
  expect(offenders(deepImport, appFiles, SRC_DIR)).toEqual([]);
  expect(offenders(deepImport, testSupportFiles, TESTS_DIR)).toEqual([]);
});

// WebRTC video streaming (WHEP/RTSPtoWeb), the host-level /restart service,
// and the alvin-vitals health feed talk to separate backend services, not the
// imaging-control protocol this library owns.
const NETWORK_PRIMITIVE_ALLOWLIST = new Set([
  "lib/restart-client.ts",
  "lib/vitals-client.js",
  "utils/webrtcplayer.js",
]);

test("raw network primitives stay inside the library", () => {
  const found = offenders(
    /\bfetch\s*\(|new\s+WebSocket\s*\(|new\s+RTCPeerConnection\s*\(/
  ).filter((file) => !NETWORK_PRIMITIVE_ALLOWLIST.has(file));
  expect(found).toEqual([]);
});

const SHARED_CLIENT_ALLOWLIST = new Set(["hooks/useImagingClient.js"]);

test("only useImagingClient references getSharedImagingClient in app code", () => {
  const found = offenders(/\bgetSharedImagingClient\b/, nonTestAppFiles).filter(
    (file) => !SHARED_CLIENT_ALLOWLIST.has(file)
  );
  expect(found).toEqual([]);
});

test("app tests exercise the imaging-client contract, not the wire", () => {
  expect(
    offenders(
      /socket\.io-harness|ws-interceptor|socket-user-scenarios|\bNEW_CAMERA_COMMAND_EVENT\b|\bWS_SERVER_NAMESPACE_|\bgetSharedImagingClient\b|\bcreateImagingClient\b|\bemitTo\b|\bstationConnected\b/,
      appTestFiles
    )
  ).toEqual([]);
});
