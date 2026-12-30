/** Detached read-model coverage for chart media elements and root round-trip. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, parseChart, serializeChart } from "../../../core/global/chart/chart.ts";
import { createMediaElement } from "../../../core/global/chart/media/mediaElementFactory.ts";
import { createChartApi } from "../../../core/edit/chart/api.ts";
import { ChartDocument } from "../../../core/global/chart/streaming/chartDocument.ts";

test("chart API exposes detached media element reads and resources", async () => {
  const source = createChart();
  const element = createMediaElement({ assetName: "images/poster.gif", name: "Poster" });
  source.mediaElementList = [element];
  const api = createChartApi({ chart: () => source });

  const all = await api.mediaElements();
  assert.equal(all.length, 1);
  assert.equal(all[0].Name, "Poster");
  assert.notEqual(all[0], element);
  assert.equal(Object.isFrozen(all[0]), true);
  assert.equal((await api.mediaElement(element.id)).assetName, "images/poster.gif");
  assert.deepEqual(await api.resources(), [
    { kind: "lineTexture", name: "line.png" },
    { kind: "media", name: "images/poster.gif" },
  ]);

  const page = await api.read("mediaElements", { limit: 1 });
  assert.equal(page.status, "ok");
  assert.equal(page.total, 1);
  assert.equal(page.items[0].id, element.id);
});

test("mediaElementList survives plain chart serialization and parsing", () => {
  const source = createChart();
  source.mediaElementList = [createMediaElement({ assetName: "poster.jpg" })];
  const parsed = parseChart(serializeChart(source));
  assert.equal(parsed.mediaElementList?.length, 1);
  assert.equal(parsed.mediaElementList?.[0].assetName, "poster.jpg");
});

test("paged chart document keeps mediaElementList in its header round-trip", async () => {
  const source = createChart();
  source.mediaElementList = [createMediaElement({ assetName: "poster.gif" })];
  const document = ChartDocument.fromChart(source);
  const materialized = await document.materializeAll();
  assert.equal(materialized.mediaElementList?.length, 1);
  assert.equal(materialized.mediaElementList?.[0].assetName, "poster.gif");
});
