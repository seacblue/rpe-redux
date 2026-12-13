/**
 * Per-run AbortSignal cancellation isolation for `CodeCellRuntime`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { CodeCellRuntime } from "../../../core/codecell/runtime.ts";

const revisions = Object.freeze({
  chartFingerprint: "fp",
  diskSnapshot: null,
  generation: 1,
});

function createRuntime(factory) {
  return new CodeCellRuntime({
    sandboxFactory: factory,
    api: () => redux,
    enabled: () => true,
    revisions: () => revisions,
    reportFailure: () => {},
  });
}

test("per-run AbortSignal cancels only the owning cell and never aborts an active sibling run", async () => {
  let disposedA = false;
  let resolveA;
  let created = 0;
  const runtime = createRuntime(() => {
    created += 1;
    return {
      start: async () => {},
      runCell: () =>
        new Promise((resolve) => {
          resolveA = resolve;
        }),
      dispose: () => {
        disposedA = true;
        resolveA?.({
          ok: false,
          logs: [],
          error: { name: "AbortError", message: "disposed" },
          durationMs: 1,
          truncated: false,
        });
      },
    };
  });

  const signalA = new AbortController();
  const signalB = new AbortController();
  const runA = runtime.run({ source: "return 'a';" }, signalA.signal);
  await Promise.resolve();

  // Aborting a concurrent run's signal must not cancel active run A.
  signalB.abort();
  const runB = await runtime.run({ source: "return 'b';" }, signalB.signal);
  assert.equal(runB.ok, false);
  assert.equal(runB.error.code, "cancelled");
  assert.equal(created, 1);
  assert.equal(disposedA, false);
  assert.equal(runtime.isRunning(), true);

  // Aborting run A's own signal cancels run A cleanly.
  signalA.abort();
  const resultA = await runA;
  assert.equal(disposedA, true);
  assert.equal(resultA.ok, false);
  assert.equal(resultA.error.code, "cancelled");
  assert.equal(runtime.isRunning(), false);
});
