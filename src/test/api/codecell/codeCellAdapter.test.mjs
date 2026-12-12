/** Code Cell bridge adapter validation, revision pinning, and runtime forwarding. */
import assert from "node:assert/strict";
import test from "node:test";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { connectCodeCellGuide } from "../../../core/edit/codecell/guide.ts";

const revisions = Object.freeze({
  chartFingerprint: "chart-1",
  diskSnapshot: "disk-1",
  generation: 1,
});

const state = () => ({ revisions });

function result(overrides = {}) {
  return {
    ok: true,
    value: 1,
    logs: [],
    durationMs: 1,
    startRevisions: revisions,
    endRevisions: revisions,
    capabilities: [],
    truncated: false,
    ...overrides,
  };
}

test("cell.guide returns the bound Code Cell guide", async () => {
  const dispose = connectCodeCellGuide("# code-cell-guide");
  try {
    const adapter = createCodeCellAdapter({ state });
    const response = await adapter.handle({ method: "cell.guide" });
    assert.deepEqual(response.value, { text: "# code-cell-guide" });
  } finally {
    dispose();
  }
});

test("cell.run forwards the explicit profile and input to the runtime", async () => {
  let request;
  const adapter = createCodeCellAdapter({
    state,
    code: {
      run: async (value) => {
        request = value;
        return result();
      },
    },
  });
  const response = await adapter.handle({
    method: "cell.run",
    params: {
      source: "return input;",
      profile: "read",
      args: { answer: 42 },
      expected: { chartFingerprint: "chart-1" },
      timeoutMs: 1200,
    },
  });
  assert.equal(response.ok, true);
  assert.deepEqual(request, {
    source: "return input;",
    profile: "read",
    args: { answer: 42 },
    expected: { chartFingerprint: "chart-1" },
    timeoutMs: 1200,
  });
});

test("cell.run rejects a stale revision before starting the runtime", async () => {
  let runs = 0;
  const adapter = createCodeCellAdapter({
    state,
    code: {
      run: async () => {
        runs += 1;
        return result();
      },
    },
  });
  const response = await adapter.handle({
    method: "cell.run",
    params: { source: "return 1;", expected: { chartFingerprint: "old" } },
  });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "stale_read");
  assert.equal(runs, 0);
});

test("retired protocol methods are rejected", async () => {
  const adapter = createCodeCellAdapter({ state });
  const response = await adapter.handle({ method: "tools/list" });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "method_not_allowed");
});

test("script and execution errors stay inside structured ok=true results with top-level logs", async () => {
  for (const code of [
    "timeout",
    "cancelled",
    "syntax",
    "exception",
    "capabilityDenied",
    "runtime",
  ]) {
    const logs = [{ level: "log", text: `before-${code}`, atMs: 12 }];
    const adapter = createCodeCellAdapter({
      state,
      code: {
        run: async () =>
          result({
            ok: false,
            value: undefined,
            logs,
            error: { code, message: `${code} failure` },
          }),
      },
    });
    const response = await adapter.handle({
      method: "cell.run",
      params: { source: "return 1;" },
    });
    assert.equal(response.ok, true, `expected ok=true envelope for ${code}`);
    assert.equal(response.value.ok, false);
    assert.equal(response.value.error.code, code);
    assert.deepEqual(response.value.logs, logs);
  }
});

test("transport, precondition, and capacity errors elevate to ok=false envelopes", async () => {
  for (const code of ["busy", "disabled", "invalid_request", "stale_read", "too_large"]) {
    const adapter = createCodeCellAdapter({
      state,
      code: {
        run: async () =>
          result({
            ok: false,
            value: undefined,
            error: { code, message: `${code} failure` },
          }),
      },
    });
    const response = await adapter.handle({
      method: "cell.run",
      params: { source: "return 1;" },
    });
    assert.equal(response.ok, false, `expected transport failure for ${code}`);
    assert.equal(response.error.code, code);
    assert.equal(response.error.details.error.code, code);
  }
});

test("hasDocument=false blocks cell.frame and cell.run before rendering or starting a sandbox", async () => {
  let runCalls = 0;
  let frameCalls = 0;
  const adapter = createCodeCellAdapter({
    state,
    hasDocument: () => false,
    code: {
      run: async () => {
        runCalls += 1;
        return result();
      },
    },
    frame: async () => {
      frameCalls += 1;
      return {
        seconds: 0,
        beat: [0, 0, 1],
        beatValue: 0,
        width: 960,
        height: 540,
        format: "png",
        mimeType: "image/png",
        quality: 0.92,
        dataUrl: "data:image/png;base64,AAAA",
        byteLength: 3,
        chartFingerprint: "chart-1",
      };
    },
  });

  const runResponse = await adapter.handle({
    method: "cell.run",
    params: { source: "return 1;" },
  });
  assert.equal(runResponse.ok, false);
  assert.equal(runResponse.error.code, "unavailable");
  assert.equal(runResponse.error.message, "No chart document is open");
  assert.equal(runCalls, 0);

  const frameResponse = await adapter.handle({
    method: "cell.frame",
    params: { seconds: 1 },
  });
  assert.equal(frameResponse.ok, false);
  assert.equal(frameResponse.error.code, "unavailable");
  assert.equal(frameResponse.error.message, "No chart document is open");
  assert.equal(frameCalls, 0);
});

test("cell.frame forwards the AbortSignal and reports aborts as cancelled", async () => {
  const controller = new AbortController();
  let seenSignal = null;
  const adapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frame: async (_spec, signal) => {
      seenSignal = signal;
      const error = new Error("Preview frame capture was aborted");
      error.name = "AbortError";
      throw error;
    },
  });
  controller.abort();
  const response = await adapter.handle(
    { method: "cell.frame", params: { seconds: 1 } },
    controller.signal,
  );
  assert.equal(seenSignal, controller.signal);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "cancelled");
});

function sampleFrameDataResult(overrides = {}) {
  return {
    chartFingerprint: "chart-1",
    viewport: { width: 1350, height: 900 },
    sampling: {
      mode: "single",
      fromSeconds: 1.5,
      toSeconds: 1.5,
      fps: null,
      stepSeconds: null,
      stepBeats: null,
      requestedFrames: 1,
      returnedFrames: 1,
      truncated: false,
      maxFrames: 60,
    },
    visibleOnly: true,
    include: ["lines", "notes", "timing"],
    frames: [
      {
        seconds: 1.5,
        beat: [3, 0, 1],
        beatValue: 3,
        bpm: 120,
        lines: [],
        notes: [],
      },
    ],
    ...overrides,
  };
}

test("cell.frameData normalizes params, forwards AbortSignal, and deeply freezes results", async () => {
  const controller = new AbortController();
  let seenSpec = null;
  let seenSignal = null;
  const rawResult = sampleFrameDataResult({
    sampling: {
      mode: "range",
      fromSeconds: 1,
      toSeconds: 2,
      fps: 10,
      stepSeconds: null,
      stepBeats: null,
      requestedFrames: 11,
      returnedFrames: 1,
      truncated: false,
      maxFrames: 60,
    },
    include: ["lines", "notes"],
  });
  const adapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    enabled: () => true,
    frameData: async (spec, signal) => {
      seenSpec = spec;
      seenSignal = signal;
      return rawResult;
    },
  });

  const payload = { fromSeconds: 1, toSeconds: 2, fps: 10, include: ["lines", "notes"] };
  const response = await adapter.handle(
    { method: "cell.frameData", params: payload },
    controller.signal,
  );
  assert.equal(response.ok, true);
  assert.equal(seenSpec.mode, "range");
  assert.equal(seenSpec.fromSeconds, 1);
  assert.equal(seenSpec.toSeconds, 2);
  assert.equal(seenSpec.fps, 10);
  assert.deepEqual(seenSpec.include, ["lines", "notes"]);
  assert.equal(seenSignal, controller.signal);
  assert.deepEqual(response.value, rawResult);
  assert.deepEqual(response.revisions, revisions);
  assert.equal(Object.isFrozen(response.value), true);
  assert.equal(Object.isFrozen(response.value.frames), true);
  assert.equal(Object.isFrozen(response.value.frames[0]), true);
});

test("cell.frameData enforces consent, hasDocument, callback availability, and request validation", async () => {
  let calls = 0;
  const callback = async () => {
    calls += 1;
    return sampleFrameDataResult();
  };

  const disabledAdapter = createCodeCellAdapter({
    state,
    enabled: () => false,
    hasDocument: () => true,
    frameData: callback,
  });
  const disabledRes = await disabledAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.error.code, "disabled");
  assert.equal(calls, 0);

  const noDocAdapter = createCodeCellAdapter({
    state,
    enabled: () => true,
    hasDocument: () => false,
    frameData: callback,
  });
  const noDocRes = await noDocAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(noDocRes.ok, false);
  assert.equal(noDocRes.error.code, "unavailable");
  assert.equal(noDocRes.error.message, "No chart document is open");
  assert.equal(calls, 0);

  const unattachedAdapter = createCodeCellAdapter({
    state,
    enabled: () => true,
    hasDocument: () => true,
  });
  const unattachedRes = await unattachedAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(unattachedRes.ok, false);
  assert.equal(unattachedRes.error.code, "unavailable");
  assert.equal(unattachedRes.error.message, "Frame data sampling is unavailable");

  const validAdapter = createCodeCellAdapter({
    state,
    enabled: () => true,
    hasDocument: () => true,
    frameData: callback,
  });
  for (const invalidParams of [null, "bad", 123, [], { seconds: 1, beat: 2 }]) {
    const badRes = await validAdapter.handle({
      method: "cell.frameData",
      params: invalidParams,
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error.code, "invalid_request");
  }
  assert.equal(calls, 0);

  const missingTimeRes = await validAdapter.handle({ method: "cell.frameData" });
  assert.equal(missingTimeRes.ok, false);
  assert.equal(missingTimeRes.error.code, "invalid_request");

  const validSingleRes = await validAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 0 },
  });
  assert.equal(validSingleRes.ok, true);
  assert.equal(validSingleRes.value.frames.length, 1);
  assert.equal(calls, 1);
});

test("cell.run checks AbortSignal before starting, forwards it, and preserves errors when state tears down", async () => {
  const preAborted = new AbortController();
  preAborted.abort();
  let preAbortCalls = 0;
  const preAbortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    code: {
      run: async () => {
        preAbortCalls += 1;
        return result();
      },
    },
  });
  const preAbortRes = await preAbortAdapter.handle(
    { method: "cell.run", params: { source: "return 1;" } },
    preAborted.signal,
  );
  assert.equal(preAbortRes.ok, false);
  assert.equal(preAbortRes.error.code, "cancelled");
  assert.equal(preAbortCalls, 0);

  const inFlightController = new AbortController();
  let seenSignal = null;
  let tornDown = false;
  const teardownAdapter = createCodeCellAdapter({
    state: () => {
      if (tornDown) {
        throw new Error("editor state disposed");
      }
      return { revisions };
    },
    hasDocument: () => true,
    code: {
      run: async (_req, signal) => {
        seenSignal = signal;
        tornDown = true;
        throw new Error("sandbox crash");
      },
    },
  });
  const crashRes = await teardownAdapter.handle(
    { method: "cell.run", params: { source: "return 1;" } },
    inFlightController.signal,
  );
  assert.equal(seenSignal, inFlightController.signal);
  assert.equal(crashRes.ok, false);
  assert.equal(crashRes.error.code, "failed");
  assert.equal(crashRes.error.message, "sandbox crash");
  assert.deepEqual(crashRes.revisions, revisions);

  let okTornDown = false;
  const okTeardownAdapter = createCodeCellAdapter({
    state: () => {
      if (okTornDown) {
        throw new Error("document swapped");
      }
      return { revisions };
    },
    hasDocument: () => true,
    code: {
      run: async () => {
        okTornDown = true;
        return result({ value: "done" });
      },
    },
  });
  const okRes = await okTeardownAdapter.handle({
    method: "cell.run",
    params: { source: "return 'done';" },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value.value, "done");
  assert.deepEqual(okRes.revisions, revisions);

  const abortMidRun = new AbortController();
  const abortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    code: {
      run: async (_req, signal) => {
        abortMidRun.abort();
        assert.equal(signal?.aborted, true);
        return result({ value: "late-success" });
      },
    },
  });
  const abortRes = await abortAdapter.handle(
    { method: "cell.run", params: { source: "return 1;" } },
    abortMidRun.signal,
  );
  assert.equal(abortRes.ok, false);
  assert.equal(abortRes.error.code, "cancelled");
});

test("cell.frameData maps pre-abort, in-flight AbortError, RangeError, structured errors, invalid payloads, and mid-flight close", async () => {
  const preAborted = new AbortController();
  preAborted.abort();
  let preAbortCalls = 0;
  const preAbortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      preAbortCalls += 1;
      return { never: true };
    },
  });
  const preAbortRes = await preAbortAdapter.handle(
    { method: "cell.frameData", params: { seconds: 1 } },
    preAborted.signal,
  );
  assert.equal(preAbortRes.ok, false);
  assert.equal(preAbortRes.error.code, "cancelled");
  assert.equal(preAbortCalls, 0);

  const controller = new AbortController();
  let seenSignal = null;
  const abortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async (_params, signal) => {
      seenSignal = signal;
      controller.abort();
      const error = new Error("Frame data aborted");
      error.name = "AbortError";
      throw error;
    },
  });
  const abortRes = await abortAdapter.handle(
    { method: "cell.frameData", params: { seconds: 1 } },
    controller.signal,
  );
  assert.equal(seenSignal, controller.signal);
  assert.equal(abortRes.ok, false);
  assert.equal(abortRes.error.code, "cancelled");
  assert.equal(abortRes.error.message, "Frame data aborted");

  const structuredAbortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      throw { name: "AbortError", message: "Document replaced" };
    },
  });
  const structuredAbortRes = await structuredAbortAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(structuredAbortRes.ok, false);
  assert.equal(structuredAbortRes.error.code, "cancelled");
  assert.equal(structuredAbortRes.error.message, "Document replaced");

  const rangeAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      throw new RangeError("maxFrames must be positive");
    },
  });
  const rangeRes = await rangeAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(rangeRes.ok, false);
  assert.equal(rangeRes.error.code, "invalid_request");
  assert.match(rangeRes.error.message, /maxFrames/);

  const crossRealmRangeAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      throw { name: "RangeError", message: "stepBeats must be positive" };
    },
  });
  const crossRealmRangeRes = await crossRealmRangeAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(crossRealmRangeRes.ok, false);
  assert.equal(crossRealmRangeRes.error.code, "invalid_request");
  assert.equal(crossRealmRangeRes.error.message, "stepBeats must be positive");

  const typedAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      const error = new Error("Preview session not found");
      error.code = "not_found";
      error.details = { previewId: "pv-missing" };
      throw error;
    },
  });
  const typedRes = await typedAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1, previewId: "pv-missing" },
  });
  assert.equal(typedRes.ok, false);
  assert.equal(typedRes.error.code, "not_found");
  assert.deepEqual(typedRes.error.details, { previewId: "pv-missing" });

  const plainObjectErrorAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      throw {
        code: "invalid_request",
        message: "seconds and beat are mutually exclusive",
        details: { field: "beat" },
      };
    },
  });
  const plainObjectErrorRes = await plainObjectErrorAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(plainObjectErrorRes.ok, false);
  assert.equal(plainObjectErrorRes.error.code, "invalid_request");
  assert.equal(plainObjectErrorRes.error.message, "seconds and beat are mutually exclusive");
  assert.deepEqual(plainObjectErrorRes.error.details, { field: "beat" });

  const runtimeAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      throw new Error("unexpected sampling failure");
    },
  });
  const runtimeRes = await runtimeAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(runtimeRes.ok, false);
  assert.equal(runtimeRes.error.code, "runtime");
  assert.match(runtimeRes.error.message, /unexpected sampling failure/);

  for (const invalidPayload of [null, undefined, "raw", 42, [1, 2]]) {
    const invalidPayloadAdapter = createCodeCellAdapter({
      state,
      hasDocument: () => true,
      frameData: async () => invalidPayload,
    });
    const invalidPayloadRes = await invalidPayloadAdapter.handle({
      method: "cell.frameData",
      params: { seconds: 1 },
    });
    assert.equal(invalidPayloadRes.ok, false);
    assert.equal(invalidPayloadRes.error.code, "runtime");
    assert.match(invalidPayloadRes.error.message, /invalid payload/);
  }

  let docOpen = true;
  let generation = 1;
  const midFlightCloseAdapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: "chart-1", diskSnapshot: "disk-1", generation },
    }),
    hasDocument: () => docOpen,
    frameData: async () => {
      docOpen = false;
      generation = 2;
      return { chartFingerprint: "chart-1", frames: [] };
    },
  });
  const midFlightCloseRes = await midFlightCloseAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(midFlightCloseRes.ok, false);
  assert.equal(midFlightCloseRes.error.code, "unavailable");
  assert.equal(midFlightCloseRes.error.message, "No chart document is open");
  assert.equal(midFlightCloseRes.revisions.generation, 2);

  const lateAbortController = new AbortController();
  const lateAbortAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async () => {
      lateAbortController.abort();
      return { stale: true };
    },
  });
  const lateAbortRes = await lateAbortAdapter.handle(
    { method: "cell.frameData", params: { seconds: 1 } },
    lateAbortController.signal,
  );
  assert.equal(lateAbortRes.ok, false);
  assert.equal(lateAbortRes.error.code, "cancelled");
});
