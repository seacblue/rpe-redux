/** Verifies NoiseAreaRenderer strict mode, NoiseFieldPipeline lifecycle hardening, ShaderRuntime epochs, and ShaderPipeline restore. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  NoiseAreaRenderer,
  NoiseFieldPipeline,
  ShaderPipeline,
  ShaderRuntime,
  fake2dCanvasFactory,
  fakeNoiseGlCanvas,
  makeFrame,
} from "./noiseFieldTestHarness.mjs";

test("NoiseAreaRenderer honors strict mode, pixelRatio passthrough, zero-sized sources, and disposed prepare", async () => {
  const previousDocument = globalThis.document;
  const previousRatio = globalThis.devicePixelRatio;
  const previousPath2D = globalThis.Path2D;
  const { created, createElement } = fake2dCanvasFactory();
  globalThis.devicePixelRatio = 2;
  globalThis.Path2D = class FakePath2D {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  globalThis.document = { createElement };
  try {
    let errors = 0;
    let resolveReady;
    const renderer = new NoiseAreaRenderer(
      () => {},
      () => {
        errors += 1;
      },
      () => ({
        isFailed: false,
        isContextLost: true,
        whenReady: () => new Promise((resolve) => (resolveReady = resolve)),
        render: () => null,
        dispose() {},
      }),
    );
    const sceneCanvas = created[0];
    const primaryDraws = [];
    const frame = makeFrame(primaryDraws);

    // Zero-width source does not throw or invoke drawImage on sceneCanvas.
    const emptyPrimary = { width: 0, height: 0 };
    assert.equal(
      renderer.draw(frame, emptyPrimary, null, true, undefined, {
        allowFallback: false,
        pixelRatio: 1.25,
      }),
      false,
    );
    // Pixel ratio override sized sceneCanvas to 640 * 1.25 = 800 instead of DPR 2 (1280).
    assert.equal(sceneCanvas.width, 800);
    assert.equal(sceneCanvas.height, 600);
    assert.equal(sceneCanvas.draws.length, 0);
    // Strict mode never falls back to 2D and reports error.
    assert.equal(primaryDraws.length, 0);
    assert.equal(errors, 1);

    // Dispose while prepare() is awaiting resolves to false, and stale callbacks are ignored.
    const pendingPrepare = renderer.prepare();
    renderer.dispose();
    resolveReady(true);
    assert.equal(await pendingPrepare, false);
    assert.equal(await renderer.prepare(), false);

    // Synchronous dispose inside onError during buildPipeline disposes the newly built pipeline immediately.
    let disposedOnSyncError = false;
    let syncInvalidations = 0;
    let capturedInvalidate = null;
    const syncRenderer = new NoiseAreaRenderer(
      () => {
        syncInvalidations += 1;
      },
      () => {
        syncRenderer.dispose();
      },
      (invalidateCb, onErrorCb) => {
        capturedInvalidate = invalidateCb;
        onErrorCb();
        return {
          isFailed: true,
          isContextLost: false,
          whenReady: async () => false,
          render: () => null,
          dispose() {
            disposedOnSyncError = true;
          },
        };
      },
    );
    assert.equal(await syncRenderer.prepare(), false);
    assert.equal(disposedOnSyncError, true);
    capturedInvalidate?.();
    assert.equal(syncInvalidations, 0);
  } finally {
    globalThis.document = previousDocument;
    globalThis.devicePixelRatio = previousRatio;
    globalThis.Path2D = previousPath2D;
  }
});

test("NoiseFieldPipeline handles constructor failure, bogus restore, aborted loads, target cleanup, MAX_TEXTURE_SIZE, and TEXTURE0", async () => {
  const previousDocument = globalThis.document;
  const previousFetch = globalThis.fetch;
  const previousCreateImageBitmap = globalThis.createImageBitmap;
  const previousConsoleError = console.error;
  console.error = () => {};
  try {
    // 1. Constructor program link failure releases WebGL2 backend and zeroes canvas.
    const failingCanvas = fakeNoiseGlCanvas({ failProgramOrdinal: 2 });
    globalThis.document = { createElement: () => failingCanvas.canvas };
    let initErrors = 0;
    const failedPipeline = new NoiseFieldPipeline(
      () => {},
      () => {
        initErrors += 1;
      },
    );
    assert.equal(failedPipeline.isFailed, true);
    assert.equal(initErrors, 1);
    assert.equal(failingCanvas.getLoseContextCalls(), 1);
    assert.equal(failingCanvas.canvas.width, 0);
    assert.equal(failingCanvas.canvas.height, 0);
    assert.ok(failingCanvas.deleted.programs >= 1);

    // 2. Spurious webglcontextrestored while gl.isContextLost() is still true is ignored,
    //    MAX_TEXTURE_SIZE clamps + uses staging canvas, and TEXTURE0 is active at upload time.
    let activeUnitAtSceneUpload = -1;
    let activeUnitAtTextureBind = -1;
    const activeCanvas = fakeNoiseGlCanvas({
      maxTextureSize: 128,
      onBindTexture(unit) {
        activeUnitAtTextureBind = unit;
      },
      onTexSubImage2D() {
        activeUnitAtSceneUpload = activeUnitAtTextureBind;
      },
    });
    const stagingFactory = fake2dCanvasFactory();
    let canvasCount = 0;
    globalThis.document = {
      createElement: () =>
        canvasCount++ === 0 ? activeCanvas.canvas : stagingFactory.createElement(),
    };
    const fetchSignals = [];
    globalThis.fetch = async (_url, init) => {
      fetchSignals.push(init?.signal);
      return { ok: true, blob: async () => ({}) };
    };
    let closedBitmaps = 0;
    globalThis.createImageBitmap = async () => ({
      width: 16,
      height: 16,
      close() {
        closedBitmaps += 1;
      },
    });
    let pipelineErrors = 0;
    const pipeline = new NoiseFieldPipeline(
      () => {},
      () => {
        pipelineErrors += 1;
      },
    );
    assert.equal(await pipeline.whenReady(), true);
    assert.equal(closedBitmaps, 3);
    assert.ok(fetchSignals.every((signal) => signal instanceof AbortSignal));

    // Render with scene exceeding MAX_TEXTURE_SIZE=128 clamps dimensions & uses staging canvas.
    // Dirty the active texture unit before render to prove TEXTURE0 is explicitly re-selected.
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
    activeCanvas.gl.activeTexture(activeCanvas.gl.TEXTURE0 + 5);
    activeUnitAtSceneUpload = -1;
    activeCanvas.texSubImageSizes.length = 0;
    assert.equal(pipeline.render({ width: 512, height: 256 }, entries, 1), activeCanvas.canvas);
    assert.equal(activeCanvas.canvas.width, 128);
    assert.equal(activeCanvas.canvas.height, 64);
    assert.deepEqual(activeCanvas.texSubImageSizes.at(-1), { width: 128, height: 64 });
    assert.equal(activeUnitAtSceneUpload, activeCanvas.gl.TEXTURE0);

    // Spurious restore while lost stays true does not mark pipeline failed.
    activeCanvas.setLost(true);
    activeCanvas.canvas.dispatch("webglcontextlost");
    assert.equal(pipeline.isContextLost, true);
    activeCanvas.canvas.dispatch("webglcontextrestored");
    assert.equal(pipeline.isContextLost, true);
    assert.equal(pipeline.isFailed, false);
    assert.equal(pipelineErrors, 0);
    pipeline.dispose();
    assert.equal(stagingFactory.created[0].width, 0);
    assert.equal(stagingFactory.created[0].height, 0);

    // 3. Disposing or losing context while fetch/blob is in flight aborts fetch signal and skips createImageBitmap.
    for (const mode of ["dispose", "lost"]) {
      const inflightCanvas = fakeNoiseGlCanvas();
      globalThis.document = { createElement: () => inflightCanvas.canvas };
      const signals = [];
      const blobResolvers = [];
      let bitmapCalls = 0;
      globalThis.fetch = async (_url, init) => {
        signals.push(init?.signal);
        return {
          ok: true,
          blob: () => new Promise((resolve) => blobResolvers.push(() => resolve({}))),
        };
      };
      globalThis.createImageBitmap = async () => {
        bitmapCalls += 1;
        return { width: 16, height: 16, close() {} };
      };
      const inflightPipeline = new NoiseFieldPipeline(
        () => {},
        () => {},
      );
      await Promise.resolve();
      assert.equal(signals.length, 3);
      if (mode === "dispose") {
        inflightPipeline.dispose();
      } else {
        inflightCanvas.setLost(true);
        inflightCanvas.canvas.dispatch("webglcontextlost");
      }
      assert.ok(signals.every((signal) => signal.aborted === true));
      for (const resolveBlob of blobResolvers) {
        resolveBlob();
      }
      assert.equal(await inflightPipeline.whenReady(), false);
      assert.equal(bitmapCalls, 0);
      inflightPipeline.dispose();
    }

    // 4. Upload error when context becomes unusable closes ImageBitmap and marks contextLost instead of failed.
    globalThis.fetch = async () => ({ ok: true, blob: async () => ({}) });
    let uploadFailClosed = 0;
    const uploadFailCanvas = fakeNoiseGlCanvas({
      onTexSubImage2D() {
        uploadFailCanvas.setLost(true);
        throw new Error("context lost mid upload");
      },
    });
    globalThis.document = { createElement: () => uploadFailCanvas.canvas };
    globalThis.createImageBitmap = async () => ({
      width: 16,
      height: 16,
      close() {
        uploadFailClosed += 1;
      },
    });
    let uploadErrors = 0;
    const lostMidUpload = new NoiseFieldPipeline(
      () => {},
      () => {
        uploadErrors += 1;
      },
    );
    assert.equal(await lostMidUpload.whenReady(), false);
    assert.equal(lostMidUpload.isContextLost, true);
    assert.equal(lostMidUpload.isFailed, false);
    assert.equal(uploadErrors, 0);
    assert.ok(uploadFailClosed >= 1);
    lostMidUpload.dispose();

    // 5. Mid-resize target() failure cleans up newly allocated GL objects and preserves previous dimensions.
    let failSecondResize = false;
    let secondResizeFbCalls = 0;
    const fbFailCanvas = fakeNoiseGlCanvas();
    const originalCheckFb = fbFailCanvas.gl.checkFramebufferStatus;
    fbFailCanvas.gl.checkFramebufferStatus = () => {
      if (failSecondResize && ++secondResizeFbCalls === 3) {
        return fbFailCanvas.gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
      }
      return originalCheckFb();
    };
    globalThis.document = { createElement: () => fbFailCanvas.canvas };
    globalThis.createImageBitmap = async () => ({
      width: 16,
      height: 16,
      close() {},
    });
    const fbPipeline = new NoiseFieldPipeline(
      () => {},
      () => {},
    );
    assert.equal(await fbPipeline.whenReady(), true);
    assert.equal(fbPipeline.render({ width: 320, height: 180 }, entries, 1), fbFailCanvas.canvas);
    assert.equal(fbFailCanvas.canvas.width, 320);
    assert.equal(fbFailCanvas.canvas.height, 180);

    failSecondResize = true;
    const texturesBeforeResize = fbFailCanvas.deleted.textures;
    assert.equal(fbPipeline.render({ width: 640, height: 360 }, entries, 1), null);
    assert.equal(fbPipeline.isFailed, true);
    assert.ok(fbFailCanvas.deleted.textures > texturesBeforeResize);
    assert.equal(fbFailCanvas.canvas.width, 320);
    assert.equal(fbFailCanvas.canvas.height, 180);
    fbPipeline.dispose();
  } finally {
    globalThis.document = previousDocument;
    globalThis.fetch = previousFetch;
    globalThis.createImageBitmap = previousCreateImageBitmap;
    console.error = previousConsoleError;
  }
});

test("ShaderRuntime.clear increments loadEpoch to discard late responses from a previous document", async () => {
  const resolvers = [];
  const runtime = new ShaderRuntime(
    () => {},
    () =>
      new Promise((resolve) => {
        resolvers.push(resolve);
      }),
  );
  const chartA = { effects: [{ shader: "custom.glsl", startTime: [0, 0, 1], endTime: [4, 0, 1] }] };
  const chartB = { effects: [{ shader: "custom.glsl", startTime: [0, 0, 1], endTime: [4, 0, 1] }] };
  runtime.compile(chartA, null);
  assert.equal(runtime.loading.size, 1);

  runtime.clear();
  assert.equal(runtime.loading.size, 0);
  assert.equal(runtime.effects.length, 0);

  runtime.compile(chartB, null);
  assert.equal(resolvers.length, 2);

  // Late response for chart A resolves after chart B starts loading; must not overwrite chart B.
  resolvers[0]("// stale shader A");
  await Promise.resolve();
  assert.equal(runtime.source("custom.glsl"), "");
  assert.equal(runtime.loading.size, 1);

  resolvers[1]("// fresh shader B");
  await Promise.resolve();
  assert.equal(runtime.source("custom.glsl"), "// fresh shader B");
  assert.equal(runtime.loading.size, 0);
});

test("ShaderPipeline.linkAsync exits cleanly on context loss and preserves webgl2 across restore", async () => {
  const glCanvas = fakeNoiseGlCanvas({
    parallelCompile: true,
    parallelComplete: () => false,
  });
  const pipeline = new ShaderPipeline(() => {}, glCanvas.canvas);
  assert.equal(pipeline.webgl2, true);
  const precompilePromise = pipeline.precompile([
    { name: "test", source: "void main() { gl_FragColor = vec4(1.0); }" },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  glCanvas.setLost(true);
  glCanvas.canvas.dispatch("webglcontextlost");
  await precompilePromise;
  assert.equal(pipeline.programs.size, 0);

  glCanvas.setLost(false);
  glCanvas.canvas.dispatch("webglcontextrestored");
  assert.equal(pipeline.webgl2, true);
  assert.equal(pipeline.gl, glCanvas.gl);

  pipeline.dispose({ releaseContext: true });
  assert.equal(glCanvas.getLoseContextCalls(), 1);
});
