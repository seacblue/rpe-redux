/**
 * Covers the shared layout read phase: one read pass per commit, write-after-read
 * ordering, per-owner replacement, cancellation, and a read whose owner vanished.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { cancelMeasure, scheduleMeasure } from "../../../design/patterns/measureBatch.ts";

/** Resolves after the queued microtask phase has run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("every queued read runs before the first apply", async () => {
  const log = [];
  const first = {};
  const second = {};

  scheduleMeasure(
    first,
    () => {
      log.push("read first");
      return 10;
    },
    (value) => log.push(`apply first ${value}`),
  );
  scheduleMeasure(
    second,
    () => {
      log.push("read second");
      return 20;
    },
    (value) => log.push(`apply second ${value}`),
  );

  assert.deepEqual(log, [], "no read runs while the commit is still on the stack");
  await settle();
  assert.deepEqual(log, ["read first", "read second", "apply first 10", "apply second 20"]);
});

test("queueing twice for one owner measures and applies once", async () => {
  const owner = {};
  const log = [];

  scheduleMeasure(
    owner,
    () => 1,
    (value) => log.push(`stale ${value}`),
  );
  scheduleMeasure(
    owner,
    () => 2,
    (value) => log.push(`fresh ${value}`),
  );

  await settle();
  assert.deepEqual(log, ["fresh 2"]);
});

test("cancelling an owner drops its measurement", async () => {
  const kept = {};
  const dropped = {};
  const log = [];

  scheduleMeasure(
    kept,
    () => "kept",
    (value) => log.push(value),
  );
  scheduleMeasure(
    dropped,
    () => "dropped",
    (value) => log.push(value),
  );
  cancelMeasure(dropped);

  await settle();
  assert.deepEqual(log, ["kept"]);
});

test("a read that throws skips only its own apply", async () => {
  const log = [];
  const detached = {};
  const mounted = {};

  scheduleMeasure(
    detached,
    () => {
      throw new Error("node left the document");
    },
    (value) => log.push(`detached ${value}`),
  );
  scheduleMeasure(
    mounted,
    () => "mounted",
    (value) => log.push(value),
  );

  await settle();
  assert.deepEqual(log, ["mounted"]);
});

test("a measurement queued from an apply runs in the next phase", async () => {
  const outer = {};
  const inner = {};
  const log = [];

  scheduleMeasure(
    outer,
    () => "outer",
    (value) => {
      log.push(value);
      scheduleMeasure(
        inner,
        () => "inner",
        (nested) => log.push(nested),
      );
    },
  );

  await settle();
  assert.deepEqual(log, ["outer", "inner"]);
});
