/** Export projection turns editor media elements into native judge lines. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart } from "../../../core/global/chart/chart.ts";
import {
  projectChartForExport,
  serializeChartForExport,
} from "../../../core/global/chart/exportProjection.ts";
import { packageEntries } from "../../../core/global/document/package.ts";

function mediaElement(overrides = {}) {
  return {
    id: "media-1",
    Name: "Backdrop",
    Group: 1,
    assetName: "images/backdrop.png",
    Texture: "images/backdrop.png",
    position: { x: 12, y: -4, z: 7 },
    rotation: 15,
    scale: { x: 2, y: 0.5 },
    attachUI: "score",
    ...overrides,
  };
}

test("media elements become texture judge lines and leave editor collections out of export", () => {
  const chart = createChart();
  chart.reduxNoiseAreaGroups = ["", "Noise"];
  chart.reduxMediaElementGroups = ["", "Media"];
  chart.mediaElementList = [mediaElement()];

  const projected = projectChartForExport(chart, "media.pez");
  const line = projected.judgeLineList?.[1];
  assert.ok(line);
  assert.equal(projected.mediaElementList, undefined);
  assert.equal(projected.reduxMediaElementGroups, undefined);
  assert.equal(projected.reduxNoiseAreaGroups, undefined);
  assert.equal(projected.judgeLineList?.length, 2);
  assert.equal(line.Name, "Backdrop");
  assert.equal(line.Texture, "images/backdrop.png");
  assert.equal(line.Group, 1);
  assert.equal(line.attachUI, "score");
  assert.equal(line.zOrder, 7);
  assert.deepEqual(line.notes, []);
  assert.equal(line.eventLayers?.[0]?.moveXEvents?.[0]?.start, 12);
  assert.equal(line.eventLayers?.[0]?.moveYEvents?.[0]?.start, -4);
  assert.equal(line.eventLayers?.[0]?.rotateEvents?.[0]?.start, 15);
  assert.deepEqual(line.extended?.scaleXEvents?.[0]?.start, 2);
  assert.deepEqual(line.extended?.scaleYEvents?.[0]?.start, 0.5);
  assert.deepEqual(
    line.eventLayers?.[0]?.alphaEvents?.map((event) => event.start),
    [1],
  );

  const serialized = JSON.parse(serializeChartForExport(chart, "media.pez"));
  assert.equal(Object.hasOwn(serialized, "mediaElementList"), false);
  assert.equal(Object.hasOwn(serialized, "reduxMediaElementGroups"), false);
  assert.equal(serialized.judgeLineList[1].Texture, "images/backdrop.png");
  assert.equal(chart.mediaElementList[0].Texture, "images/backdrop.png");
});

test("PEZ packaging remaps a converted media texture like any judge-line texture", () => {
  const chart = createChart();
  chart.mediaElementList = [mediaElement()];
  const entries = packageEntries(
    chart,
    new Map([["images/backdrop.png", new Uint8Array([1, 2, 3])]]),
    "media.pez",
  );
  const chartEntry = [...entries.keys()].find(
    (name) => name.endsWith(".json") && name !== "info.txt",
  );
  const assetEntry = [...entries.keys()].find((name) => name.endsWith(".png"));
  assert.ok(chartEntry);
  assert.ok(assetEntry);
  const exported = JSON.parse(new TextDecoder().decode(entries.get(chartEntry)));
  assert.equal(exported.mediaElementList, undefined);
  assert.equal(exported.judgeLineList[1].Texture, assetEntry);
});
