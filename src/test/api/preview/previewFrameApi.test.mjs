/** Public preview frame facade, detached chart capture, and host binding. */
import assert from "node:assert/strict";
import test from "node:test";
import { connectPreviewApi } from "../../../core/edit/preview/api.ts";
import { normalizePreviewFrameRequest } from "../../../core/edit/preview/frame.ts";
import { preview } from "../../../core/api/preview.ts";
import { PreviewFrameCapture } from "../../../frontend/screens/editor/workspace/preview/frame/frameCapture.ts";
import { createPreviewApiHost } from "../../../frontend/screens/editor/workspace/runtime/bindings/previewBindings.ts";

function host(overrides = {}) {
  return {
    snapshot: () => null,
    subscribe: () => () => {},
    frame: async () => ({
      seconds: 2,
      beat: [2, 0, 1],
      beatValue: 2,
      width: 320,
      height: 180,
      format: "png",
      mimeType: "image/png",
      quality: 0.92,
      dataUrl: "data:image/png;base64,AAAA",
      byteLength: 3,
      chartFingerprint: "chart-1",
    }),
    ...overrides,
  };
}

test("preview.frame passes a normalized request to the host", async () => {
  let received;
  const dispose = connectPreviewApi(
    host({
      frame: async (request) => {
        received = request;
        return host().frame();
      },
    }),
  );
  try {
    const result = await preview.frame({ beat: 2, width: 320, height: 180 });
    assert.equal(result.ok, true);
    assert.deepEqual(received, {
      seconds: null,
      beat: [2, 0, 1],
      width: 320,
      height: 180,
      format: "png",
      quality: 0.92,
    });
    assert.equal(result.value.width, 320);
    assert.equal(Object.isFrozen(result.value), true);
    assert.equal(Object.isFrozen(result.value.beat), true);
  } finally {
    dispose();
  }
});

test("preview.frame rejects malformed input without calling the host", async () => {
  let calls = 0;
  const dispose = connectPreviewApi(
    host({
      frame: async () => {
        calls += 1;
        return host().frame();
      },
    }),
  );
  try {
    const result = await preview.frame({ seconds: 1, beat: 2 });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "invalid_request");
    assert.equal(calls, 0);
  } finally {
    dispose();
  }
});

test("preview.frame reports an unavailable preview runtime", async () => {
  const dispose = connectPreviewApi(host());
  dispose();
  const result = await preview.frame({ seconds: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "unavailable");
});

function sampleChart(bpm = 120) {
  return {
    BPMList: [{ bpm, startTime: [0, 0, 1] }],
    judgeLineList: [],
  };
}

function fakePreview() {
  return {
    noteSize: 1,
    hitEffectScale: 1,
    lineScale: 1.4,
    backgroundEnabled: true,
    backgroundAlpha: 0.35,
    backgroundBrightness: 1,
    backgroundBlur: 10.5,
    defaultLineColor: [0, 0, 0],
    defaultParticleColor: [0, 0, 0],
    highlight: false,
    showHitEffects: true,
    showGameUI: true,
    gameUiCornerCompression: 0,
  };
}

function fakeSkin() {
  return {
    textureRevision: 1,
    cloneForRecording() {
      return { dispose() {} };
    },
  };
}

test("preview.frameForChart passes detached chart and normalized request to host", async () => {
  const detached = sampleChart(240);
  let receivedChart;
  let receivedSpec;
  const dispose = connectPreviewApi(
    host({
      frameForChart: async (chart, request) => {
        receivedChart = chart;
        receivedSpec = request;
        return {
          ...(await host().frame()),
          chartFingerprint: "detached-1",
        };
      },
    }),
  );
  try {
    const result = await preview.frameForChart(detached, { beat: 2, width: 320, height: 180 });
    assert.equal(result.ok, true);
    assert.equal(receivedChart, detached);
    assert.deepEqual(receivedSpec, {
      seconds: null,
      beat: [2, 0, 1],
      width: 320,
      height: 180,
      format: "png",
      quality: 0.92,
    });
    assert.equal(result.value.chartFingerprint, "detached-1");
    assert.equal(Object.isFrozen(result.value), true);
    assert.equal(Object.isFrozen(result.value.beat), true);
  } finally {
    dispose();
  }
});

test("preview.frameForChart reports unavailable when host omits frameForChart", async () => {
  const dispose = connectPreviewApi(host());
  try {
    const result = await preview.frameForChart(sampleChart(), { seconds: 1 });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "unavailable");
  } finally {
    dispose();
  }
});

test("preview.frameForChart reports unavailable when preview runtime is disconnected", async () => {
  const dispose = connectPreviewApi(host({ frameForChart: async () => host().frame() }));
  dispose();
  const result = await preview.frameForChart(sampleChart(), { seconds: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "unavailable");
});

test("preview.frameForChart rejects invalid chart or request without calling host", async () => {
  let calls = 0;
  const dispose = connectPreviewApi(
    host({
      frameForChart: async () => {
        calls += 1;
        return host().frame();
      },
    }),
  );
  try {
    const badChart = await preview.frameForChart(null, { seconds: 1 });
    assert.equal(badChart.ok, false);
    assert.equal(badChart.error.code, "invalid_request");

    const badRequest = await preview.frameForChart(sampleChart(), { seconds: 1, beat: 2 });
    assert.equal(badRequest.ok, false);
    assert.equal(badRequest.error.code, "invalid_request");
    assert.equal(calls, 0);
  } finally {
    dispose();
  }
});

test("PreviewFrameCapture.captureChart renders detached chart with its own TempoMap serially", async () => {
  const liveChart = sampleChart(120);
  const detachedChart = sampleChart(240);
  const created = [];
  const callOrder = [];
  const capture = new PreviewFrameCapture({
    preview: fakePreview(),
    skin: fakeSkin(),
    images: { generation: 0 },
    chart: () => liveChart,
    tempo: () => ({
      seconds: (beat) => (Array.isArray(beat) ? beat[0] + beat[1] / beat[2] : beat) * 0.5,
      beat: (seconds) => seconds * 2,
    }),
    duration: () => 120,
    createRenderer: async (options) => {
      created.push(options);
      const bpm = options.chart.BPMList[0].bpm;
      return {
        async prepare() {
          await new Promise((resolve) => setTimeout(resolve, bpm === 240 ? 15 : 1));
        },
        frameDataUrl(seconds, format, quality) {
          callOrder.push({ bpm, seconds, format, quality });
          return "data:image/png;base64,AAAA";
        },
        dispose() {},
      };
    },
  });

  try {
    const first = capture.captureChart(
      detachedChart,
      normalizePreviewFrameRequest({ beat: [2, 0, 1], width: 320, height: 180 }),
    );
    const second = capture.capture(
      normalizePreviewFrameRequest({ beat: [2, 0, 1], width: 320, height: 180 }),
    );
    const [detachedFrame, liveFrame] = await Promise.all([first, second]);

    // 240 BPM => 2 beats is 0.5 seconds; live 120 BPM => 2 beats is 1.0 seconds.
    assert.equal(detachedFrame.seconds, 0.5);
    assert.deepEqual(detachedFrame.beat, [2, 0, 1]);
    assert.equal(Object.isFrozen(detachedFrame), true);
    assert.equal(liveFrame.seconds, 1);
    assert.notEqual(detachedFrame.chartFingerprint, liveFrame.chartFingerprint);
    assert.equal(created[0].chart, detachedChart);
    assert.equal(created[1].chart, liveChart);
    assert.deepEqual(
      callOrder.map((entry) => entry.bpm),
      [240, 120],
    );
  } finally {
    capture.dispose();
  }
});

test("createPreviewApiHost exposes frameForChart only when supplied", async () => {
  const withoutDetached = createPreviewApiHost({
    preview: fakePreview(),
    captureFrame: async () => host().frame(),
  });
  assert.equal(withoutDetached.frameForChart, undefined);

  let calledWith;
  const withDetached = createPreviewApiHost({
    preview: fakePreview(),
    captureFrame: async () => host().frame(),
    captureFrameForChart: async (chart, request) => {
      calledWith = { chart, request };
      return host().frame();
    },
  });
  assert.equal(typeof withDetached.frameForChart, "function");
  const detached = sampleChart(180);
  const spec = normalizePreviewFrameRequest({ seconds: 1 });
  await withDetached.frameForChart(detached, spec);
  assert.equal(calledWith.chart, detached);
  assert.equal(calledWith.request, spec);
});
