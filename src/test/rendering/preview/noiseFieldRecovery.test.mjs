/** Verifies WebGL context release, NoiseFieldPipeline context recovery, and NoiseAreaRenderer grace/stability behavior. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  NoiseAreaRenderer,
  NoiseFieldPipeline,
  WebGlRenderBackend,
  fake2dCanvasFactory,
  fakeNoiseGlCanvas,
  makeFrame,
} from "./noiseFieldTestHarness.mjs";

test("WebGlRenderBackend.dispose only drops the host context when releaseContext is true", () => {
  const first = fakeNoiseGlCanvas();
  let lostEvents = 0;
  const retained = new WebGlRenderBackend(first.canvas, undefined, {
    onLost: () => {
      lostEvents += 1;
    },
  });
  retained.dispose();
  assert.equal(first.getLoseContextCalls(), 0);
  assert.equal(retained.isUsable(), false);

  const second = fakeNoiseGlCanvas();
  const released = new WebGlRenderBackend(second.canvas, undefined, {
    onLost: () => {
      lostEvents += 1;
    },
  });
  released.dispose({ releaseContext: true });
  assert.equal(second.getLoseContextCalls(), 1);
  assert.equal(lostEvents, 0);
  assert.equal(released.isUsable(), false);
});

test("NoiseFieldPipeline recovers from webglcontextlost and rebuilds on webglcontextrestored", async () => {
  const previousDocument = globalThis.document;
  const previousFetch = globalThis.fetch;
  const previousCreateImageBitmap = globalThis.createImageBitmap;
  const glCanvas = fakeNoiseGlCanvas();
  globalThis.document = {
    createElement: () => glCanvas.canvas,
  };
  globalThis.fetch = async () => ({
    ok: true,
    blob: async () => ({}),
  });
  globalThis.createImageBitmap = async () => ({
    width: 16,
    height: 16,
    close() {},
  });
  try {
    let invalidations = 0;
    let errors = 0;
    const pipeline = new NoiseFieldPipeline(
      () => {
        invalidations += 1;
      },
      () => {
        errors += 1;
      },
    );
    assert.equal(await pipeline.whenReady(), true);
    assert.equal(pipeline.isReady, true);
    const scene = { width: 320, height: 180 };
    const entries = [
      {
        state: "active",
        invert: false,
        vertices: [
          { x: -0.5, y: -0.5 },
          { x: 0.5, y: -0.5 },
          { x: 0.5, y: 0.5 },
          { x: -0.5, y: 0.5 },
        ],
      },
    ];
    assert.equal(pipeline.render(scene, entries, 1), glCanvas.canvas);

    glCanvas.setLost(true);
    const lost = glCanvas.canvas.dispatch("webglcontextlost");
    assert.equal(lost.defaultPrevented, true);
    assert.equal(pipeline.isContextLost, true);
    assert.equal(pipeline.isFailed, false);
    assert.equal(errors, 0);
    assert.equal(pipeline.render(scene, entries, 1), null);
    assert.equal(glCanvas.deleted.textures, 0);
    const invalidationsAfterLoss = invalidations;
    assert.ok(invalidationsAfterLoss >= 1);

    glCanvas.setLost(false);
    glCanvas.canvas.dispatch("webglcontextrestored");
    assert.equal(pipeline.isContextLost, false);
    assert.equal(await pipeline.whenReady(), true);
    assert.equal(pipeline.render(scene, entries, 1), glCanvas.canvas);
    assert.ok(invalidations > invalidationsAfterLoss);

    pipeline.dispose();
    assert.equal(glCanvas.getLoseContextCalls(), 1);
  } finally {
    globalThis.document = previousDocument;
    globalThis.fetch = previousFetch;
    globalThis.createImageBitmap = previousCreateImageBitmap;
  }
});

test("NoiseAreaRenderer waits through restore grace period, falls back to 2D, and resets budget only after stability", () => {
  const previousDocument = globalThis.document;
  const previousRatio = globalThis.devicePixelRatio;
  const previousPath2D = globalThis.Path2D;
  const previousPerfNow = performance.now;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  const { created, createElement } = fake2dCanvasFactory();
  globalThis.devicePixelRatio = 1;
  globalThis.Path2D = class FakePath2D {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  globalThis.document = { createElement };
  let now = 10_000;
  performance.now = () => now;
  const timers = new Map();
  let nextTimerId = 1;
  let invalidations = 0;
  globalThis.setTimeout = (fn, delay) => {
    const id = nextTimerId++;
    timers.set(id, { fn, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
  try {
    const instances = [];
    const renderer = new NoiseAreaRenderer(
      () => {
        invalidations += 1;
      },
      () => {},
      () => {
        const stub = {
          isFailed: false,
          isContextLost: false,
          renderResult: null,
          disposed: false,
          async whenReady() {
            return false;
          },
          render() {
            return stub.renderResult;
          },
          dispose() {
            stub.disposed = true;
          },
        };
        instances.push(stub);
        return stub;
      },
    );
    const sceneCanvas = created[0];
    const primaryDraws = [];
    const primary = { width: 640, height: 480 };
    const frame = makeFrame(primaryDraws);

    // 1. Initial async texture warmup returns false silently without flashing 2D fallback.
    assert.equal(renderer.draw(frame, primary, null, true), false);
    assert.equal(instances.length, 1);
    assert.equal(primaryDraws.length, 0);

    // 2. Context loss keeps the existing pipeline alive during the 1500ms grace period,
    //    paints 2D fallback immediately, and schedules a recovery invalidation timer
    //    without starving when draw() repeats frequently.
    instances[0].isContextLost = true;
    now = 10_000;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances[0].disposed, false);
    assert.equal(instances.length, 1);
    assert.equal(primaryDraws.length, 1);
    assert.equal(primaryDraws[0][0], sceneCanvas);
    assert.equal(timers.size, 1);
    const [graceId, graceTimer] = [...timers.entries()][0];
    assert.equal(graceTimer.delay, 1500);

    // Repeating draw() during grace does not cancel or postpone the existing timer.
    now = 10_200;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(timers.size, 1);
    assert.equal([...timers.keys()][0], graceId);

    // In-place recovery within grace cancels the pending timer and keeps the same pipeline.
    instances[0].isContextLost = false;
    const gpuCanvas = { width: 640, height: 480 };
    instances[0].renderResult = gpuCanvas;
    now = 10_400;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(timers.size, 0);
    assert.equal(instances.length, 1);
    assert.equal(primaryDraws.at(-1)?.[0], gpuCanvas);

    // A second context loss starts a fresh 1500ms grace period; firing the timer invalidates.
    instances[0].isContextLost = true;
    instances[0].renderResult = null;
    now = 10_500;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(timers.size, 1);
    const [secondGraceId, secondGraceTimer] = [...timers.entries()][0];
    assert.equal(secondGraceTimer.delay, 1500);
    timers.delete(secondGraceId);
    secondGraceTimer.fn();
    assert.equal(invalidations, 1);

    // 3. Once the grace period elapses, the lost pipeline is disposed and rebuilt.
    now = 12_000;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances[0].disposed, true);
    assert.equal(instances.length, 2);

    // 4. Respects recovery cooldown: does not recreate before cooldown elapses, schedules a timer, and paints 2D.
    instances[1].isFailed = true;
    now = 12_500;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances.length, 2);
    assert.equal(timers.size, 1);

    // 5. After cooldown, rebuilds and resumes detailed GPU output once ready.
    now = 13_100;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances[1].disposed, true);
    assert.equal(instances.length, 3);
    instances[2].renderResult = gpuCanvas;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(primaryDraws.at(-1)?.[0], gpuCanvas);
    assert.equal(timers.size, 0);

    // 6. One good frame does not immediately clear recoveryAttempts; failing right away
    //    consumes the 3rd (final) attempt, then a 4th failure stops rebuilding.
    instances[2].isFailed = true;
    instances[2].renderResult = null;
    now = 14_200;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances.length, 4);
    instances[3].isFailed = true;
    now = 15_500;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances.length, 4);
    assert.equal(timers.size, 0);

    // 7. Document clear cancels an active recovery timer, discards broken pipelines, and resets budget.
    renderer.clear();
    assert.equal(instances[3].disposed, true);
    assert.equal(renderer.draw(frame, primary, null, true), false);
    assert.equal(instances.length, 5);
    instances[4].isContextLost = true;
    now = 16_000;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(timers.size, 1);
    renderer.clear();
    assert.equal(timers.size, 0);
    assert.equal(instances[4].disposed, true);

    // 8. Staying healthy for >= 5000ms resets recoveryAttempts after a prior failure.
    assert.equal(renderer.draw(frame, primary, null, true), false);
    assert.equal(instances.length, 6);
    instances[5].isFailed = true;
    now = 16_500;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(instances.length, 7);
    instances[6].renderResult = gpuCanvas;
    now = 16_600;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    now = 21_700;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    // Budget was reset: 3 more failures can rebuild 3 times.
    for (let step = 0; step < 3; step++) {
      const current = instances.at(-1);
      current.isFailed = true;
      current.renderResult = null;
      now += 1500;
      assert.equal(renderer.draw(frame, primary, null, true), true);
    }
    assert.equal(instances.length, 10);

    // 9. Dispose cancels active timers, zeroes offscreen 2D canvases, and blocks further draw calls.
    instances.at(-1).isContextLost = true;
    now += 1500;
    // Budget is exhausted; restore once via clear then lose context to arm an active timer before dispose.
    renderer.clear();
    assert.equal(renderer.draw(frame, primary, null, true), false);
    instances.at(-1).isContextLost = true;
    now += 100;
    assert.equal(renderer.draw(frame, primary, null, true), true);
    assert.equal(timers.size, 1);
    renderer.dispose();
    assert.equal(timers.size, 0);
    assert.equal(sceneCanvas.width, 0);
    assert.equal(sceneCanvas.height, 0);
    assert.ok(created.every((c) => c.width === 0 && c.height === 0));
    assert.equal(renderer.draw(frame, primary, null, true), false);
  } finally {
    globalThis.document = previousDocument;
    globalThis.devicePixelRatio = previousRatio;
    globalThis.Path2D = previousPath2D;
    performance.now = previousPerfNow;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
