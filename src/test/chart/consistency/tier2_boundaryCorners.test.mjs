/**
 * Tier 2 E2E consistency suite: boundary, corner, and negative test cases across
 * all 8 feature areas (A-H) and finalized requirements F1-F16.
 */
/* eslint-disable max-lines -- the suite keeps the cross-area consistency cases together. */
import assert from "node:assert/strict";
import test from "node:test";
import * as chartMod from "../../../core/global/chart/chart.ts";
import {
  countScoringNotes,
  createLine,
  noteScoringWeight,
} from "../../../core/global/chart/chart.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { LineOverviewIndex } from "../../../core/global/chart/line/lineOverview.ts";
import {
  SimultaneousNotesCache,
  simultaneousNotes,
} from "../../../core/global/chart/line/simultaneousNotes.ts";
import { noteIsFake } from "../../../core/global/chart/optionalFeatures.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { LineRuntime } from "../../../core/global/chart/runtime/scene.ts";
import * as shaderEventsMod from "../../../core/global/chart/shader/shaderEvents.ts";
import {
  replaceShaderEvents,
  shaderEvents,
} from "../../../core/global/chart/shader/shaderEvents.ts";
import { isPlaceholderLine } from "../../../core/global/chart/streaming/chartDocument.ts";
import { summarizeChartLine } from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { scanNoteDensity } from "../../../core/edit/validation/noteDensityScan.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";
import { recentHits } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import { drawHitEffects } from "../../../frontend/screens/editor/workspace/preview/drawing/previewHitEffects.ts";
import {
  CompletionTimesCache,
  completionTimesForEntries,
} from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import * as lineTreeModelMod from "../../../frontend/screens/global/sections/lines/lineTreeModel.ts";
import {
  IS_FAKE_MATRIX,
  LEGACY_V1_NOISE_SETTINGS,
  appendNoteToLines,
  assertFakeTransactionMatrix,
  assertFullIsFakeMatrix,
  assertNoiseVariantPlayability,
  compileScene,
  createPagedDocument,
  densityOpts,
  indexRange,
  loadContractModule,
  makeBoundedAlphaLine,
  makeHeavyObjectChart,
  makeLineWithNotes,
  makeMultiLineBatchChart,
  makeNoIndexDocument,
  makeNoiseLineWithResidualNotes,
  makeNote,
  makePoisonedNotesProxy,
  makeShaderEvent,
  makeSimpleChart,
  makeSummaryIntervalLines,
  makeTempo,
  makeValidV2NoiseSettings,
  makeZeroEventLine,
  malformedV2NoiseVariants,
  requireContractExport,
  requireExport,
  scanInvalidAndDensity,
} from "./helpers.mjs";
import {
  assertDeferredZOrderPasses,
  assertStatusBarCounts,
  countGhostDraws,
  countInvalidOverlays,
  createConfiguredPreview,
  createPausedFrameHarness,
  drawMultiLinePass,
  makeHitEffectSurfaceAndFrame,
  runPreviewBatchConvergence,
  withDeferred15LinePreview,
  withFakePreviewDom,
  withMoveX,
  withStatusBarPresenter,
} from "./harnesses.mjs";

const NOISE_SPEC = "../../../core/global/chart/noise/noiseLineSettings.ts";
const META_SPEC = "../../../core/platform/browser/documentStore/chartMeta.ts";

// --- Area A: Scoring & RPE Contract Boundaries (F1, F2) ---

test("T2-A1 (F1): scoreAt returns {0,0} on empty chart for neg/zero/pos t", () => {
  for (const t of [-5, 0, 120]) {
    assert.deepEqual(scoreAt([], t), { combo: 0, score: 0 });
  }
});

test("T2-A2 (F1): scoreAt keeps t = 0 strictly at 0 score with beat-0 notes", () => {
  assert.deepEqual(scoreAt([0, 0, 0.5, 1.0], 0), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt([0, 0, 0.5, 1.0], 1e-9), { combo: 2, score: 500000 });
});

test("T2-A3 (F1): scoreAt exact boundary ts-eps, ts, ts+eps", () => {
  const times = [0.5, 1.0, 1.5, 2.0];
  assert.deepEqual(scoreAt(times, 2.0 - 1e-9), { combo: 3, score: 750000 });
  assert.deepEqual(scoreAt(times, 2.0), { combo: 3, score: 750000 });
  assert.deepEqual(scoreAt(times, 2.0 + 1e-9), { combo: 4, score: 1000000 });
});

test("T2-A4 (F1): scoreAt handles negative time and simultaneous cluster", () => {
  assert.deepEqual(scoreAt([1, 1, 1], -1), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt([1, 1, 1], 1), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt([1, 1, 1], 1.0001), { combo: 3, score: 1000000 });
});

test("T2-A5 (F2): countScoringNotes & noteScoringWeight edge inputs", () => {
  assert.deepEqual(
    [countScoringNotes(undefined), countScoringNotes([]), noteScoringWeight(undefined)],
    [0, 0, 1],
  );
  const notes = [
    makeNote(1, 4, 1, { isFake: 1 }),
    makeNote(2, 6, 2),
    makeNote(2, 4, 4),
    makeNote(3, 5, 9),
  ];
  assert.equal(countScoringNotes(notes), 2);
});

// --- Area B: Noise Leaf & Note Predicate Boundaries (F5, F6) ---

test("T2-B1 (F6): noteIsFake exact Number(isFake) === 1 matrix", () => {
  for (const e of IS_FAKE_MATRIX) {
    assert.equal(noteIsFake({ isFake: e.value }), e.expectedFake, e.label);
  }
  assert.deepEqual(
    [
      noteIsFake(undefined),
      noteIsFake({ isFake: "" }),
      noteIsFake({ isFake: " 1 " }),
      noteIsFake({ isFake: {} }),
    ],
    [false, false, true, false],
  );
});

async function loadNoiseApi() {
  const mod = await loadContractModule(NOISE_SPEC);
  return {
    isNoise: requireExport(mod, "isNoiseLine", "function"),
    settings: requireExport(mod, "noiseLineSettings", "function"),
    valid: requireExport(mod, "validNoiseLineSettings", "function"),
  };
}

test("T2-B2 (F5): malformed v2 _reduxNoiseLine negative matrix", async () => {
  const { isNoise, settings, valid } = await loadNoiseApi();
  for (const v of malformedV2NoiseVariants()) {
    const line = makeLineWithNotes(v.label, [], { _reduxNoiseLine: v.settings });
    assert.deepEqual([isNoise(line), settings(line), valid(line)], [false, null, false], v.label);
  }
});

test("T2-B3 (F5): legacy v1 noise vs undefined line boundary", async () => {
  const { isNoise, settings, valid } = await loadNoiseApi();
  const v1 = makeLineWithNotes("V1", [], {
    _reduxNoiseLine: structuredClone(LEGACY_V1_NOISE_SETTINGS),
  });
  assert.deepEqual([isNoise(v1), settings(v1), valid(v1)], [false, null, true]);
  assert.deepEqual([isNoise(undefined), valid(undefined)], [false, false]);
});

test("T2-B4 (F6): isPlayableNoteRange malformed beats & string Hold boundary", () => {
  const ok = requireExport(chartMod, "isPlayableNoteRange", "function");
  assert.equal(ok(undefined), false);
  assert.equal(ok({}), false);
  assert.equal(ok({ type: 1, startTime: "bad", endTime: [1, 0, 1] }), false);
  assert.equal(ok({ type: 1, startTime: [1, 0, 1], endTime: undefined }), true);
  assert.equal(ok({ type: "1", startTime: [2, 0, 1], endTime: "bad" }), true);
  assert.equal(ok({ type: "2", startTime: [2, 0, 1], endTime: [2, 0, 1] }), true);
  assert.equal(ok({ type: "2", startTime: [4, 0, 1], endTime: [2, 0, 1] }), false);
  assert.equal(ok({ type: 2, startTime: [2, 0, 1], endTime: undefined }), false);
});

test("T2-B5 (F5): cloneNoiseInterval isolation & fresh v2 invert invariance", async () => {
  const mod = await loadContractModule(NOISE_SPEC);
  const clone = requireExport(mod, "cloneNoiseInterval", "function");
  const settings = requireExport(mod, "noiseLineSettings", "function");
  const orig = { startTime: [1, 0, 1], endTime: [4, 0, 1], readyFlash: true };
  const copy = clone(orig);
  copy.startTime[0] = 99;
  copy.readyFlash = false;
  assert.deepEqual([orig.startTime, orig.readyFlash], [[1, 0, 1], true]);
  const a = makeLineWithNotes("A", [], { _reduxNoiseLine: makeValidV2NoiseSettings(false) });
  const b = { ...a, _reduxNoiseLine: makeValidV2NoiseSettings(true) };
  assert.deepEqual([settings(a)?.invert, settings(b)?.invert], [false, true]);
});

test("T2-B6 (F5): noiseLineSettings readyFlash numeric/boolean edge values", async () => {
  const isNoise = await requireContractExport(NOISE_SPEC, "isNoiseLine", "function");
  const ok = makeValidV2NoiseSettings(false, {
    activeIntervals: [
      { startTime: [2, 0, 1], endTime: [2, 0, 1], readyFlash: 0 },
      { startTime: [3, 0, 1], endTime: [4, 0, 1], readyFlash: true },
      { startTime: [5, 0, 1], endTime: [6, 0, 1], readyFlash: false },
    ],
  });
  assert.equal(isNoise({ _reduxNoiseLine: ok }), true);
  for (const badFlash of [-0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    const bad = makeValidV2NoiseSettings(false, {
      activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: badFlash }],
    });
    assert.equal(isNoise({ _reduxNoiseLine: bad }), false, `readyFlash=${badFlash}`);
  }
});

// --- Area C: Non-Hold Point-Note & Hold Range Boundaries (F7, F8) ---

test("T2-C1 (F7): inverted/stale non-Hold in constructor, extendNotes, withLine", () => {
  const tempo = makeTempo();
  const [n0, n1, n2] = [makeNote(1, 4, 1), makeNote(3, 6, 20), makeNote(4, 8, 2)];
  const baseLine = makeLineWithNotes("L0", [n0]);
  const scene = compileScene(makeSimpleChart([baseLine]), tempo);
  assert.deepEqual([scene.lines[0].notes.length, scene.lines[0].notes[0]?.end], [1, 2]);
  scene.compile(makeSimpleChart([{ ...baseLine, notes: [n0, n1] }]), tempo);
  const e1 = scene.lines[0].notes[1];
  assert.deepEqual([scene.lines[0].notes.length, e1?.end, e1?.tail === e1?.floor], [2, 3, true]);
  scene.compile(makeSimpleChart([{ ...baseLine, notes: [n2] }]), tempo);
  assert.deepEqual([scene.lines[0].notes.length, scene.lines[0].notes[0]?.end], [1, 4]);
  assert.deepEqual(n0.endTime, [1, 0, 1]);
  assert.deepEqual(n1.endTime, [20, 0, 1]);
  assert.deepEqual(n2.endTime, [2, 0, 1]);
});

test("T2-C2 (F7): pathological stale endTime [1_000_000,0,1] across consumers", () => {
  const tempo = makeTempo();
  const staleTap = makeNote(1, 2, 1000000, { visibleTime: 0 });
  const line = makeBoundedAlphaLine("Path", 0, 2, [staleTap]);
  const chart = makeSimpleChart([line]);
  const beforeJson = JSON.stringify(chart);
  const officialJson = JSON.parse(serializeOfficialChart(chart).text);
  const above = officialJson.judgeLineList[0].notesAbove;
  assert.deepEqual([above.length, above[0]?.holdTime], [1, 0]);
  assert.ok(officialJson.judgeLineList[0].judgeLineMoveEvents.at(-1).endTime < 1000);
  assert.equal(scanNoteDensity(chart, densityOpts()).peak, 1);
  const ov = new LineOverviewIndex(line, tempo);
  assert.equal(ov.matches(500, 600, true, false), false);
  assert.equal(ov.sample(2, 0, 1000).notesLeft, 0);
  assert.deepEqual(new TimelineCache().noteBeatBounds([staleTap]), { start: 2, end: 2 });
  assert.equal(summarizeChartLine(line, 0, tempo).endSeconds, 1);
  assert.equal(JSON.stringify(chart), beforeJson);
});

test("T2-C3 (F8): reversed vs zero-length Hold across runtime & analysis", () => {
  const zeroHold = makeNote(2, 4, 4, { visibleTime: 0 });
  const zPartner = makeNote(1, 4, 4, { visibleTime: 0 });
  const revHold = makeNote(2, 8, 5, { visibleTime: 0 });
  const rPartner = makeNote(1, 8, 8, { visibleTime: 0 });
  const chart = makeSimpleChart([
    makeLineWithNotes("A", [zeroHold, revHold]),
    makeLineWithNotes("B", [zPartner, rPartner]),
  ]);
  const scene = compileScene(chart);
  assert.equal(scene.lines[0].notes.length, 1);
  assert.deepEqual(completionTimesForEntries(scene.lines[0].notes), [2]);
  assert.equal(hitTimeline(chart, makeTempo()).length, 3);
  const sim = simultaneousNotes(chart, makeTempo());
  assert.equal(sim.has(zeroHold) && sim.has(zPartner), true);
  assert.equal(sim.has(revHold) || sim.has(rPartner), false);
  assert.equal(scanNoteDensity(chart, densityOpts()).peak, 2);
  assert.equal(countGhostDraws([zeroHold, revHold]).holds, 1);
});

test("T2-C4 (F8): zero-length Hold emits 0 Hold pulses while scoring & sounding", () => {
  const chart = makeSimpleChart([
    makeLineWithNotes("ZP", [makeNote(2, 4, 4), makeNote(2, 10, 12)]),
  ]);
  const scene = compileScene(chart);
  assert.equal(recentHits(scene.lines[0], 2.05, 0).length, 0);
  assert.ok(recentHits(scene.lines[0], 5.2, 4.9).length >= 1);
  assert.deepEqual(completionTimesForEntries(scene.lines[0].notes), [2, 6]);
  assert.deepEqual(
    hitTimeline(chart, makeTempo()).map((e) => e.time),
    [2, 5],
  );
});

test("T2-C5 (F8, F10): frozen chartIssueScan flags rev & zero Holds even on noise", () => {
  const stdNotes = [makeNote(1, 4, 1), makeNote(4, 5, 20), makeNote(2, 6, 6), makeNote(2, 8, 5)];
  const noiseLine = makeNoiseLineWithResidualNotes("normal", [
    makeNote(2, 10, 7),
    makeNote(2, 12, 12),
  ]);
  const chart = makeSimpleChart([makeLineWithNotes("Std", stdNotes), noiseLine]);
  const invalid = scanInvalidAndDensity(chart).issues.filter((i) => i.kind === "invalid-range");
  assert.deepEqual(
    [
      invalid.length,
      invalid.every((i) => i.target === "hold"),
      invalid.filter((i) => i.lineIndex === 1).length,
    ],
    [4, true, 2],
  );
});

test("T2-C6 (F7, F8): Timeline never hatches or stretches dragged inverted/stale non-Hold", () => {
  const tempo = makeTempo();
  const drag = { lineIndex: 0 };
  const notes = [makeNote(1, 4, 1), makeNote(4, 5, 15), makeNote(2, 6, 6), makeNote(2, 8, 5)];
  const chart = makeSimpleChart([makeLineWithNotes("Drag", notes)]);
  const p1 = drawMultiLinePass(chart, tempo, {
    bottomBeat: 0,
    topBeat: 10,
    selection: new Set([0, 1]),
    drag,
  });
  assert.deepEqual(p1.cache.noteBeatBounds(notes.slice(0, 2)), { start: 4, end: 5 });
  assert.deepEqual(
    [p1.drawnHeads.length, p1.drawnHolds.length, countInvalidOverlays(p1.ctx)],
    [2, 2, 2],
  );
  const p2 = drawMultiLinePass(chart, tempo, {
    bottomBeat: 12,
    topBeat: 16,
    selection: new Set([1]),
    drag,
  });
  assert.equal(p2.drawnHeads.length, 0);
  const moved = makeSimpleChart([makeLineWithNotes("Moved", [makeNote(4, 13, 15)])]);
  const p3 = drawMultiLinePass(moved, tempo, {
    bottomBeat: 12,
    topBeat: 16,
    selection: new Set([0]),
    drag,
    movedNote: (n) => ({ ...n, startTime: [5, 0, 1], endTime: [15, 0, 1] }),
  });
  assert.equal(p3.drawnHeads.length, 0);
});

test("T2-C7 (F7): summarizeChartLine & ensureTime with inv, stale, missing endTime", async () => {
  const tempo = makeTempo();
  const [invLine, staleLine, noEnd, holdLine] = makeSummaryIntervalLines();
  assert.equal(noEnd.notes[0].endTime, undefined);
  assert.equal(summarizeChartLine(invLine, 0, tempo).startSeconds, 9);
  assert.deepEqual(invLine.notes[0].endTime, [2, 0, 1]);
  assert.equal(summarizeChartLine(staleLine, 1, tempo).endSeconds, 10);
  const noEndSum = summarizeChartLine(noEnd, 2, tempo);
  assert.equal(noEndSum.endSeconds, 10);
  assert.ok(noEndSum.intervals.some(([a, b]) => a <= 9 && b >= 10));
  assert.equal(summarizeChartLine(holdLine, 3, tempo).endSeconds, 14);
  const doc = createPagedDocument(makeSimpleChart([invLine, staleLine, holdLine]));
  await doc.ensureTime(18, 1);
  await doc.ensureTime(2, 0.2);
  assert.equal(doc.isLoaded(0) || doc.isLoaded(1) || doc.isLoaded(2), false);
  await doc.ensureTime(10, 0.5);
  assert.equal(doc.isLoaded(0) && doc.isLoaded(1) && doc.isLoaded(2), true);
});

// --- Area D: isFake Unification & v2 Noise Boundaries (F9, F10) ---

test("T2-D1 (F9): full 11-value isFake matrix agrees across all consumers", () => {
  assertFullIsFakeMatrix();
});

test("T2-D2 (F9, F2): applyChartTransaction 18-step isFake hint transition matrix", () => {
  assertFakeTransactionMatrix();
});

test("T2-D3 (F9, F11): SceneRuntime reusableNoteChanges detects isFake flips", () => {
  const note = makeNote(1, 2, 2, { isFake: 0 });
  const baseLine = makeLineWithNotes("RF", [note]);
  const chart0 = makeSimpleChart([baseLine]);
  const tempo = makeTempo();
  const scene = compileScene(chart0, tempo);
  const cache = new CompletionTimesCache();
  assert.deepEqual(cache.update(scene.lines, [chart0.judgeLineList[0].notes], tempo), [1]);
  const rev0 = scene.lines[0].notesRevision;
  assert.equal(typeof rev0, "number");
  const c1 = { ...chart0, judgeLineList: [{ ...baseLine, notes: [{ ...note, isFake: 1 }] }] };
  scene.compile(c1, tempo);
  assert.ok(scene.lines[0].notesRevision > rev0);
  assert.deepEqual(cache.update(scene.lines, [c1.judgeLineList[0].notes], tempo), []);
  const c2 = { ...chart0, judgeLineList: [{ ...baseLine, notes: [{ ...note, isFake: "0" }] }] };
  scene.compile(c2, tempo);
  assert.deepEqual(cache.update(scene.lines, [c2.judgeLineList[0].notes], tempo), [1]);
});

test("T2-D4 (F10): v1 legacy & malformed v2 stay playable while v2 is excluded", () => {
  assertNoiseVariantPlayability();
});

test("T2-D5 (F10): LineRuntime extend/withLine empty on v2 noise, withEventLine null", () => {
  const tempo = makeTempo();
  const noiseLine = makeNoiseLineWithResidualNotes("normal", [makeNote(1, 2)]);
  const rt = new LineRuntime(noiseLine, tempo);
  assert.equal(rt.notes.length, 0);
  rt.extendNotes({ ...noiseLine, notes: [...noiseLine.notes, makeNote(1, 4)] });
  assert.equal(rt.notes.length, 0);
  assert.equal(rt.withLine({ ...noiseLine, notes: [makeNote(1, 6)] }).notes.length, 0);
  const plain = { ...rt.line };
  delete plain._reduxNoiseLine;
  assert.equal(rt.withEventLine(plain), null);
  const plainRt = new LineRuntime(plain, tempo);
  assert.equal(
    plainRt.withEventLine({ ...plain, _reduxNoiseLine: makeValidV2NoiseSettings(false) }),
    null,
  );
});

test("T2-D6 (F8-F10): SimultaneousNotesCache fake highlight, toggle purge & append", () => {
  const tempo = makeTempo();
  const [sharedA, sharedBFake, p4] = [
    makeNote(1, 2),
    makeNote(1, 2, 2, { isFake: 1 }),
    makeNote(1, 4),
  ];
  const lineA = makeLineWithNotes("A", [sharedA]);
  const lineB = makeLineWithNotes("B", [sharedBFake, p4]);
  const chart1 = makeSimpleChart([lineA, lineB]);
  const cache = new SimultaneousNotesCache();
  assert.equal(cache.update(chart1, tempo).size, 2);
  const lineANoise = { ...lineA, _reduxNoiseLine: makeValidV2NoiseSettings(false) };
  assert.equal(cache.update({ ...chart1, judgeLineList: [lineANoise, lineB] }, tempo).size, 0);
  assert.equal(cache.update(chart1, tempo).size, 2);
  const revHold = makeNote(2, 4, 2);
  const next = {
    ...chart1,
    judgeLineList: [{ ...lineA, notes: [...lineA.notes, revHold] }, lineB],
  };
  const s4 = new Set(cache.update(next, tempo));
  assert.equal(s4.has(revHold) || s4.has(p4), false);
});

test("T2-D7 (F10): drawHitEffects immediately evicts activeHits on v2 noise toggle", () => {
  const tempo = makeTempo();
  const baseLine = makeLineWithNotes("Active", [makeNote(1, 2)]);
  const chart = makeSimpleChart([baseLine]);
  const scene = compileScene(chart, tempo);
  const { surface, makeFrame, pictures, bursts } = makeHitEffectSurfaceAndFrame(scene, {
    hitFxDuration: 0.4,
    showHitParticles: true,
  });
  assert.equal(drawHitEffects(surface, makeFrame(1.05, 10.0)), true);
  assert.ok(pictures.length > 0);
  pictures.length = 0;
  bursts.length = 0;
  const noise = makeValidV2NoiseSettings(false);
  scene.compile({ ...chart, judgeLineList: [{ ...baseLine, _reduxNoiseLine: noise }] }, tempo);
  assert.equal(drawHitEffects(surface, makeFrame(1.15, 10.1)), false);
  assert.deepEqual([pictures.length, bursts.length], [0, 0]);
});

// --- Area E: CompletionTimesCache & notesRevision Boundaries (F11) ---

test("T2-E1 (F11): CompletionTimesCache shared-array undefined -> runtime mutation", () => {
  const tempo = makeTempo();
  const line = makeLineWithNotes("Alias", [makeNote(1, 4)]);
  const sharedLines = [undefined];
  const sharedSources = [line.notes];
  const cache = new CompletionTimesCache();
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), []);
  sharedLines[0] = new LineRuntime(line, tempo);
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [2]);
});

test("T2-E2 (F11): CompletionTimesCache shared-array old -> new runtime replacement", () => {
  const tempo = makeTempo();
  const lineA = makeLineWithNotes("Old", [makeNote(1, 2)]);
  const lineB = makeLineWithNotes("New", [makeNote(1, 2), makeNote(1, 6)]);
  const sharedLines = [new LineRuntime(lineA, tempo)];
  const sharedSources = [lineB.notes];
  const cache = new CompletionTimesCache();
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1]);
  sharedLines[0] = new LineRuntime(lineB, tempo);
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1, 3]);
});

test("T2-E3 (F11): CompletionTimesCache detects in-place extendNotes on same runtime", () => {
  const tempo = makeTempo();
  const baseLine = makeLineWithNotes("Ext", [makeNote(1, 2)]);
  const chart1 = makeSimpleChart([baseLine]);
  const scene = compileScene(chart1, tempo);
  const rtRef = scene.lines[0];
  const cache = new CompletionTimesCache();
  const sharedSources = [baseLine.notes];
  assert.deepEqual(cache.update(scene.lines, sharedSources, tempo), [1]);
  scene.compile(
    { ...chart1, judgeLineList: [{ ...baseLine, notes: [...baseLine.notes, makeNote(1, 4)] }] },
    tempo,
  );
  assert.strictEqual(scene.lines[0], rtRef);
  assert.deepEqual(cache.update(scene.lines, sharedSources, tempo), [1, 2]);
});

test("T2-E4 (F11): CompletionTimesCache handles non-empty -> empty -> empty (hasMerged)", () => {
  const tempo = makeTempo();
  const filled = new LineRuntime(makeLineWithNotes("L0", [makeNote(1, 2)]), tempo);
  const empty = new LineRuntime(makeLineWithNotes("L0", []), tempo);
  const cache = new CompletionTimesCache();
  assert.deepEqual(cache.update([filled], [filled.line.notes], tempo), [1]);
  const firstEmpty = cache.update([empty], [empty.line.notes], tempo);
  const secondEmpty = cache.update([empty], [empty.line.notes], tempo);
  assert.deepEqual(firstEmpty, []);
  assert.strictEqual(secondEmpty, firstEmpty);
});

test("T2-E5 (F11): CompletionTimesCache handles shared-array in-place grow, shrink & clear", () => {
  const tempo = makeTempo();
  const r0 = new LineRuntime(makeLineWithNotes("L0", [makeNote(1, 2)]), tempo);
  const r1 = new LineRuntime(makeLineWithNotes("L1", [makeNote(1, 4)]), tempo);
  const sharedLines = [r0];
  const sharedSources = [r0.line.notes];
  const cache = new CompletionTimesCache();
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1]);
  sharedLines.push(r1);
  sharedSources.push(r1.line.notes);
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1, 2]);
  sharedLines.pop();
  sharedSources.pop();
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1]);
  cache.clear();
  sharedLines.push(r1);
  sharedSources.push(r1.line.notes);
  assert.deepEqual(cache.update(sharedLines, sharedSources, tempo), [1, 2]);
});

test("T2-E6 (F11): CompletionTimesCache poisoned Proxy & withEventLine notesRevision", () => {
  const tempo = makeTempo();
  const cache = new CompletionTimesCache();
  const [s0, s1] = [[makeNote(1, 2)], [makeNote(1, 4)]];
  const r0 = { notes: [{ note: s0[0], start: 1, end: 1, floor: 0, tail: 0 }] };
  const r1 = { notes: [{ note: s1[0], start: 2, end: 2, floor: 0, tail: 0 }] };
  assert.deepEqual(cache.update([r0, r1], [s0, s1], tempo), [1, 2]);
  const s0Next = [makeNote(1, 6)];
  const r0Next = { notes: [{ note: s0Next[0], start: 3, end: 3, floor: 0, tail: 0 }] };
  assert.deepEqual(
    cache.update([r0Next, { notes: makePoisonedNotesProxy(r1.notes) }], [s0Next, s1], tempo),
    [2, 3],
  );
  const base = makeLineWithNotes("Real", [makeNote(1, 2)]);
  const rt = new LineRuntime(base, tempo);
  assert.equal(typeof rt.notesRevision, "number");
  const moved = rt.withEventLine(withMoveX(base, 150));
  assert.ok(moved !== null && moved.notesRevision === rt.notesRevision);
  const c2 = new CompletionTimesCache();
  assert.deepEqual(c2.update([rt], [base.notes], tempo), [1]);
  assert.deepEqual(c2.update([moved], [moved.line.notes], tempo), [1]);
});

// --- Area F: Budgeted Compile, Topology & Paused Frame Boundaries (F12, F13) ---

test("T2-F1 (F12): 12 vs 13 vs 25 line edit budget convergence frame thresholds", () => {
  assert.deepEqual(runPreviewBatchConvergence(12), { frames: 1, completionCount: 24 });
  assert.deepEqual(runPreviewBatchConvergence(13), { frames: 2, completionCount: 26 });
  assert.deepEqual(runPreviewBatchConvergence(25), { frames: 3, completionCount: 50 });
});

test("T2-F2 (F12): >6,000 objects edit across 4 lines defers and converges cleanly", async () => {
  await withFakePreviewDom(async () => {
    const { doc, tempo, changedLineIndexes, applyEdits } = await makeHeavyObjectChart(4, 2000);
    const preview = createConfiguredPreview();
    preview.draw(doc.chart, tempo, 0, 0, new Map(), { documentRevision: doc.contentRevision });
    applyEdits();
    const opts = { changedLineIndexes, documentRevision: doc.contentRevision };
    preview.draw(doc.chart, tempo, 0, 0, new Map(), opts);
    assert.equal(preview.scene.hasDeferredCompile, true);
    let frames = 1;
    while (preview.scene.hasDeferredCompile && frames < 10) {
      preview.draw(doc.chart, tempo, 0, 0, new Map(), opts);
      frames += 1;
    }
    assert.ok(frames >= 2 && !preview.scene.hasDeferredCompile);
    assert.deepEqual([preview.completionTimes.length, preview.completionTimes[3]], [8000, 0.25]);
  });
});

test("T2-F3 (F12): re-passed identical changedLineIndexes never deadlocks compile", () => {
  const { chart, tempo } = makeMultiLineBatchChart(15, 1);
  const scene = compileScene(chart, tempo);
  const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(15), 20);
  scene.compile(nextChart, tempo, undefined, changedLineIndexes, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, true);
  scene.compile(nextChart, tempo, undefined, changedLineIndexes, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, false);
});

test("T2-F4 (F12): deferred zOrder on early (0) & late (14) slice updates passes", () => {
  assertDeferredZOrderPasses(0);
  assertDeferredZOrderPasses(14);
});

test("T2-F5 (F13): deferred Preview bumps invalidationRevision & keeps collision", () => {
  withDeferred15LinePreview(({ preview, tempo, nextChart, changedLineIndexes }) => {
    const beforeRev = preview.invalidationRevision;
    preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes });
    assert.equal(preview.scene.hasDeferredCompile, true);
    assert.ok(preview.invalidationRevision > beforeRev);
    assert.ok(preview.getCollisionGeometry() !== null);
  });
});

test("T2-F6 (F13): paused createEditorFrameRunner halts cleanly with zero loop", () => {
  withDeferred15LinePreview(({ preview, tempo, nextChart: chart, changedLineIndexes }) => {
    const h = createPausedFrameHarness({
      chart,
      tempo,
      preview,
      sessionRevision: 1,
      changedLineIndexes,
    });
    h.runFrame(16);
    assert.deepEqual([h.state.paintedFrames, h.state.dirty], [1, true]);
    assert.ok(h.getWakes() >= 1);
    h.runFrame(32);
    assert.deepEqual([h.state.paintedFrames, h.state.dirty], [2, false]);
    h.runFrame(48);
    assert.deepEqual([h.state.paintedFrames, h.state.dirty], [2, false]);
  });
});

test("T2-F7: paused rectangle drag paints the selection overlay every frame", () => {
  withDeferred15LinePreview(({ preview, tempo, nextChart: chart }) => {
    const h = createPausedFrameHarness({ chart, tempo, preview });
    h.timeline.rectangleSelection = () => ({ drag: { awaitingEndpoint: false } });

    h.runFrame(16);
    h.runFrame(32);
    h.runFrame(48);

    assert.equal(h.getOverlayDraws(), 3);
    assert.deepEqual(
      h.scheduled.slice(-3).map(({ continuous }) => continuous),
      [true, true, true],
    );
  });
});

// --- Area G: Streaming ChartDocument, shaderEvents & Statusbar (F14-F16) ---

test("T2-G1 (F14): ChartDocument.replaceLine refreshes placeholder & ignores OOB", () => {
  const doc = createPagedDocument(makeSimpleChart([makeZeroEventLine("L0", [makeNote(1, 1)])]));
  assert.equal(isPlaceholderLine(doc.chart.judgeLineList[0]), true);
  doc.replaceLine(0, makeLineWithNotes("Upd", [makeNote(1, 1), makeNote(2, 2, 4)]));
  assert.deepEqual([doc.summary(0).noteCount, doc.summary(0).eventCount], [2, 5]);
  assert.doesNotThrow(() => doc.replaceLine(-1, createLine("Neg")));
  assert.doesNotThrow(() => doc.replaceLine(5, createLine("OOB")));
  assert.equal(doc.lineCount, 1);
});

test("T2-G2 (F14): ChartDocument initialLines without index computes real summary", () => {
  const doc = makeNoIndexDocument([
    makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 4)]),
    makeZeroEventLine("L1", [makeNote(3, 3)]),
  ]);
  assert.deepEqual([doc.summary(0).noteCount, doc.summary(0).eventCount], [2, 5]);
  assert.deepEqual([doc.summary(1).noteCount, doc.summary(1).eventCount], [1, 0]);
});

test("T2-G3 (F14, F15): undo shader deletes effects key on facade & clears cache", () => {
  const doc = createPagedDocument(makeSimpleChart([makeLineWithNotes("L0")]));
  const session = EditorSession.fromDocument(doc);
  const listRef = doc.chart.judgeLineList;
  session.commitChart("sh", replaceShaderEvents(session.chart, 0, [makeShaderEvent(0)]));
  assert.equal(shaderEvents(session.chart, 0).length, 1);
  assert.equal(session.travel("undo"), true);
  assert.strictEqual(doc.chart.judgeLineList, listRef);
  assert.equal(Object.hasOwn(doc.chart, "effects"), false);
  assert.equal(shaderEvents(session.chart, 0).length, 0);
  assert.equal(session.travel("redo"), true);
  assert.equal(shaderEvents(session.chart, 0).length, 1);
});

test("T2-G4 (F15): shaderEvents ref stability, in-place, META.effects, evict, wrap", async () => {
  const chart = makeSimpleChart([makeLineWithNotes("L0"), makeLineWithNotes("L1")], 120, {
    effects: [makeShaderEvent(0, "rain")],
  });
  const first = shaderEvents(chart, 0);
  assert.strictEqual(shaderEvents(chart, 0), first);
  chart.effects.push(makeShaderEvent(0, "blur"));
  const afterPush = shaderEvents(chart, 0);
  assert.notStrictEqual(afterPush, first);
  assert.equal(afterPush.length, 2);
  chart.META.effects = [makeShaderEvent(2, "chromatic")];
  assert.equal(shaderEvents(chart, 0).length, 3);
  chart.judgeLineList.push(makeLineWithNotes("L2"));
  assert.deepEqual([shaderEvents(chart, 0).length, shaderEvents(chart, 2).length], [2, 1]);
  const p0 = makeLineWithNotes("P0", [], { extended: { paintEvents: [makeShaderEvent(0)] } });
  const doc = createPagedDocument(makeSimpleChart([p0, makeLineWithNotes("L1")]), {
    maxCachedLines: 1,
  });
  assert.equal(shaderEvents(doc.chart, 0).length, 0);
  await doc.ensureLine(0);
  assert.equal(shaderEvents(doc.chart, 0).length, 1);
  await doc.ensureLine(1);
  assert.equal(shaderEvents(doc.chart, 0).length, 0);
});

test("T2-G5 (F15): rootShaderEventCounts 3 root sources, wrap, null skip, no paint", () => {
  const rootCounts = requireExport(shaderEventsMod, "rootShaderEventCounts", "function");
  const l0 = makeLineWithNotes("L0", [], {
    extended: { paintEvents: [makeShaderEvent(0, "rain"), makeShaderEvent(0, "blur")] },
  });
  const chart = makeSimpleChart([l0, makeLineWithNotes("L1")], 120, {
    effects: [makeShaderEvent(0, "rain"), null, 42],
    shaderEvents: [makeShaderEvent(3, "blur")],
    META: { effects: [makeShaderEvent(-1, "chromatic")] },
  });
  const counts = rootCounts(chart);
  assert.deepEqual([counts.get(0), counts.get(1)], [1, 2]);
});

test("T2-G6 (F16): statusbar unloaded placeholder active & zero paint double-count", async () => {
  await withStatusBarPresenter(async (presenter) => {
    const l0 = makeZeroEventLine("L0", [makeNote(1, 1)], {
      extended: { paintEvents: [makeShaderEvent(0, "rain")] },
    });
    const l1 = makeZeroEventLine(
      "L1",
      [1, 2, 3, 4].map((t) => makeNote(t, t, t + (t === 2 ? 2 : 0))),
    );
    const chart = makeSimpleChart([l0, l1], 120, { effects: [makeShaderEvent(0, "blur")] });
    const doc = createPagedDocument(chart);
    const session = EditorSession.fromDocument(doc);
    session.lineIndex = 1;
    assert.equal(isPlaceholderLine(doc.chart.judgeLineList[1]), true);
    presenter.render(session, "00:01");
    assertStatusBarCounts({ notes: 4, events: 0, lines: 2, totalNotes: 5, totalEvents: 2 });
    session.lineIndex = 0;
    presenter.render(session, "00:02");
    assertStatusBarCounts({ notes: 1, events: 2, lines: 2, totalNotes: 5, totalEvents: 2 });
  });
});

// --- Area H: LineCard & Browser Library extractMeta Boundaries (F3, F4) ---

test("T2-H1 (F3): lineCardNoteCount ignores stale numOfNotes & undefined notes", () => {
  const cardCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const stale = makeLineWithNotes("Stale", [makeNote(2, 1, 3), makeNote(1, 4)], {
    numOfNotes: 999,
  });
  const noNotes = { ...createLine("NoNotes"), notes: undefined, numOfNotes: 7 };
  const chart = makeSimpleChart([stale, noNotes]);
  assert.deepEqual([cardCount(chart, stale, 0), cardCount(chart, noNotes, 1)], [2, 0]);
});

test("T2-H2 (F3): lineCardNoteCount zero-jump across load/evict/copy/replace", async () => {
  const cardCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const l0 = makeLineWithNotes("L0", [
    makeNote(1, 1),
    makeNote(2, 2, 4),
    makeNote(2, 5, 6),
    makeNote(1, 7, 7, { isFake: 1 }),
  ]);
  const base = makeSimpleChart([l0, makeLineWithNotes("L1", [makeNote(1, 1)])]);
  const doc = createPagedDocument(base, { maxCachedLines: 1 });
  const count0 = () => cardCount(doc.chart, doc.chart.judgeLineList[0], 0);
  assert.equal(count0(), 4);
  await doc.ensureLine(0);
  assert.deepEqual([isPlaceholderLine(doc.chart.judgeLineList[0]), count0()], [false, 4]);
  await doc.ensureLine(1);
  assert.deepEqual([isPlaceholderLine(doc.chart.judgeLineList[0]), count0()], [true, 4]);
  const shallow = { ...doc.chart };
  assert.equal(cardCount(shallow, shallow.judgeLineList[0], 0), 4);
  doc.replaceLine(0, makeLineWithNotes("L0", [makeNote(2, 1, 2)]));
  assert.equal(count0(), 1);
});

test("T2-H3 (F3): lineCardNoteCount falls back to numOfNotes on detached placeholder", () => {
  const cardCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const doc = createPagedDocument(
    makeSimpleChart([makeLineWithNotes("L0", [makeNote(1, 1), makeNote(2, 2, 4)])]),
  );
  const ph = doc.chart.judgeLineList[0];
  assert.equal(isPlaceholderLine(ph), true);
  assert.equal(cardCount({ META: {}, BPMList: [], judgeLineList: [ph] }, ph, 0), 2);
});

test("T2-H4 (F4): extractMeta sawNotes fallback vs explicit empty notes array", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  const read = (judgeLineList) =>
    extractMeta({ META: { numOfNotes: 42 }, judgeLineList }).noteCount;
  assert.deepEqual(
    [
      read([]),
      read([{ Name: "NoKey" }]),
      read([{ notes: null }, { notes: "bad" }]),
      read([{ notes: [] }]),
    ],
    [42, 42, 42, 0],
  );
});

test("T2-H5 (F4): extractMeta parses float/string/invalid numOfNotes & META strings", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  const read = (numOfNotes) => extractMeta({ META: { numOfNotes }, judgeLineList: [] }).noteCount;
  assert.deepEqual([read(12.7), read("42.9"), read("abc"), read(Number.NaN)], [12, 42, 0, 0]);
  const meta = extractMeta({
    META: { charter: 7, composer: true, level: null, background: { nested: 1 }, song: "song.ogg" },
    judgeLineList: [],
  });
  assert.deepEqual(
    [meta.charter, meta.composer, meta.level, meta.background, meta.song],
    ["7", "true", "", "", "song.ogg"],
  );
});

test("T2-H6 (F4): extractMeta handles non-object chart inputs safely", async () => {
  const extractMeta = await requireContractExport(META_SPEC, "extractMeta", "function");
  for (const invalid of [null, undefined, 42, "chart", []]) {
    const meta = extractMeta(invalid);
    assert.deepEqual([meta.noteCount, meta.charter, meta.song], [0, "", ""]);
  }
});
