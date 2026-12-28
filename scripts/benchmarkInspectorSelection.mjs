/**
 * Inspector selection benchmark: measures what one selection publication costs the
 * Inspector under a heavy load.
 *
 * A pointer selection publishes a session change, and the editor answers it with
 * the same synchronous work on every publication: the shared selection routing,
 * the notes pane's property rows, the events pane's entries, and — while the
 * batch-edit pane is open — a full plan of the batch over the whole selection.
 * This script drives those steps directly, outside React and outside the canvas,
 * so a slow step is attributable to the algorithm rather than to the browser.
 *
 * Each step is measured at several selection sizes because the cost is per
 * selected object: the reported median answers "may this run inside a frame".
 *
 *   node --expose-gc scripts/benchmarkInspectorSelection.mjs
 *   node --expose-gc scripts/benchmarkInspectorSelection.mjs --sizes 1,500,5000
 *   node --expose-gc scripts/benchmarkInspectorSelection.mjs --chart-file path/to/chart.json
 *   node --expose-gc scripts/benchmarkInspectorSelection.mjs --json > selection.json
 *
 * Flags:
 *   --iters N            measured publications per step (default 20; 5 warmups run first)
 *   --sizes a,b,c        selected-object counts to measure (default 1,100,1000,5000)
 *   --lines N            lines in the synthetic chart (default 100)
 *   --notes N            notes on the measured line (default 6000)
 *   --events N           events on the measured line (default 1000)
 *   --target-line N      zero-based line the selection lives on (default 3)
 *   --chart-file PATH    measure one chart JSON; repeat the flag for several files
 *   --json               machine-readable output on stdout; progress notes go to stderr
 *
 * Budget: one publication must finish inside 4 ms. A 60 Hz frame is 16.7 ms, and
 * the publication shares it with the canvas draw, the React commit, and layout, so
 * a quarter of the frame is the ceiling for the synchronous inspector work. The run
 * is report-only: it never exits non-zero because a machine is slow or a budget is
 * missed, so it is useful as a profiler and as an acceptance measurement.
 *
 * Scope: the React views behind these steps are not mounted here — a `.tsx` view is
 * not loadable outside the bundler — so the reported numbers are the model and
 * planning cost the editor pays before React runs. DOM and commit cost are measured
 * in the running application (`scripts/benchmarkBrowserPreview.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename } from "node:path";
import { performance } from "node:perf_hooks";

import { createChart, createLine, parseChart } from "../src/core/global/chart/chart.ts";
import { EditorSession } from "../src/core/edit/session/session.ts";
import { TempoMap } from "../src/core/global/chart/timing/tempo.ts";
import { captureSelection } from "../src/core/edit/selection/snapshot.ts";
import { previewMultiEdit } from "../src/core/edit/multiEdit/plan.ts";
import { createNotesInspectorState } from "../src/frontend/screens/editor/inspector/notes/model.ts";
import { renderProperties } from "../src/frontend/screens/editor/inspector/notes/noteInspector.ts";
import { createEventInspectorState } from "../src/frontend/screens/editor/inspector/events/model.ts";
import { renderEventInspector } from "../src/frontend/screens/editor/inspector/events/eventInspector.ts";
import { resolveSelectionPane } from "../src/frontend/screens/editor/workspace/runtime/bridge/selectionPaneRouting.ts";

/** Per-publication budget in milliseconds (60 Hz frame is 16.7 ms; the inspector gets 4). */
const PUBLICATION_BUDGET_MS = 4;

// The event pane publishes its React view through a dynamic import. A view module
// is TSX, which this runtime cannot load outside the bundler, and a failed load per
// publication would be measured as inspector cost. Stubbing view modules keeps every
// step on the model and planning work this script exists to measure.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".tsx")) {
      return { format: "module", source: "export {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

/**
 * Unmeasured publications before sampling.
 *
 * The field descriptors, the note-field table, and the plan's helpers are built and
 * JIT-compiled on first touch; five warmups keep that out of the samples so the
 * numbers describe the publication cost a user's thousandth selection sees.
 */
const WARMUP_PUBLICATIONS = 5;

/** Steps measured at every selection size, in execution order. */
const OPERATIONS = ["notes-inspector", "event-inspector", "selection-routing", "batch-plan"];

/**
 * Parses argv into options, rejecting unknown flags instead of silently ignoring them.
 *
 * @param {string[]} argv arguments after the script name
 * @returns {{
 *   iters: number, sizes: number[], lines: number, notes: number, events: number,
 *   targetLine: number, json: boolean, chartFiles: string[]
 * }}
 */
function parseOptions(argv) {
  const options = {
    iters: 20,
    sizes: [1, 100, 1000, 5000],
    lines: 100,
    notes: 6000,
    events: 1000,
    targetLine: 3,
    json: false,
    chartFiles: [],
  };
  const number = (flag, value) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`${flag} requires a non-negative number, received ${value}`);
    }
    return parsed;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--json") {
      options.json = true;
    } else if (flag === "--iters") {
      options.iters = number(flag, value);
      index += 1;
    } else if (flag === "--sizes") {
      options.sizes = String(value)
        .split(",")
        .map((entry) => number(flag, entry));
      index += 1;
    } else if (flag === "--lines") {
      options.lines = number(flag, value);
      index += 1;
    } else if (flag === "--notes") {
      options.notes = number(flag, value);
      index += 1;
    } else if (flag === "--events") {
      options.events = number(flag, value);
      index += 1;
    } else if (flag === "--target-line") {
      options.targetLine = number(flag, value);
      index += 1;
    } else if (flag === "--chart-file") {
      if (!value) {
        throw new Error("--chart-file requires a JSON path");
      }
      options.chartFiles.push(value);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${flag}`);
    }
  }
  if (!Number.isInteger(options.iters) || options.iters < 1) {
    throw new Error(`--iters must be a positive integer, received ${options.iters}`);
  }
  if (!options.sizes.length || options.sizes.some((size) => !Number.isInteger(size) || size < 1)) {
    throw new Error("--sizes must list positive integers");
  }
  return options;
}

/**
 * Summarizes one sample set in milliseconds with three decimals.
 *
 * @param {number[]} samples wall-clock durations in milliseconds
 * @returns {{ median: number, p95: number, max: number, overBudget: boolean }}
 */
function summarize(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  const at = (quantile) =>
    sorted[Math.min(sorted.length - 1, Math.floor(quantile * sorted.length))];
  const round = (value) => Math.round(value * 1000) / 1000;
  const median = at(0.5);
  const p95 = at(0.95);
  return {
    median: round(median),
    p95: round(p95),
    max: round(sorted[sorted.length - 1]),
    overBudget: median > PUBLICATION_BUDGET_MS || p95 > PUBLICATION_BUDGET_MS,
  };
}

/**
 * Builds a deterministic synthetic chart whose measured line is the heavy one.
 *
 * Note times are consecutive eighth beats so ordering, distribution, and beat
 * arithmetic see realistic neighbours, and every line carries alpha events so the
 * event pane always has a target.
 *
 * @param {number} lines judge line count
 * @param {number} notes notes on the measured line
 * @param {number} events events on the measured line
 * @param {number} targetLine zero-based line that carries the measured load
 * @returns {import("../src/core/global/chart/chart.ts").Chart}
 */
function buildSyntheticChart(lines, notes, events, targetLine) {
  const chart = createChart();
  chart.META = { ...chart.META, name: `synthetic ${lines} lines, ${notes} notes on line` };
  chart.BPMList = [{ bpm: 180, startTime: [0, 0, 1] }];
  const judgeLineList = [];
  for (let lineIndex = 0; lineIndex < lines; lineIndex += 1) {
    const line = createLine(`Line ${lineIndex}`);
    const lineNotes = lineIndex === targetLine ? notes : Math.min(notes, 760);
    const lineEvents = lineIndex === targetLine ? events : Math.min(events, 30);
    const built = [];
    for (let noteIndex = 0; noteIndex < lineNotes; noteIndex += 1) {
      const beat = Math.floor(noteIndex / 8);
      built.push({
        type: noteIndex % 7 === 0 ? 2 : 1,
        positionX: ((noteIndex * 37) % 1350) - 675,
        startTime: [beat, 0, 8],
        endTime: [beat + (noteIndex % 7 === 0 ? 1 : 0), 0, 8],
        alpha: 255,
        above: 1,
        size: 1,
      });
    }
    line.notes = built;
    line.eventLayers[0].alphaEvents = [];
    for (let eventIndex = 0; eventIndex < lineEvents; eventIndex += 1) {
      line.eventLayers[0].alphaEvents.push({
        startTime: [eventIndex, 0, 4],
        endTime: [eventIndex + 1, 0, 4],
        start: 255,
        end: 255,
      });
    }
    judgeLineList.push(line);
  }
  chart.judgeLineList = judgeLineList;
  return chart;
}

/**
 * Counts lines, notes, and events so each report row states its workload.
 *
 * @param {import("../src/core/global/chart/chart.ts").Chart} chart parsed or synthetic chart
 * @returns {{ lines: number, notes: number, events: number }}
 */
function chartSize(chart) {
  let notes = 0;
  let events = 0;
  for (const line of chart.judgeLineList ?? []) {
    notes += line.notes?.length ?? 0;
    for (const layer of [...(line.eventLayers ?? []), line.extended]) {
      if (!layer) {
        continue;
      }
      for (const value of Object.values(layer)) {
        if (Array.isArray(value)) {
          events += value.length;
        }
      }
    }
  }
  return { lines: chart.judgeLineList?.length ?? 0, notes, events };
}

/**
 * Splits the requested selection into the two alternating member sets one sample
 * switches between.
 *
 * A publication only republishes when the selection it reads actually differs, so
 * every sample alternates the two sets. That is also what a marquee drag does:
 * membership changes on every pointer move, and each move repaints the pane.
 *
 * @param {number} size selected objects per sample
 * @param {number} available objects the chart holds
 * @returns {{ first: number[], second: number[] }} member indexes per sample parity
 */
function selectionPairs(size, available) {
  const first = [];
  const second = [];
  for (let index = 0; index < size; index += 1) {
    (index % 2 === 0 ? first : second).push(index);
  }
  if (second.length === 0) {
    // A single selected object still has to move for the pane to republish.
    second.push(Math.min(size, available - 1));
  }
  return { first, second };
}

/**
 * Builds the timeline stand-in the event inspector reads.
 *
 * @returns {object} the two timeline methods the event inspector calls
 */
function timelineStub() {
  return {
    setPreview() {},
    changed() {},
  };
}

/**
 * Measures one step at every requested selection size.
 *
 * @param {{
 *   session: EditorSession, tempo: TempoMap, notesState: object, eventsState: object,
 *   timeline: object, sizes: number[], iters: number
 * }} context measurement context
 * @param {string} operation one of {@link OPERATIONS}
 * @returns {{ size: number, stats: object | null }[]}
 */
function measureOperation(context, operation) {
  const { session, tempo, notesState, eventsState, timeline, iters } = context;
  const line = session.chart.judgeLineList?.[session.lineIndex];
  const available =
    operation === "event-inspector"
      ? (line?.eventLayers?.[0]?.alphaEvents?.length ?? 0)
      : (line?.notes?.length ?? 0);
  const rows = [];
  const measured = new Set();
  for (const requested of context.sizes) {
    const size = Math.min(requested, available);
    if (size < 1) {
      rows.push({ size: requested, stats: null, skipped: "no target in chart" });
      continue;
    }
    if (measured.has(size)) {
      // Two requested sizes clamp onto the objects the chart actually holds.
      continue;
    }
    measured.add(size);
    const { first, second } = selectionPairs(size, available);
    const step = (index) => {
      const members = index % 2 === 0 ? first : second;
      session.selectionRevision += 1;
      if (operation === "event-inspector") {
        session.focus = "events";
        session.eventSelection = new Set(members.map((member) => `alphaEvents:${member}`));
        renderEventInspector(
          session,
          tempo,
          () => 0,
          () => {},
          () => {},
          () => null,
          timeline,
          eventsState,
        );
        return;
      }
      session.focus = "notes";
      session.eventSelection = new Set();
      session.selection = new Set(members);
      if (operation === "notes-inspector") {
        renderProperties(
          session,
          notesState,
          tempo,
          () => {},
          () => null,
          false,
          {
            names: () => [],
            add: async () => null,
          },
        );
      } else if (operation === "selection-routing") {
        resolveSelectionPane(session, 0, {
          activePane: "notes",
          multiEditCommitting: false,
          trajectoryActive: false,
          curveEditorOpen: false,
          pointerSelection: true,
          initialRoute: false,
          lineChanged: false,
        });
      } else {
        const snapshot = captureSelection(session);
        previewMultiEdit(snapshot, "notes", {
          field: "positionX",
          operation: "By",
          lower: 10,
        });
      }
    };
    for (let index = 0; index < WARMUP_PUBLICATIONS; index += 1) {
      step(index);
    }
    globalThis.gc?.();
    const samples = [];
    for (let index = 0; index < iters; index += 1) {
      const started = performance.now();
      step(index);
      samples.push(performance.now() - started);
    }
    rows.push({ size, stats: summarize(samples) });
  }
  return rows;
}

/**
 * Runs the whole battery on one chart case.
 *
 * @param {{ name: string, build: () => object }} chartCase case under test
 * @param {object} options parsed options
 * @returns {{ size: object, rows: object[] }}
 */
function runCase(chartCase, options) {
  const chart = chartCase.build();
  const size = chartSize(chart);
  const session = new EditorSession(chart);
  session.lineIndex = Math.min(options.targetLine, Math.max(0, size.lines - 1));
  const context = {
    session,
    tempo: new TempoMap(chart.BPMList),
    notesState: createNotesInspectorState(),
    eventsState: createEventInspectorState(),
    timeline: timelineStub(),
    sizes: options.sizes,
    iters: options.iters,
  };
  const rows = OPERATIONS.map((operation) => ({
    operation,
    sizes: measureOperation(context, operation),
  }));
  return { size, rows };
}

/**
 * Formats one measurement row.
 *
 * @param {{ size: number, stats: object | null, skipped?: string }} row measured size
 * @returns {string}
 */
function formatRow(row) {
  const { stats } = row;
  if (!stats) {
    return `    ${`${row.size} selected`.padEnd(14)} skipped (${row.skipped})`;
  }
  const cell = (value) => String(value).padStart(7);
  return (
    `    ${`${row.size} selected`.padEnd(14)} med ${cell(stats.median)}  p95 ${cell(stats.p95)}  ` +
    `max ${cell(stats.max)}  ${stats.overBudget ? `OVER ${PUBLICATION_BUDGET_MS} ms` : "within budget"}`
  );
}

/**
 * Prints the human-readable report.
 *
 * @param {{ iters: number, charts: object[] }} report run result
 */
function printHuman(report) {
  console.log(
    `Inspector selection benchmark — per-publication budget ${PUBLICATION_BUDGET_MS} ms (60 Hz frame is 16.7 ms)`,
  );
  console.log(`iters ${report.iters}, cost is per selected object\n`);
  for (const chart of report.charts) {
    console.log(
      `### ${chart.name}  lines ${chart.size.lines}  notes ${chart.size.notes}  events ${chart.size.events}`,
    );
    for (const row of chart.rows) {
      console.log(`  ${row.operation}`);
      for (const sizeRow of row.sizes) {
        console.log(formatRow(sizeRow));
      }
    }
    console.log("");
  }
  const over = [];
  for (const chart of report.charts) {
    for (const row of chart.rows) {
      for (const sizeRow of row.sizes) {
        if (sizeRow.stats?.overBudget) {
          over.push(`${chart.name} ${row.operation} at ${sizeRow.size}`);
        }
      }
    }
  }
  console.log(
    over.length === 0
      ? `All measurements within the ${PUBLICATION_BUDGET_MS} ms budget.`
      : `Over budget (${over.length}): ${over.join(", ")}`,
  );
}

/**
 * Builds the available cases.
 *
 * The synthetic chart always exists, and every `--chart-file` path becomes a case
 * named `file-<file name without extension>`, so the script never carries a
 * machine-specific chart location.
 *
 * @param {object} options parsed options
 * @returns {{ name: string, build: () => object, source: string }[]}
 */
function availableCases(options) {
  const cases = [
    {
      name: "synthetic-selection",
      source: `${options.lines} lines, ${options.notes} notes and ${options.events} events on the measured line`,
      build: () =>
        buildSyntheticChart(options.lines, options.notes, options.events, options.targetLine),
    },
  ];
  for (const path of options.chartFiles) {
    if (!existsSync(path)) {
      throw new Error(`--chart-file not found: ${path}`);
    }
    const stem = `file-${basename(path).replace(/\.[^.]+$/, "")}`;
    let name = stem;
    for (let suffix = 2; cases.some((chartCase) => chartCase.name === name); suffix += 1) {
      name = `${stem}-${suffix}`;
    }
    cases.push({
      name,
      source: path,
      build: () => parseChart(readFileSync(path, "utf8")),
    });
  }
  return cases;
}

/** Runs the requested cases and emits the report. */
function main() {
  const options = parseOptions(process.argv.slice(2));
  const report = { generatedAt: new Date().toISOString(), iters: options.iters, charts: [] };
  for (const chartCase of availableCases(options)) {
    if (!options.json) {
      console.error(`Running ${chartCase.name} (${options.iters} iters)...`);
    }
    const { size, rows } = runCase(chartCase, options);
    report.charts.push({ name: chartCase.name, source: chartCase.source, size, rows });
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  printHuman(report);
}

main();
