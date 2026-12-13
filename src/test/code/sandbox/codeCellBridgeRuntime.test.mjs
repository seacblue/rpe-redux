/**
 * Runtime bridge tests for CodeCell method registration, LibraryProjectHandle
 * proxying, >2MB binary chunk round-trips, and real worker-to-host RPC wiring.
 *
 * Exercises the production bridge functions (`resolveSandboxApiPath`,
 * `encodeBridgeResult`, `decodeBridgeArgs`, `createSandboxLibraryProjectHandleTable`,
 * `dispatchLibraryProjectBridgeCall`) directly and couples them with the real
 * `CELL_WORKER_SOURCE` running in a Node worker thread.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { createChart } from "../../../core/global/chart/chart.ts";
import { createChartApi } from "../../../core/edit/chart/api.ts";
import { evaluatePreviewFrameData } from "../../../core/edit/preview/frameData.ts";
import {
  CODE_CELL_METHODS,
  ExtensionMethodRegistrationError,
  lookupCellMethod,
  lookupMethod,
} from "../../../core/extensions/methodRegistry.ts";
import { buildCodeCellSource } from "../../../core/codecell/runtime.ts";
import { CELL_WORKER_SOURCE } from "../../../core/codecell/workerSource.ts";
import {
  BRIDGE_BINARY_CHUNK_SIZE,
  BRIDGE_BINARY_CHUNK_THRESHOLD,
  BridgeBudgetError,
  createBridgeBudget,
  createSandboxLibraryProjectHandleTable,
  decodeBridgeArgs,
  dispatchLibraryProjectBridgeCall,
  encodeBridgeResult,
  isLibraryProjectHandle,
  resolveSandboxApiPath,
} from "../../../frontend/platform/sandboxBridge.ts";

const WORKER_PRELUDE = `
const { parentPort } = require("node:worker_threads");
globalThis.self = globalThis;
const cellListeners = [];
globalThis.addEventListener = (type, listener) => {
  if (type === "message") {
    cellListeners.push(listener);
  }
};
globalThis.postMessage = (message) => parentPort.postMessage(message);
parentPort.on("message", (data) => {
  for (const listener of cellListeners) {
    listener({ data, source: parentPort });
  }
});
`;

const MANIFEST = Object.freeze({
  id: "cell.bridge.test",
  name: "Bridge test cell",
  version: "0.0.0",
  kind: "extension",
  engines: { "rpe-redux": 1 },
  capabilities: ["document.read", "chart.read", "preview.read", "library.read", "assets.write"],
});

/** Encode a module as a data URL for dynamic import in the worker. */
function moduleUrl(source) {
  return `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
}

/** Resolve a promise or fail loudly if the worker hangs. */
function withDeadline(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
      timer.unref?.();
    }),
  ]);
}

/** Build a realistic mock `LibraryProjectHandle` backed by an in-memory asset map. */
function createMemoryLibraryProject(id, initialAssets = new Map()) {
  const assets = new Map(initialAssets);
  return Object.freeze({
    id,
    get: async () => ({ ok: true, value: { id, name: `Project ${id}` } }),
    update: async () => {
      const error = new Error("Extension capability is not granted: library.write");
      error.code = "capabilityDenied";
      throw error;
    },
    remove: async () => {
      const error = new Error("Extension capability is not granted: library.write");
      error.code = "capabilityDenied";
      throw error;
    },
    duplicate: async () => {
      const error = new Error("Extension capability is not granted: library.write");
      error.code = "capabilityDenied";
      throw error;
    },
    assets: async () => ({
      ok: true,
      value: [...assets.entries()].map(([name, bytes]) => ({
        name,
        size: bytes.byteLength,
      })),
    }),
    asset: async (name) => {
      const bytes = assets.get(name);
      if (!bytes) {
        return { ok: false, error: { code: "not_found", message: `Missing asset: ${name}` } };
      }
      return { ok: true, value: new Uint8Array(bytes) };
    },
    addAsset: async (name, bytes) => {
      assets.set(name, new Uint8Array(bytes));
      return { ok: true, value: { name, size: bytes.byteLength } };
    },
    removeAsset: async (name) => {
      const existed = assets.delete(name);
      return { ok: true, value: existed };
    },
    revisions: async () => ({ ok: true, value: { items: [], nextCursor: null } }),
    revisionsAll: async () => ({ ok: true, value: { revisions: [], snapshotToken: "tok" } }),
    createRevision: async () => {
      const error = new Error("Extension capability is not granted: library.write");
      error.code = "capabilityDenied";
      throw error;
    },
    revision: async () => ({ ok: true, value: null }),
    removeRevision: async () => {
      const error = new Error("Extension capability is not granted: library.write");
      error.code = "capabilityDenied";
      throw error;
    },
  });
}

test("lookupCellMethod and resolveSandboxApiPath expose the 6 CodeCell methods while package mode rejects them", () => {
  assert.equal(CODE_CELL_METHODS.length, 6);

  const cellPaths = [
    ["capabilities"],
    ["chart", "snapshot"],
    ["chart", "metadata"],
    ["preview", "frame"],
    ["preview", "frameData"],
    ["hitTest", "geometry"],
  ];

  const fakeApi = {
    capabilities: () => ["document.read", "chart.read"],
    chart: {
      snapshot: () => ({ ok: true, value: {} }),
      metadata: () => ({ ok: true, value: {} }),
      lineSummaries: () => ({ ok: true, value: [] }),
      secretInternal: () => null,
    },
    preview: {
      frame: () => ({ ok: true, value: {} }),
      frameData: () => ({ ok: true, value: {} }),
    },
    hitTest: {
      geometry: () => ({ ok: true, value: {} }),
    },
    transaction: {
      undoSelf: () => ({ ok: true, value: { changed: false } }),
    },
  };

  for (const path of cellPaths) {
    const handle = path.length === 1 ? "" : path[0];
    const member = path.length === 1 ? path[0] : path.slice(1).join(".");
    assert.equal(
      lookupMethod(handle, member),
      undefined,
      `${path.join(".")} must stay out of package registry`,
    );
    assert.ok(
      lookupCellMethod(handle, member),
      `${path.join(".")} must be registered for CodeCell`,
    );

    const resolved = resolveSandboxApiPath(fakeApi, path, true);
    assert.equal(resolved.label, path.join("."));
    assert.equal(typeof resolved.method, "function");

    assert.throws(
      () => resolveSandboxApiPath(fakeApi, path, false),
      (error) =>
        error instanceof ExtensionMethodRegistrationError &&
        error.code === "methodNotRegistered" &&
        error.path === path.join("."),
    );
  }

  // Package registry includes the new charting methods in both modes.
  assert.equal(
    resolveSandboxApiPath(fakeApi, ["chart", "lineSummaries"], false).label,
    "chart.lineSummaries",
  );
  assert.equal(
    resolveSandboxApiPath(fakeApi, ["transaction", "undoSelf"], true).label,
    "transaction.undoSelf",
  );

  // Unregistered methods fail in both modes.
  for (const cellMode of [false, true]) {
    assert.throws(
      () => resolveSandboxApiPath(fakeApi, ["chart", "secretInternal"], cellMode),
      ExtensionMethodRegistrationError,
    );
  }
});

test("LibraryProjectHandle crosses the bridge with proxy table registration, whitelist enforcement, and release", async () => {
  let nextId = 1;
  const table = createSandboxLibraryProjectHandleTable(() => nextId++);
  const project = createMemoryLibraryProject("proj-42");

  assert.equal(isLibraryProjectHandle(project), true);
  assert.equal(isLibraryProjectHandle({ id: "not-a-handle" }), false);

  const encodeResult = (value) =>
    encodeBridgeResult(value, {
      libraryProjectHandle: (candidate) =>
        isLibraryProjectHandle(candidate) ? table.encode(candidate) : undefined,
    });
  const decodeArgs = (value) => decodeBridgeArgs(value);

  const encodedA = encodeResult(project);
  const encodedB = encodeResult(project);
  assert.deepEqual(encodedA, encodedB);
  assert.equal(encodedA.id, "proj-42");
  assert.match(encodedA.__libraryProjectHandle, /^library-project:/);

  const bridgeId = encodedA.__libraryProjectHandle;
  const payload = new Uint8Array([10, 20, 30, 40]);
  const added = await dispatchLibraryProjectBridgeCall(
    table,
    [bridgeId, "addAsset", ["cover.png", { __bytes: Array.from(payload) }]],
    decodeArgs,
    encodeResult,
  );
  assert.deepEqual(added, { ok: true, value: { name: "cover.png", size: 4 } });

  const listed = await dispatchLibraryProjectBridgeCall(
    table,
    [bridgeId, "assets", []],
    decodeArgs,
    encodeResult,
  );
  assert.deepEqual(listed, { ok: true, value: [{ name: "cover.png", size: 4 }] });

  // Unregistered or arbitrary methods are rejected before touching the handle.
  await assert.rejects(
    () =>
      dispatchLibraryProjectBridgeCall(
        table,
        [bridgeId, "constructor", []],
        decodeArgs,
        encodeResult,
      ),
    ExtensionMethodRegistrationError,
  );
  await assert.rejects(
    () =>
      dispatchLibraryProjectBridgeCall(
        table,
        [bridgeId, "deleteEverything", []],
        decodeArgs,
        encodeResult,
      ),
    ExtensionMethodRegistrationError,
  );

  // Capability denials propagate from the underlying handle.
  await assert.rejects(
    () =>
      dispatchLibraryProjectBridgeCall(table, [bridgeId, "remove", []], decodeArgs, encodeResult),
    (error) => error.code === "capabilityDenied",
  );

  // Releasing invalidates the marker.
  assert.equal(table.release(bridgeId), true);
  assert.equal(table.release(bridgeId), false);
  await assert.rejects(
    () =>
      dispatchLibraryProjectBridgeCall(table, [bridgeId, "assets", []], decodeArgs, encodeResult),
    /not available/,
  );
});

test("binary bridge round-trips payloads above 2MB (including 12.5MB) via chunks without hitting arrayLength", () => {
  // Small payload keeps inline __bytes format.
  const small = new Uint8Array([1, 2, 3, 4]);
  const encodedSmall = encodeBridgeResult(small);
  assert.ok(Array.isArray(encodedSmall.__bytes));
  assert.deepEqual(Array.from(decodeBridgeArgs(encodedSmall)), [1, 2, 3, 4]);

  // >64KB threshold switches to chunked Uint8Array slices.
  const medium = new Uint8Array(BRIDGE_BINARY_CHUNK_THRESHOLD + 123);
  medium[0] = 5;
  medium[medium.length - 1] = 250;
  const encodedMedium = encodeBridgeResult(medium);
  assert.ok(Array.isArray(encodedMedium.__bytesChunks));
  const decodedMedium = decodeBridgeArgs(encodedMedium);
  assert.equal(decodedMedium.byteLength, medium.byteLength);
  assert.equal(decodedMedium[0], 5);
  assert.equal(decodedMedium[decodedMedium.length - 1], 250);

  // 12.5MB asset crosses both encode and decode cleanly without triggering arrayLength (2_000_000).
  const audioSize = 12_500_000;
  const audio = new Uint8Array(audioSize);
  for (let index = 0; index < audioSize; index += 1_000_000) {
    audio[index] = (index / 1_000_000 + 1) & 0xff;
  }
  audio[audioSize - 1] = 0xfe;

  const encodedAudio = encodeBridgeResult({ name: "song.ogg", bytes: audio });
  assert.ok(Array.isArray(encodedAudio.bytes.__bytesChunks));
  assert.equal(
    encodedAudio.bytes.__bytesChunks.every(
      (chunk) => chunk instanceof Uint8Array && chunk.byteLength <= BRIDGE_BINARY_CHUNK_SIZE,
    ),
    true,
  );
  const decodedAudio = decodeBridgeArgs(encodedAudio);
  assert.equal(decodedAudio.name, "song.ogg");
  assert.equal(decodedAudio.bytes.byteLength, audioSize);
  assert.equal(decodedAudio.bytes[0], 1);
  assert.equal(decodedAudio.bytes[5_000_000], 6);
  assert.equal(decodedAudio.bytes[audioSize - 1], 0xfe);

  // Explicit byte budgets still reject oversized binary transfers.
  assert.throws(
    () => encodeBridgeResult(new Uint8Array(100), {}, createBridgeBudget({ bytes: 32 })),
    (error) => error instanceof BridgeBudgetError && error.kind === "bytes",
  );
  assert.throws(
    () => decodeBridgeArgs(encodedMedium, {}, createBridgeBudget({ binaryBytes: 1024 })),
    (error) => error instanceof BridgeBudgetError && error.kind === "bytes",
  );
});

test("end-to-end worker-to-bridge round-trip runs capabilities, filtered chart.readAll, and 2.5MB library assets", async () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(
    {
      id: "n-tap",
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: 0,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
    {
      id: "n-drag",
      type: 4,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: 100,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
  );
  const chartApi = createChartApi({ chart: () => chart });
  const project = createMemoryLibraryProject("proj-e2e");
  let nextBridgeId = 1;
  const projectTable = createSandboxLibraryProjectHandleTable(() => nextBridgeId++);

  const hostApi = {
    capabilities: () => MANIFEST.capabilities,
    chart: {
      read: (collection, options) => ({ ok: true, value: chartApi.read(collection, options) }),
      snapshot: () => ({ ok: true, value: chartApi.snapshot() }),
      lineSummaries: () => ({ ok: true, value: chartApi.lineSummaries() }),
    },
    preview: {
      frameData: async (request) => ({
        ok: true,
        value: evaluatePreviewFrameData(request, { chart }),
      }),
    },
    library: {
      scope: (id) => (id === project.id ? project : createMemoryLibraryProject(id)),
    },
  };

  const encodeResult = (value) =>
    encodeBridgeResult(value, {
      libraryProjectHandle: (candidate) =>
        isLibraryProjectHandle(candidate) ? projectTable.encode(candidate) : undefined,
    });
  const decodeArgs = (value) => decodeBridgeArgs(value);

  const worker = new Worker(`${WORKER_PRELUDE}\n${CELL_WORKER_SOURCE}`, { eval: true });
  try {
    const result = await withDeadline(
      new Promise((resolve, reject) => {
        worker.on("error", reject);
        worker.on("message", async (message) => {
          if (message.type === "cell-result") {
            resolve(message);
            return;
          }
          if (message.type !== "cell-rpc") {
            return;
          }
          try {
            let value;
            if (message.method === "api.call") {
              const [path, callArgs] = message.args;
              const resolved = resolveSandboxApiPath(hostApi, path, true);
              const decoded = Array.isArray(callArgs) ? decodeArgs(callArgs) : [];
              value = encodeResult(await resolved.method.apply(resolved.target, decoded));
            } else if (message.method === "libraryProject.call") {
              value = await dispatchLibraryProjectBridgeCall(
                projectTable,
                message.args,
                decodeArgs,
                encodeResult,
              );
            } else {
              throw new Error(`Unsupported RPC: ${message.method}`);
            }
            worker.postMessage({ type: "cell-rpc-result", id: message.id, ok: true, value });
          } catch (error) {
            worker.postMessage({
              type: "cell-rpc-result",
              id: message.id,
              ok: false,
              error: {
                name: error.name,
                code: error.code,
                message: error.message,
              },
            });
          }
        });

        worker.postMessage({
          type: "cell-init",
          sourceUrl: moduleUrl(
            buildCodeCellSource(
              `
              const caps = await redux.capabilities();
              const taps = await redux.chart.readAll("notes", { limit: 1, noteType: 1 });
              const summaries = await redux.chart.lineSummaries();
              const frameData = await redux.preview.frameData({
                fromBeat: [1, 0, 1],
                toBeat: [2, 0, 1],
                stepBeats: [0, 1, 2],
                include: ["lines", "notes", "timing"],
              });
              const handle = await redux.library.scope("proj-e2e");
              const largeBytes = new Uint8Array(2_500_000);
              largeBytes[0] = 17;
              largeBytes[1_234_567] = 88;
              largeBytes[largeBytes.length - 1] = 201;
              await handle.addAsset("track.ogg", largeBytes);
              const roundTrip = await handle.asset("track.ogg");
              return {
                caps,
                tapCount: taps.ok ? taps.value.length : -1,
                tapId: taps.ok ? taps.value[0]?.id : null,
                summaryCount: summaries.ok ? summaries.value.length : -1,
                frameDataFrames: frameData.ok ? frameData.value.frames.length : -1,
                frameDataBeat: frameData.ok ? frameData.value.frames[1]?.beat : null,
                assetBytes: roundTrip.ok ? roundTrip.value.byteLength : -1,
                checksum: roundTrip.ok
                  ? [roundTrip.value[0], roundTrip.value[1_234_567], roundTrip.value[roundTrip.value.length - 1]]
                  : null,
              };
              `,
              "bridge-e2e",
            ),
          ),
          manifest: MANIFEST,
          input: null,
          version: "1.0.0",
        });
      }),
      10_000,
      "worker-to-bridge e2e",
    );

    assert.equal(result.ok, true);
    assert.deepEqual(result.value, {
      caps: [...MANIFEST.capabilities],
      tapCount: 1,
      tapId: "n-tap",
      summaryCount: chart.judgeLineList.length,
      frameDataFrames: 3,
      frameDataBeat: [1, 1, 2],
      assetBytes: 2_500_000,
      checksum: [17, 88, 201],
    });
  } finally {
    projectTable.clear();
    await worker.terminate();
  }
});
