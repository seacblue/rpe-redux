/** Verifies Extension startup passes coalesce and release their lifecycle state. */
import assert from "node:assert/strict";
import test from "node:test";
import { createExtensionStartupPassRunner } from "../../../core/extensions/extensionStartupPass.ts";

test("re-entrant callers share one in-flight startup pass", async () => {
  const runner = createExtensionStartupPassRunner();
  let release;
  let executions = 0;
  const first = runner.run(
    () =>
      new Promise((resolve) => {
        executions += 1;
        release = resolve;
      }),
  );

  assert.equal(runner.isActive(), true);
  assert.strictEqual(runner.current(), first);
  assert.strictEqual(
    runner.run(async () => {
      executions += 1;
    }),
    first,
  );
  assert.equal(executions, 0, "the pass task starts on the next microtask");

  await Promise.resolve();
  assert.equal(executions, 1);
  release();
  await first;

  assert.equal(runner.isActive(), false);
  assert.equal(runner.current(), null);
});

test("a settled pass permits the next startup lifecycle", async () => {
  const runner = createExtensionStartupPassRunner();
  let executions = 0;

  await runner.run(async () => {
    executions += 1;
  });
  await runner.run(async () => {
    executions += 1;
  });

  assert.equal(executions, 2);
  assert.equal(runner.isActive(), false);
  assert.equal(runner.current(), null);
});

test("a failed pass still releases the shared lifecycle state", async () => {
  const runner = createExtensionStartupPassRunner();

  await assert.rejects(
    runner.run(async () => {
      throw new Error("startup failed");
    }),
    /startup failed/,
  );

  assert.equal(runner.isActive(), false);
  assert.equal(runner.current(), null);
});
