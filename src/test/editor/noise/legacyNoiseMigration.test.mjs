/** Open-time migration of legacy `_reduxNoiseLine` judge lines into native block areas. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine } from "../../../core/global/chart/chart.ts";
import { parseChartEntries } from "../../../core/global/document/chartParsing.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  isBlockAreaInverted,
} from "../../../core/global/chart/noise/blockArea.ts";
import { isChartObjectId } from "../../../core/global/chart/identity.ts";
import {
  chartHasLegacyNoiseLines,
  LegacyNoiseMigrationError,
  migrateLegacyNoiseLines,
} from "../../../core/global/chart/noise/legacyNoiseMigration.ts";
import { ChartDocument } from "../../../core/global/chart/streaming/chartDocument.ts";
import { scanChartJson } from "../../../core/global/chart/streaming/chartJsonScanner.ts";
import {
  buildChartIndex,
  chartHeaderFromScan,
} from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

const beat = (value) => [value, 0, 1];
const event = (start, end, from, to, extra = {}) => ({
  startTime: beat(start),
  endTime: beat(end),
  start: from,
  end: to,
  easingType: 1,
  ...extra,
});

function legacySettings(overrides = {}) {
  const { area, ...rest } = overrides;
  return {
    version: 2,
    invert: false,
    ...rest,
    area: {
      bottomLeft: { x: -0.5, y: -0.5 },
      topRight: { x: 0.5, y: 0.5 },
      appearTime: beat(0),
      disappearTime: beat(10),
      activeIntervals: [],
      ...area,
    },
  };
}

function legacyNoiseLine(overrides = {}) {
  return {
    ...createLine("Legacy Noise"),
    notes: [],
    eventLayers: [],
    _reduxNoiseLine: legacySettings(),
    ...overrides,
  };
}

function legacyChart(lines, overrides = {}) {
  return {
    ...createChart(),
    judgeLineList: lines,
    ...overrides,
  };
}

test("migrates a standalone legacy line into a native block area and removes the marker", () => {
  const line = legacyNoiseLine({
    eventLayers: [
      {
        moveXEvents: [event(0, 2, 10, 50)],
        moveYEvents: [event(0, 2, 0, 20)],
        rotateEvents: [event(0, 2, 0, 45)],
      },
    ],
    extended: {
      scaleXEvents: [event(0, 2, 200, 260)],
      scaleYEvents: [event(0, 2, 100, 140)],
    },
    _reduxNoiseLine: legacySettings({
      invert: true,
      area: {
        activeIntervals: [
          { startTime: beat(1), endTime: beat(3), readyFlash: 0.25, noteTag: "pulse" },
        ],
      },
    }),
  });
  const chart = legacyChart([line, createLine("Standard")]);

  const result = migrateLegacyNoiseLines(chart);

  assert.equal(chartHasLegacyNoiseLines(chart), true);
  assert.deepEqual(result.migratedLines, [0]);
  assert.deepEqual(result.removedLines, [0]);
  assert.equal(chartHasLegacyNoiseLines(result.chart), false);
  assert.equal(result.chart.judgeLineList.length, 1);
  assert.equal(result.chart.judgeLineList[0].Name, "Standard");
  assert.equal(result.chart.blockAreaList.length, 1);
  const area = result.chart.blockAreaList[0];
  assert.equal(area.Name, "Legacy Noise");
  assert.equal(isBlockAreaInverted(area), true);
  assert.deepEqual(area.bottomLeft, { x: -0.5, y: -0.5 });
  assert.deepEqual(area.topRight, { x: 0.5, y: 0.5 });
  assert.equal(area.moveXEvents[0].end, 50);
  assert.equal(area.moveYEvents[0].end, 20);
  assert.equal(area.rotateEvents[0].end, 45);
  assert.equal(area.scaleXEvents[0].end, 260);
  assert.equal(area.scaleYEvents[0].end, 140);
  assert.equal(area.activeIntervals.length, 1);
  assert.equal(area.activeIntervals[0].readyFlash, 0.25);
  assert.equal(area.activeIntervals[0].noteTag, "pulse");
  assert.ok(isChartObjectId(area.id));
  const areaIds = new Set([area.id]);
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    for (const entry of area[track]) {
      assert.ok(isChartObjectId(entry.id));
      assert.equal(areaIds.has(entry.id), false);
      areaIds.add(entry.id);
    }
  }
});

test("keeps a sole legacy line as an inert line so the chart still has a judge line", () => {
  const chart = legacyChart([legacyNoiseLine()]);
  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.removedLines, []);
  assert.equal(result.chart.judgeLineList.length, 1);
  const line = result.chart.judgeLineList[0];
  assert.equal(Object.hasOwn(line, "_reduxNoiseLine"), false);
  assert.equal(line.eventLayers[0].alphaEvents[0].start, 0);
  assert.equal(line.eventLayers[0].alphaEvents[0].end, 0);
  assert.ok(isChartObjectId(line.eventLayers[0].alphaEvents[0].id));
  assert.equal(result.chart.blockAreaList.length, 1);
});

test("keeps a referenced legacy line inert and preserves parent indices", () => {
  const child = { ...createLine("Child"), father: 0 };
  const chart = legacyChart([legacyNoiseLine(), child]);
  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.removedLines, []);
  assert.equal(result.chart.judgeLineList.length, 2);
  assert.equal(Object.hasOwn(result.chart.judgeLineList[0], "_reduxNoiseLine"), false);
  assert.equal(result.chart.judgeLineList[1].father, 0);
  assert.equal(result.chart.blockAreaList.length, 1);
});

test("removes a standalone legacy line and remaps father indices and shader references", () => {
  const parent = createLine("Parent");
  const child = { ...createLine("Child"), father: 1 };
  const chart = legacyChart([legacyNoiseLine({ Name: "Orphan" }), parent, child], {
    effects: [{ startTime: beat(0), endTime: beat(1), line: 1 }],
  });

  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.migratedLines, [0]);
  assert.deepEqual(result.removedLines, [0]);
  assert.equal(result.chart.judgeLineList.length, 2);
  assert.equal(result.chart.judgeLineList[0].Name, "Parent");
  assert.equal(result.chart.judgeLineList[1].father, 0);
  assert.equal(result.chart.effects[0].line, 0);
  assert.equal(result.chart.blockAreaList.length, 1);
});

test("removes a chain of legacy lines together when no remaining child references them", () => {
  const parent = legacyNoiseLine({ Name: "Legacy Parent" });
  const child = legacyNoiseLine({ Name: "Legacy Child", father: 0 });
  const standard = createLine("Standard");
  const chart = legacyChart([parent, child, standard]);

  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.migratedLines, [0, 1]);
  assert.deepEqual(result.removedLines, [0, 1]);
  assert.deepEqual(
    result.chart.judgeLineList.map((line) => line.Name),
    ["Standard"],
  );
  assert.equal(result.chart.blockAreaList.length, 2);
  assert.equal(chartHasLegacyNoiseLines(result.chart), false);
});

test("falls back to baking for complex parent motion", () => {
  const grandparent = {
    ...createLine("Moving Grandparent"),
    eventLayers: [{ rotateEvents: [event(0, 2, 0, 90, { easingType: 2 })] }],
  };
  const parent = {
    ...createLine("Parent"),
    father: 0,
    eventLayers: [],
  };
  const noiseChild = legacyNoiseLine({
    Name: "Baked Child",
    father: 1,
    rotateWithFather: true,
    extended: {
      scaleXEvents: [event(0, 2, 100, 100)],
      scaleYEvents: [event(0, 2, 100, 100)],
    },
  });
  const chart = legacyChart([grandparent, parent, noiseChild]);

  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.migratedLines, [2]);
  assert.deepEqual(result.removedLines, [2]);
  assert.equal(result.chart.judgeLineList.length, 2);
  assert.equal(chartHasLegacyNoiseLines(result.chart), false);
  const area = result.chart.blockAreaList[0];
  assert.ok(area.moveXEvents.length > 1);
  assert.ok(area.moveYEvents.length > 1);
  assert.ok(area.rotateEvents.length > 1);
  assert.ok(area.scaleXEvents.length > 1);
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    for (const entry of area[track]) {
      assert.ok(Number.isFinite(entry.start));
      assert.ok(Number.isFinite(entry.end));
    }
  }
});

test("fails atomically with a diagnostic when legacy content would be lost", () => {
  const chart = legacyChart([
    legacyNoiseLine({
      notes: [{ startTime: beat(0), type: 1, x: 0, y: 0 }],
    }),
    createLine("Standard"),
  ]);

  assert.throws(
    () => migrateLegacyNoiseLines(chart),
    (error) => {
      assert.ok(error instanceof LegacyNoiseMigrationError);
      assert.equal(error.name, "LegacyNoiseMigrationError");
      assert.deepEqual(
        error.issues.map((issue) => [issue.index, issue.code]),
        [[0, "incompatible_content"]],
      );
      assert.match(error.message, /line 0/);
      assert.match(error.message, /1 note/);
      return true;
    },
  );
  assert.equal(chart.blockAreaList, undefined);
  assert.equal(chartHasLegacyNoiseLines(chart), true);
});

test("fails with a diagnostic for unsupported legacy settings versions", () => {
  const chart = legacyChart([
    legacyNoiseLine({ _reduxNoiseLine: { version: 1, invert: true } }),
    createLine("Standard"),
  ]);
  assert.throws(
    () => migrateLegacyNoiseLines(chart),
    (error) => {
      assert.ok(error instanceof LegacyNoiseMigrationError);
      assert.equal(error.issues[0].code, "invalid_settings");
      assert.match(error.issues[0].detail, /version 1/);
      return true;
    },
  );
});

test("a null legacy marker is stripped without hiding an ordinary line", () => {
  const chart = legacyChart([{ ...createLine("Old marker residue"), _reduxNoiseLine: null }]);
  const result = migrateLegacyNoiseLines(chart);
  assert.deepEqual(result.migratedLines, [0]);
  assert.deepEqual(result.removedLines, []);
  assert.equal(result.chart.judgeLineList.length, 1);
  assert.equal(Object.hasOwn(result.chart.judgeLineList[0], "_reduxNoiseLine"), false);
  assert.equal(result.chart.blockAreaList, undefined);
});

test("is idempotent and returns the input chart when there is no marker", () => {
  const clean = createChart();
  const unchanged = migrateLegacyNoiseLines(clean);
  assert.equal(unchanged.chart, clean);
  assert.deepEqual(unchanged.migratedLines, []);

  const chart = legacyChart([legacyNoiseLine(), createLine("Standard")], {
    blockAreaList: [
      {
        id: "existing",
        Name: "Existing",
        appearTime: beat(0),
        disappearTime: beat(10),
        bottomLeft: { x: -1, y: -1 },
        topRight: { x: 1, y: 1 },
        activeIntervals: [],
        moveXEvents: [],
        moveYEvents: [],
        rotateEvents: [],
        scaleXEvents: [],
        scaleYEvents: [],
      },
    ],
  });
  const once = migrateLegacyNoiseLines(chart);
  const twice = migrateLegacyNoiseLines(once.chart);
  assert.equal(twice.chart, once.chart);
  assert.deepEqual(twice.migratedLines, []);
  assert.equal(once.chart.blockAreaList.length, 2);
  assert.equal(once.chart.blockAreaList[0].Name, "Existing");
  assert.equal(once.chart.blockAreaList[1].Name, "Legacy Noise");
});

test("chart parsing migrates legacy noise before the candidate is returned", () => {
  const source = legacyChart([legacyNoiseLine(), createLine("Standard")], {
    META: { name: "Legacy chart", RPEVersion: 183 },
  });
  const bytes = new TextEncoder().encode(JSON.stringify(source));
  const parsed = parseChartEntries([["legacy.json", bytes]]);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.candidates.length, 1);
  const chart = parsed.candidates[0].chart;
  assert.equal(chartHasLegacyNoiseLines(chart), false);
  assert.equal(chart.blockAreaList.length, 1);
  assert.equal(
    chart.judgeLineList.some((line) => "_reduxNoiseLine" in line),
    false,
  );
});

test("paged chart indexes flag legacy noise before any line is materialized", async () => {
  const source = legacyChart([legacyNoiseLine(), createLine("Standard")], {
    META: { name: "Legacy paged chart", RPEVersion: 183 },
  });
  const scan = scanChartJson(JSON.stringify(source));
  const index = buildChartIndex(scan, new TempoMap(scan.header.BPMList), {
    includeFingerprints: false,
  });
  assert.equal(index.lines[0].legacyNoise, true);
  assert.equal(index.lines[1].legacyNoise, undefined);

  const document = new ChartDocument({
    header: chartHeaderFromScan(scan),
    index,
    provider: {
      lineCount: scan.lineRanges.length,
      async readLine(lineIndex) {
        const range = scan.lineRanges[lineIndex];
        return range ? scan.text.slice(range.start, range.end) : undefined;
      },
    },
  });
  assert.equal(document.hasLegacyNoiseLines, true);
  assert.equal(document.line(0), undefined);

  const materialized = await document.materializeAll();
  const migrated = migrateLegacyNoiseLines(materialized);
  assert.equal(chartHasLegacyNoiseLines(migrated.chart), false);
  assert.equal(migrated.chart.blockAreaList.length, 1);
  assert.equal(migrated.chart.judgeLineList.length, 1);

  const cleanSource = legacyChart([createLine("Clean")], {
    META: { name: "Clean paged chart", RPEVersion: 183 },
  });
  const cleanScan = scanChartJson(JSON.stringify(cleanSource));
  const cleanDocument = new ChartDocument({
    header: chartHeaderFromScan(cleanScan),
    index: buildChartIndex(cleanScan, new TempoMap(cleanScan.header.BPMList), {
      includeFingerprints: false,
    }),
    provider: {
      lineCount: cleanScan.lineRanges.length,
      async readLine(lineIndex) {
        const range = cleanScan.lineRanges[lineIndex];
        return range ? cleanScan.text.slice(range.start, range.end) : undefined;
      },
    },
  });
  assert.equal(cleanDocument.hasLegacyNoiseLines, false);
});
