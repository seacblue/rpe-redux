/** Export warning inspection reads line metadata without blocking chart edits. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent, createLine } from "../../../core/global/chart/chart.ts";
import {
  chartExportWarnings,
  chartExportWarningsAsync,
} from "../../../core/global/document/export.ts";
import { projectChartForTarget } from "../../../core/global/document/exportPipeline.ts";

/** Build one line whose lossy tracks are selected explicitly. */
function warningLine(texture, { gif = false, text = false, paint = false } = {}) {
  const line = createLine("Warning line");
  line.Texture = texture;
  const layer = line.eventLayers[0];
  layer.gifEvents = gif ? [createEvent(1, 1, 0, 1)] : [];
  layer.textEvents = text ? [createEvent(1, 1, 0, 1)] : [];
  layer.paintEvents = paint ? [createEvent(1, 1, 0, 1)] : [];
  return line;
}

test("async export warnings match synchronous target inspection", async () => {
  const chart = createChart();
  chart.judgeLineList = [
    warningLine("line.png", { gif: true }),
    warningLine("custom.png", { text: true }),
    warningLine("custom.png", { paint: true }),
    warningLine("line.png", { text: true, paint: true }),
    warningLine("line.png"),
  ];
  const sync = chartExportWarnings(chart, "Warning chart", "pez", "phira");
  assert.deepEqual(sync, projectChartForTarget(chart, "phira").warnings);
  const asyncWarnings = await chartExportWarningsAsync(chart, "Warning chart", "pez", "phira");
  assert.deepEqual(asyncWarnings, sync);
  assert.deepEqual(
    asyncWarnings.map((warning) => warning.code),
    [
      "phira.loss.gifEvents",
      "phira.loss.textEvents",
      "phira.loss.paintEvents",
      "phira.loss.textEvents",
    ],
  );
  assert.deepEqual(chartExportWarnings(chart, "Warning chart", "pez", "phira-pro"), []);
  assert.deepEqual(await chartExportWarningsAsync(chart, "Warning chart", "pez", "phira-pro"), []);
});

test("PEZ warning inspection does not deep-clone the editable chart", () => {
  const chart = createChart();
  chart.judgeLineList = [warningLine("line.png", { gif: true })];
  const original = globalThis.structuredClone;
  let cloneCalls = 0;
  globalThis.structuredClone = (...args) => {
    cloneCalls += 1;
    return original(...args);
  };
  try {
    assert.deepEqual(
      chartExportWarnings(chart, "Warning chart", "pez", "phira").map((warning) => warning.code),
      ["phira.loss.gifEvents"],
    );
    assert.equal(cloneCalls, 0);
  } finally {
    globalThis.structuredClone = original;
  }
});

test("async export warnings yield between chunks and support cancellation", async () => {
  const chart = createChart();
  chart.judgeLineList = Array.from({ length: 96 }, () => warningLine("line.png", { gif: true }));
  let settled = false;
  const pending = chartExportWarningsAsync(chart, "Wide chart", "pez", "phira").then((warnings) => {
    settled = true;
    return warnings;
  });
  assert.equal(settled, false);
  assert.equal((await pending).length, 96);

  const controller = new AbortController();
  const cancelled = chartExportWarningsAsync(chart, "Wide chart", "pez", "phira", {
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(
    cancelled,
    (error) => error instanceof DOMException && error.name === "AbortError",
  );
});
