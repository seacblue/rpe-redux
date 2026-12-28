/**
 * Tier 1 E2E consistency suite: isolated happy-path feature coverage across all
 * 8 feature areas (A-H) and finalized requirements F1-F16.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as chartMod from "../../../core/global/chart/chart.ts";
import {
  countScoringNotes,
  createEvent,
  createLine,
  noteScoringWeight,
} from "../../../core/global/chart/chart.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { serializePecChart } from "../../../core/global/chart/formats/pec.ts";
import { LineOverviewIndex } from "../../../core/global/chart/line/lineOverview.ts";
import {
  SimultaneousNotesCache,
  simultaneousNotes,
} from "../../../core/global/chart/line/simultaneousNotes.ts";
import * as noiseLineMod from "../../../core/global/chart/noise/noiseLine.ts";
import { noteIsFake } from "../../../core/global/chart/optionalFeatures.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { LineRuntime, SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import * as shaderEventsMod from "../../../core/global/chart/shader/shaderEvents.ts";
import {
  replaceShaderEvents,
  shaderEvents,
} from "../../../core/global/chart/shader/shaderEvents.ts";
import { summarizeChartLine } from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { isTimelineNoteRenderable } from "../../../core/edit/timeline/model.ts";
import { refreshNoteIndex } from "../../../core/edit/timeline/noteIndex.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import { scanNoteDensity } from "../../../core/edit/validation/noteDensityScan.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";
import { createNotesInspectorState } from "../../../frontend/screens/editor/inspector/notes/model.ts";
import { recentHits } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import { drawHitEffects } from "../../../frontend/screens/editor/workspace/preview/drawing/previewHitEffects.ts";
import { completionTimesForEntries } from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";
import * as lineTreeModelMod from "../../../frontend/screens/global/sections/lines/lineTreeModel.ts";
import {
  appendNoteToLines,
  assertLinePassAfterNotes,
  coldCompletionTimes,
  compileScene,
  createPagedDocument,
  densityOpts,
  indexRange,
  loadContractModule,
  makeBoundedAlphaLine,
  makeLineWithNotes,
  makeMultiLineBatchChart,
  makeNoiseLineWithResidualNotes,
  makeNote,
  makeShaderEvent,
  makeSimpleChart,
  makeTempo,
  makeValidV2NoiseSettings,
  makeZeroEventLine,
  readInspectorIsFakeField,
  requireContractExport,
  requireExport,
} from "./helpers.mjs";
import {
  assertStatusBarCounts,
  countGhostDraws,
  countInvalidOverlays,
  createConfiguredPreview,
  createPausedFrameHarness,
  drawMultiLinePass,
  makeHitEffectSurfaceAndFrame,
  withFakePreviewDom,
  withMoveX,
  withStatusBarPresenter,
} from "./harnesses.mjs";

const NOISE_SPEC = "../../../core/global/chart/noise/noiseLineSettings.ts";
const COLLECTIONS_SPEC =
  "../../../frontend/screens/editor/workspace/preview/scene/sceneCollections.ts";
const META_SPEC = "../../../core/platform/browser/documentStore/chartMeta.ts";

// --- Area A: Scoring & RPE Contract (F1, F2) ---

test("T1-A1 (F1): scoreAt uses strict lowerBound (<) on multi-note timelines", () => {
  const times = [0.5, 1.0, 1.5, 2.0];
  assert.deepEqual(scoreAt(times, 0.5), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt(times, 1.0), { combo: 1, score: 250000 });
  assert.deepEqual(scoreAt(times, 2.0), { combo: 3, score: 750000 });
});

test("T1-A2 (F1): scoreAt reaches 1,000,000 past final note and scales linearly", () => {
  const times = [1.0, 2.0, 3.0, 4.0, 5.0];
  assert.deepEqual(scoreAt(times, 3.01), { combo: 3, score: 600000 });
  assert.deepEqual(scoreAt(times, 5.0001), { combo: 5, score: 1000000 });
});

test("T1-A3 (F1): scoreAt counts simultaneous notes together strictly after t", () => {
  const times = [1.0, 1.0, 2.0, 2.0];
  assert.deepEqual(scoreAt(times, 1.0), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt(times, 1.001), { combo: 2, score: 500000 });
  assert.deepEqual(scoreAt(times, 2.001), { combo: 4, score: 1000000 });
});

test("T1-A4 (F2): noteScoringWeight returns 1 for non-Holds and 0 for Hold", () => {
  assert.equal(noteScoringWeight(makeNote(1, 1)), 1);
  assert.equal(noteScoringWeight(makeNote(2, 1, 2)), 0);
  assert.equal(noteScoringWeight(makeNote(3, 1)), 1);
  assert.equal(noteScoringWeight(makeNote(4, 1)), 1);
});

test("T1-A5 (F2): countScoringNotes excludes Holds, keeps RPE numOfNotes rule", () => {
  const notes = [
    makeNote(1, 1),
    makeNote(2, 2, 4),
    makeNote(3, 3),
    makeNote(4, 4),
    makeNote(1, 5, 5, { isFake: 1 }),
  ];
  assert.equal(countScoringNotes(notes), 4);
});

// --- Area B: Noise Leaf & Note Predicates (F5, F6) ---

test("T1-B1 (F5): noiseLineSettings.ts loads cycle-free with contracted API", async () => {
  const mod = await loadContractModule(NOISE_SPEC);
  assert.equal(requireExport(mod, "NOISE_LINE_FIELD", "string"), "_reduxNoiseLine");
  for (const name of [
    "noiseLineBounds",
    "cloneNoiseInterval",
    "noiseLineSettings",
    "isNoiseLine",
    "validNoiseLineSettings",
  ]) {
    requireExport(mod, name, "function");
  }
  assert.equal(typeof SceneRuntime, "function");
});

test("T1-B2 (F5): noiseLine.ts re-exports identical symbols from leaf module", async () => {
  const leaf = await loadContractModule(NOISE_SPEC);
  assert.strictEqual(
    requireExport(noiseLineMod, "NOISE_LINE_FIELD", "string"),
    leaf.NOISE_LINE_FIELD,
  );
  for (const name of ["isNoiseLine", "noiseLineSettings", "validNoiseLineSettings"]) {
    assert.strictEqual(requireExport(noiseLineMod, name, "function"), leaf[name]);
  }
});

test("T1-B3 (F5): noiseLineBounds returns unit square and cloneNoiseInterval copies", async () => {
  const mod = await loadContractModule(NOISE_SPEC);
  assert.deepEqual(requireExport(mod, "noiseLineBounds", "function")(), {
    bottomLeft: { x: -0.5, y: -0.5 },
    topRight: { x: 0.5, y: 0.5 },
  });
  const interval = { startTime: [1, 1, 4], endTime: [3, 1, 2], readyFlash: 0.5 };
  const cloned = requireExport(mod, "cloneNoiseInterval", "function")(interval);
  assert.deepEqual(cloned, interval);
  assert.notStrictEqual(cloned, interval);
  assert.notStrictEqual(cloned.startTime, interval.startTime);
  assert.notStrictEqual(cloned.endTime, interval.endTime);
});

test("T1-B4 (F5): isNoiseLine classifies normal & inverted v2 vs plain lines", async () => {
  const mod = await loadContractModule(NOISE_SPEC);
  const isNoiseLine = requireExport(mod, "isNoiseLine", "function");
  const settings = requireExport(mod, "noiseLineSettings", "function");
  const valid = requireExport(mod, "validNoiseLineSettings", "function");
  const normal = makeLineWithNotes("N", [], { _reduxNoiseLine: makeValidV2NoiseSettings(false) });
  const inv = makeLineWithNotes("I", [], {
    _reduxNoiseLine: makeValidV2NoiseSettings(true, {
      activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: 0.25 }],
    }),
  });
  assert.equal(isNoiseLine(normal) && valid(normal), true);
  assert.equal(settings(normal)?.invert, false);
  assert.equal(isNoiseLine(inv) && settings(inv)?.invert === true, true);
  assert.equal(isNoiseLine(createLine("Plain")), false);
  assert.equal(settings(createLine("Plain")), null);
});

test("T1-B5 (F6): isPlayableNoteRange accepts non-Holds/valid Holds, rejects rev Hold", () => {
  const isPlayable = requireExport(chartMod, "isPlayableNoteRange", "function");
  assert.equal(isPlayable(makeNote(1, [4, 0, 1], [1, 0, 1])), true);
  assert.equal(isPlayable(makeNote(3, [4, 0, 1], [9, 0, 1])), true);
  assert.equal(isPlayable(makeNote(4, [4, 0, 1], [2, 0, 1])), true);
  assert.equal(isPlayable(makeNote(2, [2, 0, 1], [4, 0, 1])), true);
  assert.equal(isPlayable(makeNote(2, [4, 0, 1], [4, 0, 1])), true);
  assert.equal(isPlayable(makeNote(2, [6, 0, 1], [2, 0, 1])), false);
});

test("T1-B6 (F6): noteIsFake distinguishes numeric 1 from non-fake values", () => {
  assert.equal(noteIsFake({ isFake: 1 }), true);
  assert.equal(noteIsFake({ isFake: "1" }), true);
  assert.equal(noteIsFake({ isFake: true }), true);
  assert.equal(noteIsFake({ isFake: 0 }), false);
  assert.equal(noteIsFake({ isFake: "0" }), false);
  assert.equal(noteIsFake({ isFake: false }), false);
});

// --- Area C: Non-Hold Point-Note & Hold Range (F7, F8) ---

test("T1-C1 (F7): LineRuntime compiles inverted/stale non-Holds as point notes", () => {
  const tap = makeNote(1, [4, 0, 1], [2, 0, 1]);
  const flick = makeNote(3, [5, 0, 1], [1, 0, 1]);
  const drag = makeNote(4, [6, 0, 1], [10, 0, 1]);
  const runtime = new LineRuntime(makeLineWithNotes("Point", [tap, flick, drag]), makeTempo());
  assert.equal(runtime.notes.length, 3);
  for (const entry of runtime.notes) {
    assert.equal(entry.end, entry.start);
    assert.equal(entry.tail, entry.floor);
  }
  assert.deepEqual(
    [tap.endTime, drag.endTime],
    [
      [2, 0, 1],
      [10, 0, 1],
    ],
  );
});

test("T1-C2 (F8): LineRuntime omits reversed Hold, compiles normal & zero Holds", () => {
  const line = makeLineWithNotes("Holds", [
    makeNote(2, [2, 0, 1], [4, 0, 1]),
    makeNote(2, [6, 0, 1], [6, 0, 1]),
    makeNote(2, [8, 0, 1], [5, 0, 1]),
  ]);
  const runtime = new LineRuntime(line, makeTempo());
  assert.equal(runtime.notes.length, 2);
  assert.deepEqual(completionTimesForEntries(runtime.notes), [2, 3]);
});

test("T1-C3 (F7, F8): hitTimeline keeps inverted non-Holds & zero Hold, drops rev Hold", () => {
  const line = makeLineWithNotes("Audio", [
    makeNote(1, [2, 0, 1], [1, 0, 1]),
    makeNote(2, [4, 0, 1], [4, 0, 1]),
    makeNote(2, [6, 0, 1], [3, 0, 1]),
  ]);
  assert.deepEqual(hitTimeline(makeSimpleChart([line]), makeTempo()), [
    { time: 1, sound: "tap" },
    { time: 2, sound: "tap" },
  ]);
});

test("T1-C4 (F7, F8): simultaneousNotes includes inverted non-Holds & zero Hold", () => {
  const invTap = makeNote(1, [2, 0, 1], [1, 0, 1]);
  const pTap = makeNote(1, [2, 0, 1]);
  const zHold = makeNote(2, [4, 0, 1], [4, 0, 1]);
  const pZero = makeNote(3, [4, 0, 1]);
  const rHold = makeNote(2, [6, 0, 1], [3, 0, 1]);
  const solo = makeNote(1, [6, 0, 1]);
  const chart = makeSimpleChart([
    makeLineWithNotes("A", [invTap, zHold, rHold]),
    makeLineWithNotes("B", [pTap, pZero, solo]),
  ]);
  const direct = simultaneousNotes(chart, makeTempo());
  assert.deepEqual(new Set(new SimultaneousNotesCache().update(chart, makeTempo())), direct);
  assert.equal(
    direct.has(invTap) && direct.has(pTap) && direct.has(zHold) && direct.has(pZero),
    true,
  );
  assert.equal(direct.has(rHold) || direct.has(solo), false);
});

test("T1-C5 (F7): LineOverviewIndex anchors inverted & stale non-Holds to start", () => {
  const line = makeLineWithNotes("Ov", [
    makeNote(1, [4, 0, 1], [1, 0, 1]),
    makeNote(4, [6, 0, 1], [20, 0, 1]),
  ]);
  const ov = new LineOverviewIndex(line, makeTempo());
  assert.equal(ov.matches(1.9, 2.1, true, false), true);
  assert.equal(ov.matches(0.4, 0.6, true, false) || ov.matches(5, 6, true, false), false);
  const sampled = ov.sample(2.5, 0, 12);
  assert.deepEqual([sampled.notes[0].end, sampled.notes[1].end, sampled.notesLeft], [2, 3, 1]);
});

test("T1-C6 (F7, F8): official and PEC exports keep non-Hold holdTime at 0", () => {
  const chart = makeSimpleChart([
    makeLineWithNotes("Exp", [
      makeNote(1, [2, 0, 1], [1, 0, 1]),
      makeNote(3, [4, 0, 1], [40, 0, 1]),
      makeNote(2, [6, 0, 1], [6, 0, 1]),
    ]),
  ]);
  const exported = JSON.parse(serializeOfficialChart(chart).text).judgeLineList[0].notesAbove;
  assert.equal(exported.length, 3);
  assert.ok(exported.every((item) => item.holdTime === 0));
  const pec = serializePecChart(chart).text;
  assert.match(pec, /n1 0 2 /);
  assert.match(pec, /n3 0 4 /);
  assert.match(pec, /n2 0 6 6 /);
});

test("T1-C7 (F7, F8): scanNoteDensity & summarizeChartLine anchor point notes", () => {
  const line = makeBoundedAlphaLine(
    "DS",
    [0, 0, 1],
    [2, 0, 1],
    [
      makeNote(1, [4, 0, 1], [1, 0, 1], { visibleTime: 0 }),
      makeNote(1, [4, 0, 1], [30, 0, 1], { visibleTime: 0 }),
      makeNote(2, [4, 0, 1], [2, 0, 1], { visibleTime: 0 }),
    ],
  );
  assert.equal(
    scanNoteDensity(makeSimpleChart([line]), densityOpts({ includeFake: false })).peak,
    2,
  );
  const summary = summarizeChartLine(line, 0, makeTempo());
  assert.deepEqual([summary.endSeconds, summary.noteCount], [2, 3]);
});

test("T1-C8 (F7, F8): Timeline index, cache, drawing, and curve ghosts obey F7/F8", () => {
  const notes = [
    makeNote(1, [4, 0, 1], [1, 0, 1]),
    makeNote(1, [6, 0, 1], [20, 0, 1]),
    makeNote(2, [8, 0, 1], [8, 0, 1]),
    makeNote(2, [10, 0, 1], [7, 0, 1]),
  ];
  assert.ok(notes.every((note) => isTimelineNoteRenderable(note)));
  const indexes = new Map();
  refreshNoteIndex(indexes, 0, notes);
  assert.equal(indexes.get(0).index.query(3.5, 4.5).length, 1);
  assert.equal(indexes.get(0).index.query(15, 21).length, 0);
  const { cache, ctx, drawnHeads, drawnHolds } = drawMultiLinePass(
    makeSimpleChart([makeLineWithNotes("TL", notes)]),
    makeTempo(),
    { bottomBeat: 0, topBeat: 12 },
  );
  assert.deepEqual([drawnHeads.length, drawnHolds.length, countInvalidOverlays(ctx)], [2, 2, 2]);
  assert.deepEqual(cache.noteBeatBounds(notes.slice(0, 2)), { start: 4, end: 6 });
  assert.deepEqual(countGhostDraws(notes), { heads: 2, holds: 1, total: 3 });
});

// --- Area D: isFake Unification & v2 Noise Exclusion (F9, F10) ---

test("T1-D1 (F9): completionTimesForEntries excludes noteIsFake true values only", () => {
  const line = makeLineWithNotes("FC", [
    makeNote(1, [1, 0, 1], [1, 0, 1], { isFake: 1 }),
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "1" }),
    makeNote(1, [3, 0, 1], [3, 0, 1], { isFake: true }),
    makeNote(1, [4, 0, 1], [4, 0, 1], { isFake: "0" }),
    makeNote(1, [5, 0, 1], [5, 0, 1], { isFake: 2 }),
  ]);
  assert.deepEqual(completionTimesForEntries(new LineRuntime(line, makeTempo()).notes), [2, 2.5]);
});

test("T1-D2 (F9, F10): recentHits & drawHitEffects use noteIsFake (Tap+Hold), skip v2 noise", () => {
  const holdCases = [
    [6, "0", true],
    [10, 2, true],
    [14, 1, false],
    [18, "1", false],
    [22, true, false],
  ];
  const stdLine = makeLineWithNotes("Hits", [
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "0" }),
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: 1 }),
    ...holdCases.map(([b, isFake]) => makeNote(2, [b, 0, 1], [b + 2, 0, 1], { isFake })),
  ]);
  const noiseLine = makeNoiseLineWithResidualNotes("normal", [makeNote(1, [2, 0, 1])]);
  const scene = compileScene(makeSimpleChart([stdLine, noiseLine]));
  assert.equal(recentHits(scene.lines[0], 1.05, 0).length, 1);
  assert.equal(recentHits(scene.lines[1], 1.05, 0).length, 0);
  for (const [beat, isFake, expectPulse] of holdCases) {
    const startSec = beat * 0.5;
    const pulses = recentHits(scene.lines[0], startSec + 0.3, startSec - 0.05).length;
    assert.equal(pulses > 0, expectPulse, `hold isFake=${String(isFake)}`);
  }
  const { surface, makeFrame, pictures } = makeHitEffectSurfaceAndFrame(scene);
  assert.equal(drawHitEffects(surface, makeFrame(1.05, 10.0)), true);
  assert.equal(pictures.length, 1);
});

test("T1-D3 (F9, F10): hitTimeline uses noteIsFake and skips valid v2 noise lines", () => {
  const stdLine = makeLineWithNotes("Std", [
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "0" }),
    makeNote(1, [4, 0, 1], [4, 0, 1], { isFake: "1" }),
  ]);
  const chart = makeSimpleChart([
    stdLine,
    makeNoiseLineWithResidualNotes("normal", [makeNote(1, 6)]),
  ]);
  assert.deepEqual(hitTimeline(chart, makeTempo()), [{ time: 1, sound: "tap" }]);
  assert.deepEqual(hitTimeline(chart, makeTempo(), [0, 0], 1), []);
});

test("T1-D4 (F9, F10): scanNoteDensity skips noteIsFake (includeFake:false) & noise", () => {
  const stdLine = makeLineWithNotes("Std", [
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "0", visibleTime: 0 }),
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: 1, visibleTime: 0 }),
  ]);
  const noiseLine = makeNoiseLineWithResidualNotes("normal", [
    makeNote(1, [2, 0, 1], [2, 0, 1], { visibleTime: 0 }),
  ]);
  assert.equal(
    scanNoteDensity(makeSimpleChart([stdLine, noiseLine]), densityOpts({ includeFake: false }))
      .peak,
    1,
  );
});

test("T1-D5 (F9, F10): official & PEC exports apply noteIsFake and omit v2 noise", () => {
  const stdLine = makeLineWithNotes("Std", [
    makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "0" }),
    makeNote(1, [4, 0, 1], [4, 0, 1], { isFake: "1" }),
  ]);
  const chart = makeSimpleChart([
    stdLine,
    makeNoiseLineWithResidualNotes("normal", [makeNote(1, 6)]),
  ]);
  const officialRes = serializeOfficialChart(chart);
  const parsed = JSON.parse(officialRes.text);
  assert.deepEqual(
    [parsed.judgeLineList.length, parsed.judgeLineList[0].notesAbove.length],
    [1, 1],
  );
  assert.ok(officialRes.warnings.some((w) => /noise line/i.test(w)));
  const pecRes = serializePecChart(chart);
  assert.match(pecRes.text, /n1 0 2 0 1 0/);
  assert.match(pecRes.text, /n1 0 4 0 1 1/);
  assert.doesNotMatch(pecRes.text, /n1 1 6/);
  assert.ok(pecRes.warnings.some((w) => /noise line/i.test(w)));
});

test("T1-D6 (F9): noteInspector reports isFake value/present via noteIsFake", () => {
  const chart = makeSimpleChart([
    makeLineWithNotes("Inspect", [
      makeNote(1, [1, 0, 1], [1, 0, 1], { isFake: "0" }),
      makeNote(1, [2, 0, 1], [2, 0, 1], { isFake: "1" }),
    ]),
  ]);
  const session = new EditorSession(chart);
  const state = createNotesInspectorState();
  const realField = readInspectorIsFakeField(session, state, makeTempo(), 0);
  const fakeField = readInspectorIsFakeField(session, state, makeTempo(), 1);
  assert.deepEqual([realField.value, realField.present], ["0", false]);
  assert.deepEqual([fakeField.value, fakeField.present], ["1", true]);
});

test("T1-D7 (F9, F10): applyChartTransaction hints & LineRuntime v2 noise empty", () => {
  const session = new EditorSession(makeSimpleChart([makeLineWithNotes("Tx", [makeNote(1, 2)])]));
  const id = session.chart.judgeLineList[0].notes[0].id;
  assert.equal(
    applyChartTransaction(session, { notes: { update: [{ id, patch: { isFake: "0" } }] } }).status,
    "committed",
  );
  assert.equal(session.lastNoteChangeHints[0]?.kind, "visual");
  assert.equal(
    applyChartTransaction(session, { notes: { update: [{ id, patch: { isFake: 1 } }] } }).status,
    "committed",
  );
  assert.equal(session.lastNoteChangeHints[0]?.kind, "timing");
  const rt = new LineRuntime(
    makeNoiseLineWithResidualNotes("normal", [makeNote(1, 2)]),
    makeTempo(),
  );
  assert.deepEqual([rt.notes.length, rt.hitTimes.length], [0, 0]);
});

// --- Area E: CompletionTimesCache & notesRevision (F11) ---

test("T1-E1 (F11): LineRuntime assigns monotonically increasing notesRevision", () => {
  const first = new LineRuntime(makeLineWithNotes("L1", [makeNote(1, 1)]), makeTempo());
  const second = new LineRuntime(makeLineWithNotes("L2", [makeNote(1, 2)]), makeTempo());
  assert.equal(typeof first.notesRevision, "number");
  assert.equal(typeof second.notesRevision, "number");
  assert.ok(second.notesRevision > first.notesRevision);
});

test("T1-E2 (F11): LineRuntime.extendNotes increments notesRevision in place", () => {
  const baseLine = makeLineWithNotes("Grow", [makeNote(1, 1)]);
  const rt = new LineRuntime(baseLine, makeTempo());
  assert.equal(typeof rt.notesRevision, "number");
  const before = rt.notesRevision;
  rt.extendNotes({ ...baseLine, notes: [...baseLine.notes, makeNote(1, 2)] });
  assert.equal(rt.notes.length, 2);
  assert.ok(rt.notesRevision > before);
});

test("T1-E3 (F11): LineRuntime.withLine increments notesRevision when notes change", () => {
  const baseLine = makeLineWithNotes("Edit", [makeNote(1, 1)]);
  const rt = new LineRuntime(baseLine, makeTempo());
  assert.equal(typeof rt.notesRevision, "number");
  assert.ok(rt.withLine({ ...baseLine, notes: [makeNote(1, 3)] }).notesRevision > rt.notesRevision);
});

test("T1-E4 (F11): LineRuntime.withEventLine preserves numeric notesRevision", () => {
  const baseLine = makeLineWithNotes("EventsOnly", [makeNote(1, 2)]);
  const rt = new LineRuntime(baseLine, makeTempo());
  assert.equal(typeof rt.notesRevision, "number");
  const updated = rt.withEventLine(withMoveX(baseLine, 120));
  assert.ok(updated !== null);
  assert.equal(updated.notesRevision, rt.notesRevision);
});

test("T1-E5 (F11): CompletionTimesCache produces sorted completion times", () => {
  const chart = makeSimpleChart([
    makeLineWithNotes("L0", [makeNote(1, [4, 0, 1])]),
    makeLineWithNotes("L1", [makeNote(2, [1, 0, 1], [6, 0, 1]), makeNote(1, [2, 0, 1])]),
  ]);
  assert.deepEqual(coldCompletionTimes(chart), [1, 2, 3]);
});

// --- Area F: Budgeted Compile, Topology & Paused Frame Loop (F12, F13) ---

test("T1-F1 (F12): sceneCollections.ts exports PreviewSceneCollections", async () => {
  const cls = await requireContractExport(COLLECTIONS_SPEC, "PreviewSceneCollections", "function");
  assert.equal(typeof cls, "function");
});

test("T1-F2 (F12): SceneRuntime.compile honors maxLines budget across frames", () => {
  const { chart, tempo } = makeMultiLineBatchChart(6, 1);
  const scene = compileScene(chart, tempo);
  const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(6), 20);
  scene.compile(nextChart, tempo, undefined, changedLineIndexes, undefined, { maxLines: 2 });
  assert.equal(scene.hasDeferredCompile, true);
  let frames = 1;
  while (scene.hasDeferredCompile && frames < 10) {
    scene.compile(nextChart, tempo, undefined, changedLineIndexes, undefined, { maxLines: 2 });
    frames += 1;
  }
  assert.deepEqual([scene.hasDeferredCompile, frames], [false, 3]);
  assert.equal(
    scene.lines.reduce((sum, rt) => sum + rt.notes.length, 0),
    12,
  );
});

test("T1-F3 (F12): Preview.draw defers 15-line batch edit and converges to 30", () => {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(15, 1);
    let invalidations = 0;
    const preview = createConfiguredPreview(() => {
      invalidations += 1;
    });
    preview.draw(chart, tempo, 0, 0);
    const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(15), 20);
    preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes });
    assert.deepEqual(
      [preview.scene.hasDeferredCompile, preview.completionTimes.length],
      [true, 27],
    );
    assert.ok(invalidations >= 1);
    preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes });
    assert.deepEqual(
      [preview.scene.hasDeferredCompile, preview.completionTimes.length],
      [false, 30],
    );
    assert.deepEqual(scoreAt(preview.completionTimes, 999), { combo: 30, score: 1000000 });
  });
});

test("T1-F4 (F12): Preview.draw updates passes when zOrder moves above notes", () => {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(3, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const nextLines = chart.judgeLineList.map((l, i) => (i === 0 ? { ...l, zOrder: 2000 } : l));
    preview.draw({ ...chart, judgeLineList: nextLines }, tempo, 0, 0, new Map(), {
      changedLineIndexes: [0],
    });
    assertLinePassAfterNotes(preview.passes, 0);
  });
});

test("T1-F5 (F12): SceneRuntime rebuilds father world transforms after deferral", () => {
  const { chart, tempo } = makeMultiLineBatchChart(15, 1);
  const scene = compileScene(chart, tempo);
  const nextLines = chart.judgeLineList.map((line, idx) => {
    if (idx === 0) {
      return withMoveX(line, 240);
    }
    if (idx === 14) {
      return { ...line, father: 0 };
    }
    return { ...line, notes: [...line.notes, makeNote(1, 30 + idx)] };
  });
  const nextChart = { ...chart, judgeLineList: nextLines };
  const changed = indexRange(15);
  scene.compile(nextChart, tempo, undefined, changed, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, true);
  scene.compile(nextChart, tempo, undefined, changed, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, false);
  const sampled = scene.sample(1);
  assert.deepEqual([sampled[0].x, sampled[14].x], [240, 240]);
});

test("T1-F6 (F13): createEditorFrameRunner continues deferred compile while paused", () => {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(15, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(15), 20);
    const h = createPausedFrameHarness({
      chart: nextChart,
      tempo,
      preview,
      sessionRevision: 1,
      changedLineIndexes,
    });
    h.runFrame(16);
    assert.deepEqual([preview.scene.hasDeferredCompile, h.state.dirty], [true, true]);
    h.runFrame(32);
    assert.deepEqual(
      [preview.scene.hasDeferredCompile, preview.completionTimes.length, h.state.dirty],
      [false, 30, false],
    );
  });
});

// --- Area G: Streaming ChartDocument, shaderEvents & Statusbar (F14-F16) ---

test("T1-G1 (F14): ChartDocument.replaceLine refreshes live slot summary", async () => {
  const doc = createPagedDocument(makeSimpleChart([makeZeroEventLine("L0", [makeNote(1, 1)])]));
  await doc.ensureLine(0);
  doc.replaceLine(0, makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 4), makeNote(1, 3)]));
  assert.deepEqual([doc.summary(0).noteCount, doc.summary(0).eventCount], [3, 5]);
});

test("T1-G2 (F14): ChartDocument insertLine/removeLine sync lineCount & header", () => {
  const doc = createPagedDocument(
    makeSimpleChart([makeLineWithNotes("L0"), makeLineWithNotes("L1")]),
  );
  doc.insertLine(1, makeLineWithNotes("Inserted", [makeNote(1, 1)]));
  assert.deepEqual(
    [doc.lineCount, doc.header.lineCount, doc.chart.judgeLineList.length],
    [3, 3, 3],
  );
  doc.removeLine(0);
  assert.deepEqual(
    [doc.lineCount, doc.header.lineCount, doc.chart.judgeLineList.length],
    [2, 2, 2],
  );
});

test("T1-G3 (F14): ChartDocument.updateHeaderFromChart deletes removed keys", () => {
  const doc = createPagedDocument(
    makeSimpleChart([makeLineWithNotes("L0")], 120, { effects: [makeShaderEvent(0)] }),
  );
  const listRef = doc.chart.judgeLineList;
  const withoutEffects = { ...doc.chart };
  delete withoutEffects.effects;
  doc.updateHeaderFromChart(withoutEffects);
  assert.strictEqual(doc.chart.judgeLineList, listRef);
  assert.equal(Object.hasOwn(doc.chart, "effects"), false);
  assert.equal(doc.chart.effects, undefined);
});

test("T1-G4 (F15): shaderEvents refreshes facade & rootShaderEventCounts root-only", () => {
  const rootCounts = requireExport(shaderEventsMod, "rootShaderEventCounts", "function");
  const baseLine = makeLineWithNotes("L0", [], {
    extended: { paintEvents: [makeShaderEvent(0, "chromatic")] },
  });
  const session = EditorSession.fromDocument(createPagedDocument(makeSimpleChart([baseLine])));
  assert.equal(shaderEvents(session.chart, 0).length, 0);
  session.commitChart(
    "shader",
    replaceShaderEvents(session.chart, 0, [makeShaderEvent(0, "rain")]),
  );
  assert.equal(shaderEvents(session.chart, 0).length, 1);
  const counts = rootCounts(
    makeSimpleChart([baseLine], 120, {
      effects: [makeShaderEvent(0, "rain")],
      shaderEvents: [makeShaderEvent(0, "blur")],
    }),
  );
  assert.equal(counts.get(0), 2);
});

test("T1-G5 (F16): EditorChartInfoPresenter updates live on streamed edits", async () => {
  await withStatusBarPresenter(async (presenter) => {
    const doc = createPagedDocument(
      makeSimpleChart([
        makeZeroEventLine("L0", [makeNote(1, 1)]),
        makeZeroEventLine("L1", [makeNote(2, 2, 4)]),
      ]),
    );
    const session = EditorSession.fromDocument(doc);
    presenter.render(session, "00:01");
    assertStatusBarCounts({ notes: 1, events: 0, lines: 2, totalNotes: 2, totalEvents: 0 });
    await doc.ensureLine(0);
    session.insertNotes([makeNote(1, 3), makeNote(2, 4, 6)]);
    presenter.render(session, "00:02");
    assertStatusBarCounts({ notes: 3, events: 0, lines: 2, totalNotes: 4, totalEvents: 0 });
    session.commitChart("sh", replaceShaderEvents(session.chart, 0, [makeShaderEvent(0, "rain")]));
    presenter.render(session, "00:03");
    assertStatusBarCounts({ notes: 3, events: 1, lines: 2, totalNotes: 4, totalEvents: 1 });
  });
});

test("T1-G6 (F16): EditorChartInfoPresenter 1:1 parity for plain vs streamed chart", async () => {
  await withStatusBarPresenter(async (presenter) => {
    const line0 = makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 4)], {
      extended: {
        scaleXEvents: [createEvent(1, 1, [0, 0, 1], [1, 0, 1])],
        paintEvents: [makeShaderEvent(0, "rain")],
      },
    });
    const chart = makeSimpleChart(
      [line0, makeLineWithNotes("L1", [makeNote(3, 3, 3, { isFake: 1 })])],
      120,
      {
        effects: [makeShaderEvent(0, "chromatic")],
        META: { effects: [makeShaderEvent(1, "blur")] },
      },
    );
    const expected = { notes: 2, events: 8, lines: 2, totalNotes: 3, totalEvents: 14 };
    presenter.render(new EditorSession(chart), "00:01");
    assertStatusBarCounts(expected);
    presenter.render(EditorSession.fromDocument(createPagedDocument(chart)), "00:01");
    assertStatusBarCounts(expected);
  });
});

// --- Area H: LineCard & Library extractMeta Go Parity (F3, F4) ---

test("T1-H1 (F3): lineCardNoteCount counts all placed notes decoupled from numOfNotes", () => {
  const cardCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const line = makeLineWithNotes("CardPlain", [
    makeNote(1, 1),
    makeNote(2, 2, 4),
    makeNote(2, 5, 7),
    makeNote(1, 8, 8, { isFake: 1 }),
  ]);
  assert.equal(line.numOfNotes, 2);
  assert.equal(cardCount(makeSimpleChart([line]), line, 0), 4);
});

test("T1-H2 (F3): lineCardNoteCount reads document.summary on unloaded placeholder", () => {
  const cardCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const line = makeLineWithNotes("CardStream", [
    makeNote(1, 1),
    makeNote(2, 2, 4),
    makeNote(4, 5, 5, { isFake: 1 }),
  ]);
  const doc = createPagedDocument(makeSimpleChart([line]));
  assert.equal(cardCount(doc.chart, doc.chart.judgeLineList[0], 0), 3);
});

test("T1-H3 (F4): extractMeta sums placed notes and extracts all 5 META strings", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  const chart = makeSimpleChart(
    [
      makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 4)]),
      makeLineWithNotes("L1", [makeNote(1, 3, 3, { isFake: 1 }), makeNote(4, 4)]),
    ],
    120,
    {
      META: {
        charter: "Alice",
        composer: "Bob",
        level: "AT Lv.16",
        background: "cover.jpg",
        song: "music.mp3",
      },
    },
  );
  const meta = extractMeta(chart);
  assert.deepEqual(
    [meta.noteCount, meta.charter, meta.composer, meta.level, meta.background, meta.song],
    [4, "Alice", "Bob", "AT Lv.16", "cover.jpg", "music.mp3"],
  );
});

test("T1-H4 (F4): extractMeta falls back to META.numOfNotes on empty judgeLineList", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  const meta = extractMeta({
    META: {
      charter: "MetaOnly",
      composer: "Comp",
      level: "HD Lv.10",
      background: "bg.png",
      song: "track.ogg",
      numOfNotes: 42,
    },
    judgeLineList: [],
  });
  assert.equal(meta.noteCount, 42);
});

test("T1-H5 (F4): extractMeta prefers judgeLineList notes over META.numOfNotes", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  const chart = makeSimpleChart(
    [makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 3)])],
    120,
    {
      META: { numOfNotes: 999 },
    },
  );
  assert.equal(extractMeta(chart).noteCount, 2);
});
