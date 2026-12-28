import assert from "node:assert/strict";
import test from "node:test";
import { createChart } from "../../core/global/chart/chart.ts";
import { chart } from "../../core/api/chart.ts";
import { connectChartApi, createChartApi } from "../../core/edit/chart/api.ts";

test("the internal chart read interface is asynchronous for every read operation", async () => {
  const chartApi = createChartApi({ chart: () => createChart() });
  const operations = [
    chartApi.state(),
    chartApi.range(),
    chartApi.read("metadata"),
    chartApi.snapshot(),
    chartApi.metadata(),
    chartApi.resources(),
    chartApi.lines(),
    chartApi.lineGroups(),
    chartApi.lineSummaries(),
    chartApi.line("missing"),
    chartApi.parentId("missing"),
    chartApi.notes(),
    chartApi.note("missing"),
    chartApi.events(),
    chartApi.event("missing"),
    chartApi.inspect(),
  ];

  for (const operation of operations) {
    assert.equal(typeof operation?.then, "function");
    await operation;
  }
});

test("a worker page that crosses a revision is rejected as stale", async () => {
  const chart = createChart();
  let revision = { chartFingerprint: "revision-1", generation: 1 };
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const chartApi = createChartApi({
    chart: () => chart,
    revision: () => revision,
    analysis: () => ({
      async readPage() {
        await waiting;
        return { items: [], total: 0 };
      },
    }),
  });

  const pending = chartApi.read("notes");
  revision = { chartFingerprint: "revision-2", generation: 2 };
  release();
  const result = await pending;

  assert.equal(result.status, "stale_read");
  assert.equal(result.requestedGeneration, 1);
  assert.equal(result.currentGeneration, 2);
});

test("the public chart facade is asynchronous for every read operation", async () => {
  const disconnect = connectChartApi({ chart: () => createChart() });
  try {
    const operations = [
      chart.state(),
      chart.range(),
      chart.read("metadata"),
      chart.metadata(),
      chart.lines(),
      chart.notes(),
      chart.events(),
      chart.resources(),
      chart.lineGroups(),
      chart.line("missing"),
      chart.parentId("missing"),
      chart.note("missing"),
      chart.event("missing"),
      chart.inspect(),
    ];
    for (const operation of operations) {
      assert.equal(typeof operation?.then, "function");
      await operation;
    }
  } finally {
    disconnect();
  }
});
