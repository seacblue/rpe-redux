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

test("cell.frameData is rejected as method_not_allowed", async () => {
  const adapter = createCodeCellAdapter({ state, hasDocument: () => true });
  const response = await adapter.handle({ method: "cell.frameData", params: { seconds: 1 } });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "method_not_allowed");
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
