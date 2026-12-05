/**
 * Shared fixture builders, contract-loading helpers, and independent specification
 * oracles for combo, note, and event count consistency E2E tests.
 */
import assert from "node:assert/strict";
import {
  countScoringNotes,
  createChart,
  createEvent,
  createLine,
  createNote,
  serializeChart,
} from "../../../core/global/chart/chart.ts";
import { setNoiseLineMode } from "../../../core/global/chart/noise/noiseLine.ts";
import { ChartDocument } from "../../../core/global/chart/streaming/chartDocument.ts";
import { scanChartJson } from "../../../core/global/chart/streaming/chartJsonScanner.ts";
import {
  buildChartIndex,
  chartHeaderFromScan,
} from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { beatValue, isBeat, toBeat } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { serializePecChart } from "../../../core/global/chart/formats/pec.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import { scanChartIssues } from "../../../core/edit/validation/chartIssueScan.ts";
import {
  DEFAULT_NOTE_DENSITY_OPTIONS,
  scanNoteDensity,
} from "../../../core/edit/validation/noteDensityScan.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";
import { createNotesInspectorState } from "../../../frontend/screens/editor/inspector/notes/model.ts";
import { renderProperties } from "../../../frontend/screens/editor/inspector/notes/noteInspector.ts";
import { recentHits } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import {
  CompletionTimesCache,
  completionTimesForEntries,
} from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";

/** Full 11-value `isFake` test matrix covering JS-truthiness traps and real fake flags. */
export const IS_FAKE_MATRIX = Object.freeze([
  { label: "number 1", value: 1, expectedFake: true },
  { label: "string '1'", value: "1", expectedFake: true },
  { label: "boolean true", value: true, expectedFake: true },
  { label: "number 0", value: 0, expectedFake: false },
  { label: "string '0'", value: "0", expectedFake: false },
  { label: "string 'false'", value: "false", expectedFake: false },
  { label: "number 2", value: 2, expectedFake: false },
  { label: "number -1", value: -1, expectedFake: false },
  { label: "NaN", value: Number.NaN, expectedFake: false },
  { label: "undefined", value: undefined, expectedFake: false },
  { label: "null", value: null, expectedFake: false },
]);

/** Valid legacy v1 `_reduxNoiseLine` payload (not v2, treated as ordinary playable line). */
export const LEGACY_V1_NOISE_SETTINGS = Object.freeze({
  version: 1,
  invert: true,
  activeEvents: [{ startTime: [1, 0, 1], endTime: [3, 0, 1], start: 1, end: 1 }],
  area: {
    bottomLeft: { x: -250, y: -150 },
    topRight: { x: 250, y: 150 },
    appearTime: [0, 0, 1],
    disappearTime: [10, 0, 1],
    activeIntervals: [],
  },
});

/**
 * Create a fresh valid v2 `_reduxNoiseLine` settings payload.
 *
 * Always allocates a new object so `noiseLineSettings` WeakMap caching is never
 * confounded by in-place mutation.
 */
export function makeValidV2NoiseSettings(invert = false, areaOverrides = {}) {
  return {
    version: 2,
    invert,
    area: {
      bottomLeft: { x: -0.5, y: -0.5 },
      topRight: { x: 0.5, y: 0.5 },
      appearTime: [0, 0, 1],
      disappearTime: [1000000, 0, 1],
      activeIntervals: [],
      ...areaOverrides,
    },
  };
}

/** Collection of malformed v2 `_reduxNoiseLine` payloads that must NOT be treated as valid v2. */
export function malformedV2NoiseVariants() {
  const validArea = makeValidV2NoiseSettings(false).area;
  return [
    { label: "missing area", settings: { version: 2, invert: false } },
    {
      label: "flat bounds without area",
      settings: {
        version: 2,
        invert: false,
        bottomLeft: [-0.5, -0.5],
        topRight: [0.5, 0.5],
        appearTime: [0, 0, 1],
        disappearTime: [1000000, 0, 1],
        activeIntervals: [],
      },
    },
    {
      label: "non-unit bottomLeft bounds",
      settings: {
        version: 2,
        invert: false,
        area: { ...validArea, bottomLeft: { x: -1, y: -0.5 } },
      },
    },
    {
      label: "non-unit topRight bounds",
      settings: {
        version: 2,
        invert: false,
        area: { ...validArea, topRight: { x: 0.5, y: 0.25 } },
      },
    },
    {
      label: "non-boolean invert",
      settings: { version: 2, invert: 1, area: { ...validArea } },
    },
    {
      label: "inverted appearTime > disappearTime",
      settings: {
        version: 2,
        invert: false,
        area: { ...validArea, appearTime: [10, 0, 1], disappearTime: [2, 0, 1] },
      },
    },
    {
      label: "reversed activeInterval",
      settings: {
        version: 2,
        invert: false,
        area: {
          ...validArea,
          activeIntervals: [{ startTime: [5, 0, 1], endTime: [2, 0, 1] }],
        },
      },
    },
    {
      label: "negative readyFlash",
      settings: {
        version: 2,
        invert: false,
        area: {
          ...validArea,
          activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: -0.25 }],
        },
      },
    },
    { label: "null payload", settings: null },
    { label: "string payload", settings: "v2" },
  ];
}

/**
 * Dynamically load a contracted module relative to `src/test/chart/consistency/`.
 *
 * Fails explicitly inside the calling `test(...)` when the module does not yet
 * exist on disk, so unrelated tests in the same file still execute cleanly.
 */
export async function loadContractModule(specifier) {
  const url = new URL(specifier, import.meta.url).href;
  try {
    return await import(url);
  } catch (error) {
    if (error && error.code === "ERR_MODULE_NOT_FOUND") {
      assert.fail(`Contracted module not yet implemented: ${specifier}`);
    }
    throw error;
  }
}

/**
 * Resolve a contracted named export synchronously from a static namespace import.
 *
 * Fails explicitly inside the calling `test(...)` when the export is absent,
 * avoiding ESM link-time `SyntaxError` aborts while preserving live bindings.
 */
export function requireExport(namespace, exportName, expectedType) {
  assert.ok(
    Object.hasOwn(namespace, exportName) && namespace[exportName] !== undefined,
    `Contracted export not yet implemented: ${exportName}`,
  );
  if (expectedType !== undefined) {
    assert.equal(
      typeof namespace[exportName],
      expectedType,
      `Contracted export ${exportName} expected typeof "${expectedType}", got "${typeof namespace[exportName]}"`,
    );
  }
  return namespace[exportName];
}

/** Dynamically load a contracted module and resolve one named export from it. */
export async function requireContractExport(specifier, exportName, expectedType) {
  const mod = await loadContractModule(specifier);
  return requireExport(mod, exportName, expectedType);
}

/**
 * Create a judge-line note with explicit start/end beats (preserving inverted or
 * stale `endTime` on non-Holds) and optional property overrides.
 */
export function makeNote(type, startBeat, endBeat, extra = {}) {
  const start = toBeat(startBeat);
  const rawEnd = arguments.length < 3 ? startBeat : endBeat;
  const end = rawEnd === undefined ? undefined : toBeat(rawEnd);
  const base = createNote(type, start, extra.positionX ?? 0, end ?? start);
  const result = {
    ...base,
    startTime: start,
    endTime: end,
    ...extra,
  };
  if (rawEnd === undefined && !Object.hasOwn(extra, "endTime")) {
    result.endTime = undefined;
  }
  return result;
}

/** Create a judge line with the supplied notes and optional property overrides. */
export function makeLineWithNotes(name, notes = [], extra = {}) {
  const line = createLine(name);
  return {
    ...line,
    notes,
    numOfNotes: countScoringNotes(notes),
    ...extra,
  };
}

/** Create a judge line with zero base/extended events for exact event-count tests. */
export function makeZeroEventLine(name, notes = [], extra = {}) {
  const line = createLine(name);
  return {
    ...line,
    eventLayers: [],
    extended: {},
    notes,
    numOfNotes: countScoringNotes(notes),
    ...extra,
  };
}

/**
 * Build a valid v2 `_reduxNoiseLine` via `setNoiseLineMode` and attach residual notes
 * on a fresh cloned line without mutating `_reduxNoiseLine` in place.
 */
export function makeNoiseLineWithResidualNotes(mode, notes = [], name = `Noise (${mode})`) {
  const base = createLine(name);
  base.eventLayers = [
    {
      moveXEvents: [createEvent(0, 0, [0, 0, 1], [1, 0, 1])],
      moveYEvents: [createEvent(0, 0, [0, 0, 1], [1, 0, 1])],
      rotateEvents: [createEvent(0, 0, [0, 0, 1], [1, 0, 1])],
      alphaEvents: [],
      speedEvents: [],
    },
  ];
  const noiseLine = setNoiseLineMode(base, mode);
  return {
    ...noiseLine,
    notes,
    numOfNotes: countScoringNotes(notes),
  };
}

/** Build a simple single-BPM chart from the supplied judge lines. */
export function makeSimpleChart(lines, bpm = 120, extra = {}) {
  const chart = createChart();
  const { META: extraMeta, ...rest } = extra;
  return {
    ...chart,
    ...rest,
    META: {
      ...chart.META,
      offset: 0,
      ...(extraMeta ?? {}),
    },
    BPMList: [{ bpm, startTime: [0, 0, 1] }],
    judgeLineList: lines,
  };
}

/** Create a root shader event object targeting `line`. */
export function makeShaderEvent(line, shader = "rain", start = [0, 0, 1], end = [2, 0, 1]) {
  return { shader, line, start, end, startTime: start, endTime: end };
}

/**
 * Create a judge line whose alpha event ends at 0 over `[alphaStartBeat, alphaEndBeat]`
 * so streaming summary activity intervals depend strictly on that span plus notes.
 */
export function makeBoundedAlphaLine(name, alphaStartBeat, alphaEndBeat, notes = []) {
  const start = toBeat(alphaStartBeat);
  const end = toBeat(alphaEndBeat);
  const line = createLine(name);
  line.eventLayers = [
    {
      moveXEvents: [],
      moveYEvents: [],
      rotateEvents: [],
      alphaEvents: [createEvent(255, 0, start, end)],
      speedEvents: [createEvent(10, 10, start, end)],
    },
  ];
  return {
    ...line,
    notes,
    numOfNotes: countScoringNotes(notes),
  };
}

/** Build a real paged `ChartDocument` over the serialized JSON of `chart`. */
export function createPagedDocument(chart, options = {}) {
  const text = serializeChart(chart);
  const scan = scanChartJson(text);
  const header = chartHeaderFromScan(scan);
  const tempo = new TempoMap(header.BPMList);
  const index = buildChartIndex(scan, tempo);
  const provider = {
    lineCount: scan.lineRanges.length,
    async readLine(lineIndex) {
      const range = scan.lineRanges[lineIndex];
      return range ? scan.text.slice(range.start, range.end) : undefined;
    },
  };
  return new ChartDocument({ header, index, provider, ...options });
}

/** Create a multi-line chart with `lineCount` lines and `notesPerLine` Tap notes each. */
export function makeMultiLineBatchChart(lineCount, notesPerLine = 1) {
  const lines = [];
  for (let lineIdx = 0; lineIdx < lineCount; lineIdx += 1) {
    const notes = [];
    for (let noteIdx = 0; noteIdx < notesPerLine; noteIdx += 1) {
      const beat = 1 + lineIdx * 0.25 + noteIdx * 4;
      notes.push(makeNote(1, beat, beat));
    }
    lines.push(makeLineWithNotes(`Line ${lineIdx}`, notes));
  }
  const chart = makeSimpleChart(lines, 120);
  return { chart, tempo: new TempoMap(chart.BPMList) };
}

/**
 * Append one Tap note to each line in `lineIndices`, keeping `eventLayers`, `extended`,
 * and control references identical so `SceneRuntime.compile` exercises `extendNotes`.
 */
export function appendNoteToLines(chart, lineIndices, baseBeat = 20) {
  const targetSet = new Set(lineIndices);
  const nextLines = (chart.judgeLineList ?? []).map((line, index) => {
    if (!targetSet.has(index)) {
      return line;
    }
    const added = makeNote(1, baseBeat + index * 0.25, baseBeat + index * 0.25);
    const notes = [...(line.notes ?? []), added];
    return {
      ...line,
      notes,
      numOfNotes: countScoringNotes(notes),
    };
  });
  return {
    nextChart: { ...chart, judgeLineList: nextLines },
    changedLineIndexes: [...lineIndices],
  };
}

/** Pure specification check for a valid v2 `_reduxNoiseLine` (independent of production code). */
function specIsValidV2NoiseLine(line) {
  const raw = line?._reduxNoiseLine;
  if (!raw || typeof raw !== "object" || raw.version !== 2 || typeof raw.invert !== "boolean") {
    return false;
  }
  const area = raw.area;
  if (!area || typeof area !== "object") {
    return false;
  }
  if (
    area.bottomLeft?.x !== -0.5 ||
    area.bottomLeft?.y !== -0.5 ||
    area.topRight?.x !== 0.5 ||
    area.topRight?.y !== 0.5
  ) {
    return false;
  }
  if (!isBeat(area.appearTime) || !isBeat(area.disappearTime)) {
    return false;
  }
  if (beatValue(area.disappearTime) < beatValue(area.appearTime)) {
    return false;
  }
  if (!Array.isArray(area.activeIntervals)) {
    return false;
  }
  for (const interval of area.activeIntervals) {
    if (!interval || typeof interval !== "object") {
      return false;
    }
    if (!isBeat(interval.startTime) || !isBeat(interval.endTime)) {
      return false;
    }
    if (beatValue(interval.endTime) < beatValue(interval.startTime)) {
      return false;
    }
    if (
      interval.readyFlash !== undefined &&
      typeof interval.readyFlash !== "boolean" &&
      (typeof interval.readyFlash !== "number" ||
        !Number.isFinite(interval.readyFlash) ||
        interval.readyFlash < 0)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Independent ground-truth oracle computed directly from the finalized user specification
 * (without calling production predicate helpers).
 */
export function expectedPlayableOracle(chart, tempo) {
  const playableNotes = [];
  const compiledNotes = [];
  const completionTimes = [];
  const hitTimes = [];
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    if (!line || specIsValidV2NoiseLine(line)) {
      continue;
    }
    for (const note of line.notes ?? []) {
      if (!note || !isBeat(note.startTime)) {
        continue;
      }
      const isHold = Number(note.type) === 2;
      if (isHold) {
        if (!isBeat(note.endTime) || beatValue(note.endTime) < beatValue(note.startTime)) {
          continue;
        }
      }
      compiledNotes.push({ lineIndex, note });
      if (Number(note.isFake) === 1) {
        continue;
      }
      const startSeconds = tempo.seconds(note.startTime);
      const endSeconds = isHold ? tempo.seconds(note.endTime) : startSeconds;
      playableNotes.push({ lineIndex, note, startSeconds, endSeconds });
      completionTimes.push(endSeconds);
      hitTimes.push(startSeconds);
    }
  }
  completionTimes.sort((a, b) => a - b);
  hitTimes.sort((a, b) => a - b);
  return { playableNotes, compiledNotes, completionTimes, hitTimes };
}

/** Return `[0, 1, ..., count - 1]` for deterministic line-index arrays. */
export function indexRange(count) {
  return Array.from({ length: count }, (_unused, index) => index);
}

/** Create a single-BPM `TempoMap` anchored at beat 0. */
export function makeTempo(bpm = 120) {
  return new TempoMap([{ bpm, startTime: [0, 0, 1] }]);
}

/** Count notes expected in official export (all non-fake notes on non-v2-noise lines). */
export function expectedOfficialNoteCount(chart) {
  let count = 0;
  for (const line of chart.judgeLineList ?? []) {
    if (!line || specIsValidV2NoiseLine(line)) {
      continue;
    }
    for (const note of line.notes ?? []) {
      if (note && Number(note.isFake) !== 1) {
        count += 1;
      }
    }
  }
  return count;
}

/** Sum `notesAbove` + `notesBelow` across all lines of a parsed official chart JSON object. */
export function countOfficialNotes(officialJson) {
  return officialJson.judgeLineList.reduce(
    (sum, line) => sum + line.notesAbove.length + line.notesBelow.length,
    0,
  );
}

/** Run `scanChartIssues` for structural `invalid-range` (and optional `density`) checks. */
export function scanInvalidAndDensity(chart, includeDensity = false, densityOptions) {
  return scanChartIssues({
    chart,
    options: {
      checks: {
        "invalid-range": true,
        overlap: false,
        "negative-beat": false,
        density: includeDensity,
      },
      densityOptions: densityOptions ?? DEFAULT_NOTE_DENSITY_OPTIONS,
    },
  });
}

/** Select `noteIndex` on `session`, run `renderProperties`, and return the `"isFake"` field. */
export function readInspectorIsFakeField(session, state, tempo, noteIndex) {
  session.selection = new Set([noteIndex]);
  renderProperties(
    session,
    state,
    tempo,
    (error) => {
      throw error;
    },
    undefined,
    true,
  );
  return state.properties.get().fields.find((field) => field.key === "isFake");
}

/** Assert that `lineIndex`'s render pass appears after the `{ kind: "note" }` pass. */
export function assertLinePassAfterNotes(passes, lineIndex, message) {
  const notePassIdx = passes.findIndex((pass) => pass.kind === "note");
  const linePassIdx = passes.findIndex((pass) => pass.kind === "line" && pass.index === lineIndex);
  assert.ok(notePassIdx >= 0, message ?? "Expected note render pass");
  assert.ok(
    linePassIdx > notePassIdx,
    message ?? `Expected line ${lineIndex} pass after note pass`,
  );
}

/** Build `NoteDensityOptions` with `caution: 1` and optional overrides. */
export function densityOpts(overrides = {}) {
  return { ...DEFAULT_NOTE_DENSITY_OPTIONS, caution: 1, ...overrides };
}

/** Compile `chart` into a fresh `SceneRuntime` and return it. */
export function compileScene(chart, tempo = makeTempo()) {
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  return scene;
}

/** Run `CompletionTimesCache.update` over `scene.lines` and `chart.judgeLineList` note arrays. */
export function updateCompletion(cache, scene, chart, tempo = makeTempo()) {
  return cache.update(
    scene.lines,
    (chart.judgeLineList ?? []).map((line) => line?.notes),
    tempo,
  );
}

/** Create a `Proxy` over `notes` that throws if `Symbol.iterator` is accessed. */
export function makePoisonedNotesProxy(notes) {
  return new Proxy(notes, {
    get(target, prop, receiver) {
      if (prop === Symbol.iterator) {
        throw new Error("Should not iterate unchanged slot");
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** Construct a `ChartDocument` with `initialLines` and no precomputed `index`. */
export function makeNoIndexDocument(initialLines) {
  return new ChartDocument({
    header: {
      META: { name: "NoIdx", offset: 0 },
      BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
      lineCount: initialLines.length,
    },
    provider: {
      lineCount: initialLines.length,
      async readLine() {
        return undefined;
      },
    },
    initialLines,
  });
}

/** Full 18-step `isFake` transition matrix verifying `applyChartTransaction` hints and F2 `numOfNotes`. */
export const IS_FAKE_TRANSACTION_TRANSITIONS = Object.freeze([
  [0, "0", "visual"],
  [0, "false", "visual"],
  [0, 2, "visual"],
  [0, -1, "visual"],
  [0, null, "visual"],
  [0, 1, "timing"],
  [0, "1", "timing"],
  [0, true, "timing"],
  [2, 1, "timing"],
  ["0", 1, "timing"],
  ["false", 1, "timing"],
  [1, 0, "timing"],
  [1, 2, "timing"],
  [1, "0", "timing"],
  [1, "false", "timing"],
  [1, null, "timing"],
  [1, "1", "visual"],
  [1, true, "visual"],
]);

/** Assert every `[from, to, expectedKind]` `isFake` patch commits with expected hint and F2 `numOfNotes`. */
export function assertFakeTransactionMatrix(transitions = IS_FAKE_TRANSACTION_TRANSITIONS) {
  for (const [from, to, expectedKind] of transitions) {
    const line = makeLineWithNotes("Tx", [makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: from })]);
    const session = new EditorSession(makeSimpleChart([line]));
    const id = session.chart.judgeLineList[0].notes[0].id;
    const res = applyChartTransaction(session, {
      notes: { update: [{ id, patch: { isFake: to } }] },
    });
    assert.equal(res.status, "committed", `${String(from)} -> ${String(to)}`);
    assert.equal(
      session.lastNoteChangeHints[0]?.kind,
      expectedKind,
      `hint ${String(from)} -> ${String(to)}`,
    );
    assert.equal(session.chart.judgeLineList[0].numOfNotes, 1);
  }
}

/** Compile `chart` and return cold `CompletionTimesCache` output. */
export function coldCompletionTimes(chart, tempo = makeTempo()) {
  const scene = compileScene(chart, tempo);
  return updateCompletion(new CompletionTimesCache(), scene, chart, tempo);
}

/** Build 4 bounded-alpha lines testing inverted, stale-future, missing-endTime, and Hold intervals. */
export function makeSummaryIntervalLines() {
  return [
    makeBoundedAlphaLine("Inv", [18, 0, 1], [22, 0, 1], [makeNote(1, 20, 2, { visibleTime: 1 })]),
    makeBoundedAlphaLine("Stale", [0, 0, 1], [2, 0, 1], [makeNote(3, 20, 40, { visibleTime: 1 })]),
    makeBoundedAlphaLine(
      "NoEnd",
      [0, 0, 1],
      [2, 0, 1],
      [makeNote(4, 20, undefined, { visibleTime: 1 })],
    ),
    makeBoundedAlphaLine("Hold", [0, 0, 1], [2, 0, 1], [makeNote(2, 20, 28, { visibleTime: 1 })]),
  ];
}

/** Build a paged `ChartDocument` heavy enough to trigger the 6,000-object patch budget. */
export async function makeHeavyObjectChart(lineCount = 4, notesPerLine = 2000) {
  const changedLineIndexes = indexRange(lineCount);
  const lines = changedLineIndexes.map((li) =>
    makeLineWithNotes(
      `H${li}`,
      indexRange(notesPerLine).map((ni) => makeNote(1, 1 + ni * 0.1)),
    ),
  );
  const doc = createPagedDocument(makeSimpleChart(lines));
  await doc.ensureLines(changedLineIndexes);
  const applyEdits = () => {
    for (const li of changedLineIndexes) {
      const current = doc.chart.judgeLineList[li];
      doc.replaceLine(li, { ...current, notes: [makeNote(1, 0.5), ...current.notes.slice(1)] });
    }
  };
  return { doc, tempo: makeTempo(), changedLineIndexes, applyEdits };
}

/** Build the 11-note `isFake` matrix chart and its expected real completion/hit seconds. */
export function makeIsFakeMatrixChart() {
  const notes = IS_FAKE_MATRIX.map((entry, idx) =>
    makeNote(1, 2 + idx, 2 + idx, { isFake: entry.value, visibleTime: 0 }),
  );
  const chart = makeSimpleChart([makeLineWithNotes("FM", notes)]);
  const expectedTimes = IS_FAKE_MATRIX.flatMap((entry, idx) =>
    entry.expectedFake ? [] : [(2 + idx) * 0.5],
  );
  return { chart, tempo: makeTempo(), expectedTimes };
}

/** Assert full 11-value `isFake` matrix agreement across completion, audio, hits, density, exports, and inspector. */
export function assertFullIsFakeMatrix() {
  const { chart, tempo, expectedTimes } = makeIsFakeMatrixChart();
  const scene = compileScene(chart, tempo);
  assert.deepEqual(completionTimesForEntries(scene.lines[0].notes), expectedTimes);
  assert.deepEqual(
    hitTimeline(chart, tempo).map((e) => e.time),
    expectedTimes,
  );
  assert.equal(
    JSON.parse(serializeOfficialChart(chart).text).judgeLineList[0].notesAbove.length,
    expectedTimes.length,
  );
  const pecLines = serializePecChart(chart)
    .text.split("\n")
    .filter((l) => l.startsWith("n1 "));
  const session = new EditorSession(chart);
  const inspector = createNotesInspectorState();
  IS_FAKE_MATRIX.forEach((entry, idx) => {
    const t = (2 + idx) * 0.5;
    assert.equal(
      pecLines[idx].trim().split(/\s+/).at(-1),
      entry.expectedFake ? "1" : "0",
      entry.label,
    );
    assert.equal(
      recentHits(scene.lines[0], t + 0.01, t - 0.01).length,
      entry.expectedFake ? 0 : 1,
      entry.label,
    );
    const field = readInspectorIsFakeField(session, inspector, tempo, idx);
    assert.equal(field.value, entry.expectedFake ? "1" : "0", entry.label);
    assert.equal(field.present, entry.expectedFake, entry.label);
  });
  const stacked = IS_FAKE_MATRIX.map((e) => makeNote(1, 2, 2, { isFake: e.value, visibleTime: 0 }));
  assert.equal(
    scanNoteDensity(
      makeSimpleChart([makeLineWithNotes("St", stacked)]),
      densityOpts({ includeFake: false }),
    ).peak,
    8,
  );
  const holdNotes = IS_FAKE_MATRIX.map((e, i) =>
    makeNote(2, 4 + i * 4, 6 + i * 4, { isFake: e.value }),
  );
  const holdScene = compileScene(makeSimpleChart([makeLineWithNotes("FH", holdNotes)]), tempo);
  IS_FAKE_MATRIX.forEach((entry, idx) => {
    const startSec = (4 + idx * 4) * 0.5;
    const pulses = recentHits(holdScene.lines[0], startSec + 0.3, startSec - 0.05).length;
    assert.equal(pulses > 0, !entry.expectedFake, `hold pulse ${entry.label}`);
  });
}

/** Assert legacy v1 and malformed v2 noise lines stay playable everywhere while valid v2 is excluded. */
export function assertNoiseVariantPlayability() {
  const v2 = makeNoiseLineWithResidualNotes("inverted", [makeNote(1, 4, 4, { visibleTime: 0 })]);
  const v1 = makeLineWithNotes("V1", [makeNote(1, 4, 4, { visibleTime: 0 })], {
    _reduxNoiseLine: structuredClone(LEGACY_V1_NOISE_SETTINGS),
  });
  const bad = makeLineWithNotes("Bad", [makeNote(1, 6, 6, { visibleTime: 0 })], {
    _reduxNoiseLine: { version: 2, invert: false, bottomLeft: [-0.5, -0.5] },
  });
  const chart = makeSimpleChart([v2, v1, bad]);
  const tempo = makeTempo();
  const scene = compileScene(chart, tempo);
  assert.deepEqual(
    scene.lines.map((rt) => rt.notes.length),
    [0, 1, 1],
  );
  assert.deepEqual(coldCompletionTimes(chart, tempo), [2, 3]);
  assert.deepEqual(
    hitTimeline(chart, tempo).map((e) => e.time),
    [2, 3],
  );
  assert.equal(recentHits(scene.lines[0], 2.05, 0).length, 0);
  assert.equal(recentHits(scene.lines[1], 2.05, 0).length, 1);
  assert.equal(recentHits(scene.lines[2], 3.05, 0).length, 1);
  assert.equal(scanNoteDensity(chart, densityOpts()).peak, 1);
  assert.equal(JSON.parse(serializeOfficialChart(chart).text).judgeLineList.length, 2);
  assert.equal(
    serializePecChart(chart)
      .text.split("\n")
      .filter((l) => l.startsWith("n1 ")).length,
    2,
  );
}
