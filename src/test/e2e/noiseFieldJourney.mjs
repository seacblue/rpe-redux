/** P0 smoke journey for the visible noise-area preview path. */

import { createCanonical, expression } from "./journeySupport.mjs";

/** Read a small deterministic sample grid from the visible primary canvas. */
function previewSampleExpression() {
  return `(() => {
    const canvas = document.querySelector('#realtime-preview');
    if (!canvas || canvas.width <= 0 || canvas.height <= 0 || canvas.hidden) return null;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const points = [
      [0.25, 0.25], [0.5, 0.25], [0.75, 0.25],
      [0.25, 0.5], [0.5, 0.5], [0.75, 0.5],
      [0.25, 0.75], [0.5, 0.75], [0.75, 0.75],
    ];
    const pixels = points.map(([x, y]) => [...context.getImageData(
      Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1,
    ).data]);
    return { width: canvas.width, height: canvas.height, pixels };
  })()`;
}

/** Wait for one painted primary-canvas sample and return its sample grid. */
async function waitForPreviewPixel(runner, label) {
  await runner.waitFor(label, () =>
    runner.evaluate(`(() => {
      const canvas = document.querySelector('#realtime-preview');
      if (!canvas || canvas.width <= 0 || canvas.height <= 0 || canvas.hidden) return false;
      const context = canvas.getContext('2d');
      if (!context) return false;
      return context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data[3] > 0;
    })()`),
  );
  return runner.evaluate(previewSampleExpression());
}

/** Create a chart with an active block area and verify the preview paints it. */
export async function experienceNoiseField(runner) {
  await runner.waitFor("editor document runtime", async () => {
    const state = await runner.callApi("window.redux.document.state()");
    return state?.ok === true;
  });
  const { chart } = await createCanonical(runner, "Noise baseline");
  const baseline = await waitForPreviewPixel(runner, "baseline preview surface painted");
  chart.META.name = "Noise Field Smoke";
  chart.blockAreaList = [
    {
      Name: "Smoke noise area",
      bottomLeft: { x: -512, y: -256 },
      topRight: { x: 512, y: 256 },
      appearTime: [0, 0, 1],
      disappearTime: [8, 0, 1],
      activeIntervals: [
        {
          startTime: [0, 0, 1],
          endTime: [8, 0, 1],
        },
      ],
      isInvert: false,
      moveXEvents: [],
      moveYEvents: [],
      rotateEvents: [],
      scaleXEvents: [],
      scaleYEvents: [],
    },
  ];

  const result = await runner.callApi(
    `window.redux.document.create(${expression({
      name: chart.META.name,
      chart,
      replace: "discard",
    })})`,
  );
  runner.assert(result.ok === true, `noise chart create failed: ${JSON.stringify(result)}`);
  await runner.waitFor("noise chart loading modal close", () =>
    runner.evaluate(
      "!document.querySelector('dialog.redux-chart-loading[open]') && !document.querySelector('.redux-modal-scrim')",
    ),
  );
  await runner.waitFor("noise preview frame", () =>
    runner.evaluate(`(() => {
      const current = ${previewSampleExpression()};
      const baseline = ${JSON.stringify(baseline)};
      return current && JSON.stringify(current.pixels) !== JSON.stringify(baseline.pixels);
    })()`),
  );
  const painted = await waitForPreviewPixel(runner, "noise preview surface painted");
  runner.assert(
    painted && baseline && painted.width > 0 && painted.height > 0 && painted.pixels[4][3] > 0,
    `noise preview did not paint a visible surface: ${JSON.stringify({ baseline, painted })}`,
  );
  runner.assert(
    JSON.stringify(painted.pixels) !== JSON.stringify(baseline.pixels),
    `noise area did not change the visible preview sample: ${JSON.stringify({ baseline, painted })}`,
  );
  await runner.screenshot("experience-noise-field");
}

experienceNoiseField.startsAtHome = true;
