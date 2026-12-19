/**
 * Library streaming glue: summary + asset manifest + chart frames become a
 * paged document without a whole-project JSON response.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createChart,
  createLine,
  createNote,
  serializeChart,
} from "../../../core/global/chart/chart.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { scanChartJson } from "../../../core/global/chart/streaming/chartJsonScanner.ts";
import {
  buildChartIndex,
  chartHeaderFromScan,
} from "../../../core/global/chart/streaming/chartLineSummary.ts";
import {
  encodeJsonFrame,
  encodeLineFrame,
} from "../../../core/global/chart/streaming/chartStreamCodec.ts";
import { CHART_FRAME } from "../../../core/global/chart/streaming/chartStreamTypes.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { openDocumentChartDocument } from "../../../core/global/documentStore/document.ts";
import { saveDocumentRecord } from "../../../core/global/documentStore/save.ts";

/** A small chart with one note. */
function sampleChart() {
  const chart = createChart();
  chart.META.name = "Library stream";
  chart.judgeLineList = [createLine("Line")];
  chart.judgeLineList[0].notes = [createNote(1, 0, 0.5)];
  return chart;
}

test("documentStore chart document opens from summary and chart frames", async () => {
  const chart = sampleChart();
  const text = serializeChart(chart);
  const scan = scanChartJson(text);
  const header = chartHeaderFromScan(scan);
  const tempo = new TempoMap(header.BPMList);
  const index = buildChartIndex(scan, tempo);
  const frames = [
    encodeJsonFrame(CHART_FRAME.header, header),
    encodeJsonFrame(CHART_FRAME.index, index),
    ...scan.lineRanges.map((range, lineIndex) =>
      encodeLineFrame(lineIndex, scan.text.slice(range.start, range.end)),
    ),
    encodeJsonFrame(CHART_FRAME.end, {}),
  ];
  let omittedLines = false;
  const documentStore = {
    async summary() {
      return {
        document: {
          id: "project-1",
          name: "Library stream",
          revision: 3,
          group: "",
          charter: "",
          composer: "",
          level: "",
          noteCount: 1,
          createdAt: "",
          updatedAt: "",
          size: text.length,
        },
      };
    },
    async assets() {
      return { assets: [] };
    },
    assetUrl() {
      return "";
    },
    async *chartStream(_id, options = {}) {
      omittedLines = options.includeLines === false;
      for (const frame of frames) {
        if (omittedLines && (frame[4] === CHART_FRAME.line || frame[4] === CHART_FRAME.lines)) {
          continue;
        }
        yield frame;
      }
    },
    async chartLines(_id, start, count) {
      const raw = scan.lineRanges
        .slice(start, start + count)
        .map((range) => scan.text.slice(range.start, range.end))
        .join(",");
      return { start, count, raw: `[${raw}]` };
    },
  };
  const opened = await openDocumentChartDocument(documentStore, "project-1");
  assert.equal(opened.project.id, "project-1");
  assert.equal(omittedLines, true);
  assert.equal(opened.chartDocument.lineCount, 1);
  const materialized = await opened.chartDocument.materializeAll();
  assert.equal(chartFingerprint(materialized), chartFingerprint(chart));
});

test("concurrent documentStore line reads share one source batch", async () => {
  const chart = createChart();
  chart.META.name = "Shared batches";
  chart.judgeLineList = Array.from({ length: 20 }, (_, index) => {
    const line = createLine(`Line ${index}`);
    line.notes = [createNote(1, index, 0.5)];
    return line;
  });
  const text = serializeChart(chart);
  const scan = scanChartJson(text);
  const header = chartHeaderFromScan(scan);
  const index = buildChartIndex(scan, new TempoMap(header.BPMList));
  const frames = [
    encodeJsonFrame(CHART_FRAME.header, header),
    encodeJsonFrame(CHART_FRAME.index, index),
    encodeJsonFrame(CHART_FRAME.end, {}),
  ];
  let batchReads = 0;
  const documentStore = {
    async summary() {
      return {
        document: {
          id: "project-1",
          name: "Shared batches",
          revision: 1,
          group: "",
          charter: "",
          composer: "",
          level: "",
          noteCount: 20,
          createdAt: "",
          updatedAt: "",
          size: text.length,
        },
      };
    },
    async assets() {
      return { assets: [] };
    },
    assetUrl() {
      return "";
    },
    async *chartStream() {
      for (const frame of frames) {
        yield frame;
      }
    },
    async chartLines(_id, start, count) {
      batchReads += 1;
      const raw = scan.lineRanges
        .slice(start, start + count)
        .map((range) => scan.text.slice(range.start, range.end))
        .join(",");
      return { start, count, raw: `[${raw}]` };
    },
  };
  const opened = await openDocumentChartDocument(documentStore, "project-1");
  const materialized = await opened.chartDocument.materializeAll();
  assert.equal(batchReads, 1, "eight readers share the one 64-line batch");
  assert.equal(materialized.judgeLineList.length, 20);
});

test("documentStore save uses the streamed commit when chunks are supplied", async () => {
  const calls = [];
  const documentStore = {
    async stageAsset() {
      throw new Error("no uploads expected");
    },
    async commitStream(id, input, chunks) {
      const received = [];
      for await (const chunk of chunks) {
        received.push(chunk);
      }
      calls.push({ id, input, received });
      return { document: { id, revision: 4 } };
    },
    async commit() {
      throw new Error("whole-chart commit must not run");
    },
  };
  const result = await saveDocumentRecord({
    documentStore,
    projectId: "project-1",
    baseRevision: 3,
    chart: {},
    chartJson: "",
    chartChunks: (async function* () {
      yield '{"META":{}';
      yield "}";
    })(),
    name: "Stream save",
    assets: new Map(),
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, "project-1");
  assert.deepEqual(calls[0].received, ['{"META":{}', "}"]);
  assert.equal(result.revision, 4);
});
