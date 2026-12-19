/**
 * Tier 3 E2E consistency suite: cross-feature pairwise combinations, 100%
 * cross-layer agreement on a single multi-anomaly chart, and a 24-step
 * deterministic differential mutation consistency loop.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { countScoringNotes, createLine } from "../../../core/global/chart/chart.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { serializePecChart } from "../../../core/global/chart/formats/pec.ts";
import { deleteLine } from "../../../core/global/chart/line/lineEdits.ts";
import { LineOverviewIndex } from "../../../core/global/chart/line/lineOverview.ts";
import {
  SimultaneousNotesCache,
  simultaneousNotes,
} from "../../../core/global/chart/line/simultaneousNotes.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import * as shaderEventsMod from "../../../core/global/chart/shader/shaderEvents.ts";
import {
  replaceShaderEvents,
  shaderEvents,
} from "../../../core/global/chart/shader/shaderEvents.ts";
import { isPlaceholderLine } from "../../../core/global/chart/streaming/chartDocument.ts";
import { summarizeChartLine } from "../../../core/global/chart/streaming/chartLineSummary.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { isTimelineNoteRenderable } from "../../../core/edit/timeline/model.ts";
import { refreshNoteIndex } from "../../../core/edit/timeline/noteIndex.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import {
  DEFAULT_NOTE_DENSITY_OPTIONS,
  scanNoteDensity,
} from "../../../core/edit/validation/noteDensityScan.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";
import { createNotesInspectorState } from "../../../frontend/screens/editor/inspector/notes/model.ts";
import { recentHits } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import { drawHitEffects } from "../../../frontend/screens/editor/workspace/preview/drawing/previewHitEffects.ts";
import {
  CompletionTimesCache,
  completionTimesForEntries,
} from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import { drawMultiLineNotes } from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";
import * as lineTreeModelMod from "../../../frontend/screens/global/sections/lines/lineTreeModel.ts";
import {
  IS_FAKE_MATRIX,
  LEGACY_V1_NOISE_SETTINGS,
  appendNoteToLines,
  assertLinePassAfterNotes,
  countOfficialNotes,
  createPagedDocument,
  expectedOfficialNoteCount,
  expectedPlayableOracle,
  indexRange,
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
  scanInvalidAndDensity,
} from "./helpers.mjs";
import {
  assertStatusBarCounts,
  countGhostDraws,
  countInvalidOverlays,
  createConfiguredPreview,
  createPausedFrameHarness,
  makeHitEffectSurfaceAndFrame,
  makeMultiAnomalyChart,
  makeMultiLineDrawingReceiver,
  recordingContext,
  withFakePreviewDom,
  withMoveX,
  withStatusBarPresenter,
} from "./harnesses.mjs";

const CHART_META_SPEC = "../../../core/platform/browser/documentStore/chartMeta.ts";

test("T3-1: 100% cross-layer agreement across all subsystems on the 6-line multi-anomaly chart with zero JSON mutation", async () => {
  const extractMeta = await requireContractExport(CHART_META_SPEC, "extractMeta", "function");
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const { chart, tempo, refs } = makeMultiAnomalyChart({ visibleTime: 0 });
  const beforeJson = JSON.stringify(chart);
  const oracle = expectedPlayableOracle(chart, tempo);
  const totalPlacedNotes = chart.judgeLineList.reduce(
    (sum, line) => sum + (line.notes?.length ?? 0),
    0,
  );

  // 1. SceneRuntime & LineRuntime
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  assert.equal(
    scene.lines.reduce((sum, rt) => sum + rt.notes.length, 0),
    oracle.compiledNotes.length,
  );
  assert.deepEqual(
    scene.lines.slice(2).map((rt) => rt.notes.length),
    [0, 0, 1, 1],
  );
  for (const rt of scene.lines) {
    for (const entry of rt.notes) {
      if (entry.note.type !== 2) {
        assert.equal(entry.end, entry.start);
        assert.equal(entry.tail, entry.floor);
      }
    }
  }

  // 2. CompletionTimesCache, scoreAt, hitTimeline
  const completionTimes = new CompletionTimesCache().update(
    scene.lines,
    chart.judgeLineList.map((line) => line.notes),
    tempo,
  );
  assert.deepEqual(completionTimes, oracle.completionTimes);
  assert.deepEqual(scoreAt(completionTimes, 0), { combo: 0, score: 0 });
  assert.deepEqual(scoreAt(completionTimes, Number.POSITIVE_INFINITY), {
    combo: oracle.playableNotes.length,
    score: 1000000,
  });
  assert.deepEqual(
    hitTimeline(chart, tempo).map((entry) => entry.time),
    oracle.hitTimes,
  );
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 2), []);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 3), []);

  // 3. simultaneousNotes & SimultaneousNotesCache
  const simDirect = simultaneousNotes(chart, tempo);
  assert.deepEqual(new Set(new SimultaneousNotesCache().update(chart, tempo)), simDirect);
  assert.equal(simDirect.has(refs.zeroHold) && simDirect.has(refs.fakePartnerAtZeroHoldBeat), true);
  assert.equal(
    simDirect.has(refs.reversedHold) ||
      simDirect.has(refs.partnerAtReversedBeat) ||
      simDirect.has(refs.normalTap) ||
      simDirect.has(refs.noise2Tap),
    false,
  );

  // 4. scanNoteDensity & frozen scanChartIssues
  const densityOpts = { ...DEFAULT_NOTE_DENSITY_OPTIONS, caution: 1, includeFake: false };
  const density = scanNoteDensity(chart, densityOpts);
  assert.equal(density.peak, 1);
  const issues = scanInvalidAndDensity(chart, true, densityOpts);
  const invalidHolds = issues.issues.filter((issue) => issue.kind === "invalid-range");
  assert.equal(invalidHolds.length, 3);
  assert.ok(invalidHolds.every((issue) => issue.target === "hold"));
  assert.equal(issues.densityPeak, density.peak);

  // 5. Official & PEC exports
  const officialJson = JSON.parse(serializeOfficialChart(chart).text);
  assert.equal(officialJson.judgeLineList.length, 4);
  assert.equal(countOfficialNotes(officialJson), expectedOfficialNoteCount(chart));
  for (const line of officialJson.judgeLineList) {
    for (const note of [...line.notesAbove, ...line.notesBelow]) {
      if (note.type !== 3) {
        assert.equal(note.holdTime, 0);
      }
    }
  }
  assert.ok(serializePecChart(chart).warnings.some((warning) => /noise line/i.test(warning)));

  // 6. LineOverviewIndex, summarizeChartLine, TimelineCache, drawMultiLineNotes, drawCurveGhost
  assert.equal(
    new LineOverviewIndex(chart.judgeLineList[0], tempo).matches(24, 26, true, false),
    false,
  );
  assert.equal(
    summarizeChartLine(chart.judgeLineList[0], 0, tempo).noteCount,
    chart.judgeLineList[0].notes.length,
  );
  assert.ok(chart.judgeLineList[0].notes.every((note) => isTimelineNoteRenderable(note)));
  const noteIndexes = new Map();
  refreshNoteIndex(noteIndexes, 0, chart.judgeLineList[0].notes);
  assert.equal(noteIndexes.get(0).index.query(45, 51).length, 0);
  const { receiver, drawnHeads, drawnHolds } = makeMultiLineDrawingReceiver(chart, tempo, {
    bottomBeat: 0,
    topBeat: 12,
    targetLineIndices: [0],
  });
  const drawCtx = recordingContext();
  drawMultiLineNotes.call(receiver, drawCtx, 400, 800);
  assert.equal(drawnHeads.length, 6);
  assert.equal(drawnHolds.length, 3);
  assert.equal(countInvalidOverlays(drawCtx), 2);
  assert.equal(countGhostDraws(chart.judgeLineList[0].notes).total, 8);

  // 7. recentHits (Tap + Hold pulses), drawHitEffects, noteInspector
  assert.equal(recentHits(scene.lines[2], 0.55, 0).length, 0);
  assert.equal(recentHits(scene.lines[0], 1.05, 0.95).length, 1);
  assert.ok(recentHits(scene.lines[1], 11.75, 11.45).length >= 1);
  assert.equal(recentHits(scene.lines[1], 13.35, 13.0).length, 0);
  const { surface, makeFrame } = makeHitEffectSurfaceAndFrame(scene);
  assert.equal(drawHitEffects(surface, makeFrame(1.05, 10.0)), true);

  const plainSession = new EditorSession(chart);
  const inspectorState = createNotesInspectorState();
  plainSession.lineIndex = 1;
  IS_FAKE_MATRIX.forEach((entry, idx) => {
    const field = readInspectorIsFakeField(plainSession, inspectorState, tempo, idx);
    assert.equal(field.value, entry.expectedFake ? "1" : "0");
  });

  // 8. Statusbar (plain & streamed), lineCardNoteCount, extractMeta, JSON immutability
  await withStatusBarPresenter(async (presenter) => {
    plainSession.lineIndex = 0;
    const expectedStatus = {
      notes: chart.judgeLineList[0].notes.length,
      events: 5,
      lines: 6,
      totalNotes: totalPlacedNotes,
      totalEvents: 26,
    };
    presenter.render(plainSession, "00:01");
    assertStatusBarCounts(expectedStatus);
    presenter.render(EditorSession.fromDocument(createPagedDocument(chart)), "00:01");
    assertStatusBarCounts(expectedStatus);
  });
  assert.equal(
    chart.judgeLineList.reduce((sum, line, idx) => sum + lineCardNoteCount(chart, line, idx), 0),
    totalPlacedNotes,
  );
  assert.equal(extractMeta(chart).noteCount, totalPlacedNotes);
  assert.equal(JSON.stringify(chart), beforeJson);
});

test("T3-2: budgeted deferred compile + anomalies + zOrder/father topology + paused frame runner catchup", () => {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(16, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const nextLines = chart.judgeLineList.map((line, index) => {
      if (index === 0) {
        return withMoveX(
          { ...line, notes: [...line.notes, makeNote(1, [20, 0, 1], [10, 0, 1])] },
          320,
        );
      }
      if (index === 5) {
        return makeNoiseLineWithResidualNotes("normal", [makeNote(1, [22, 0, 1])], "Noise5");
      }
      if (index === 6) {
        return {
          ...line,
          _reduxNoiseLine: structuredClone(LEGACY_V1_NOISE_SETTINGS),
          notes: [...line.notes, makeNote(1, [23, 0, 1], [23, 0, 1], { isFake: "0" })],
        };
      }
      if (index === 13) {
        return {
          ...line,
          notes: [
            ...line.notes,
            makeNote(2, [24, 0, 1], [18, 0, 1]),
            makeNote(2, [25, 0, 1], [25, 0, 1]),
          ],
        };
      }
      if (index === 14) {
        return {
          ...line,
          father: 0,
          notes: [...line.notes, makeNote(1, [26, 0, 1], [26, 0, 1], { isFake: 1 })],
        };
      }
      if (index === 15) {
        return { ...line, zOrder: 2000, notes: [...line.notes, makeNote(1, [27, 0, 1])] };
      }
      return { ...line, notes: [...line.notes, makeNote(1, 30 + index)] };
    });
    const nextChart = { ...chart, judgeLineList: nextLines };
    const harness = createPausedFrameHarness({
      chart: nextChart,
      tempo,
      preview,
      sessionRevision: 1,
      changedLineIndexes: indexRange(16),
    });
    harness.runFrame(16);
    assert.equal(preview.scene.hasDeferredCompile, true);
    assert.equal(harness.state.dirty, true);
    harness.runFrame(32);
    assert.equal(preview.scene.hasDeferredCompile, false);
    assert.equal(harness.state.dirty, false);
    harness.runFrame(48);
    assert.equal(harness.state.paintedFrames, 2);

    assert.deepEqual(
      preview.completionTimes,
      expectedPlayableOracle(nextChart, tempo).completionTimes,
    );
    assert.equal(preview.scene.sample(1)[14].x, 320);
    assertLinePassAfterNotes(preview.passes, 15);
  });
});

test("T3-3: applyChartTransaction isFake hints -> SceneRuntime -> CompletionTimesCache -> hitTimeline -> official", () => {
  const chart = makeSimpleChart([
    makeLineWithNotes("Pipeline", [makeNote(1, [2, 0, 1]), makeNote(2, [4, 0, 1], [6, 0, 1])]),
  ]);
  const session = new EditorSession(chart);
  const tempo = makeTempo();
  const scene = new SceneRuntime();
  const cache = new CompletionTimesCache();
  scene.compile(session.chart, tempo);
  assert.deepEqual(
    cache.update(scene.lines, [session.chart.judgeLineList[0].notes], tempo),
    [1, 3],
  );

  const noteId = session.chart.judgeLineList[0].notes[0].id;
  for (const [patch, expectedKind, expectedTimes] of [
    ["0", "visual", [1, 3]],
    [1, "timing", [3]],
    [2, "timing", [1, 3]],
    ["1", "timing", [3]],
    [0, "timing", [1, 3]],
  ]) {
    assert.equal(
      applyChartTransaction(session, {
        notes: { update: [{ id: noteId, patch: { isFake: patch } }] },
      }).status,
      "committed",
    );
    assert.equal(session.lastNoteChangeHints[0]?.kind, expectedKind);
    assert.equal(session.chart.judgeLineList[0].numOfNotes, 1);
    scene.compile(
      session.chart,
      tempo,
      undefined,
      session.lastChangedLineIndexes,
      session.lastNoteChangeHints,
    );
    assert.deepEqual(
      cache.update(scene.lines, [session.chart.judgeLineList[0].notes], tempo),
      expectedTimes,
    );
    assert.equal(hitTimeline(session.chart, tempo).length, expectedTimes.length);
    assert.equal(
      countOfficialNotes(JSON.parse(serializeOfficialChart(session.chart).text)),
      expectedTimes.length,
    );
  }
});

test("T3-4: streamed ChartDocument + shaders + paintEvents + line add/remove + undo/redo + statusbar + LineCard", async () => {
  const rootShaderEventCounts = requireExport(shaderEventsMod, "rootShaderEventCounts", "function");
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  await withStatusBarPresenter(async (presenter) => {
    const lines = [
      makeZeroEventLine("L0", [makeNote(1, 1), makeNote(2, 2, 4)], {
        extended: { paintEvents: [makeShaderEvent(0, "chromatic")] },
      }),
      makeZeroEventLine("L1", [makeNote(1, 3, 3, { isFake: 1 })]),
      makeZeroEventLine("L2", [makeNote(2, 4, 6), makeNote(3, 7)]),
    ];
    const doc = createPagedDocument(makeSimpleChart(lines), { maxCachedLines: 2 });
    const session = EditorSession.fromDocument(doc);
    presenter.render(session, "00:01");
    assertStatusBarCounts({ notes: 2, events: 1, lines: 3, totalNotes: 5, totalEvents: 1 });
    assert.equal(lineCardNoteCount(session.chart, session.chart.judgeLineList[2], 2), 2);

    // Load line 0 before migrating its paintEvents -> root effects via replaceShaderEvents
    await doc.ensureLine(0);
    session.commitChart(
      "add shader",
      replaceShaderEvents(session.chart, 0, [makeShaderEvent(0, "rain")]),
    );
    const cached = shaderEvents(session.chart, 0);
    assert.strictEqual(shaderEvents(session.chart, 0), cached);
    assert.equal(cached.length, 1);
    assert.equal(rootShaderEventCounts(session.chart).get(0), 1);
    presenter.render(session, "00:02");
    assertStatusBarCounts({ notes: 2, events: 1, lines: 3, totalNotes: 5, totalEvents: 1 });

    // Add line 3 (5 default events), delete line 1 (1 note, 0 events)
    session.addLine();
    assert.equal(doc.lineCount, 4);
    assert.equal(doc.header.lineCount, 4);
    presenter.render(session, "00:03");
    assertStatusBarCounts({ notes: 0, events: 5, lines: 4, totalNotes: 5, totalEvents: 6 });

    session.commitLineChart("delete line 1", deleteLine(session.chart, 1), 0);
    assert.equal(doc.lineCount, 3);
    assert.equal(doc.header.lineCount, 3);
    presenter.render(session, "00:04");
    assertStatusBarCounts({ notes: 2, events: 1, lines: 3, totalNotes: 4, totalEvents: 6 });

    // Undo delete, addLine, shader -> effects key removed
    assert.equal(session.travel("undo") && session.travel("undo") && session.travel("undo"), true);
    assert.equal(Object.hasOwn(doc.chart, "effects"), false);
    assert.equal(shaderEvents(session.chart, 0).length, 1);
    presenter.render(session, "00:05");
    assertStatusBarCounts({ notes: 2, events: 1, lines: 3, totalNotes: 5, totalEvents: 1 });

    // Evict clean loaded line 1 back to placeholder while keeping LineCard count stable
    await doc.ensureLine(1);
    await doc.ensureLine(2);
    assert.equal(isPlaceholderLine(doc.chart.judgeLineList[1]), true);
    assert.equal(lineCardNoteCount(doc.chart, doc.chart.judgeLineList[1], 1), 1);
  });
});

test("T3-5: noise-line live toggle pairwise across SceneRuntime, CompletionTimesCache, SimultaneousNotesCache, drawHitEffects, audio, density", () => {
  const lineA = makeLineWithNotes("A", [makeNote(1, [2, 0, 1], [2, 0, 1], { visibleTime: 0 })]);
  const lineB = makeLineWithNotes("B", [makeNote(1, [2, 0, 1], [2, 0, 1], { visibleTime: 0 })]);
  const chart = makeSimpleChart([lineA, lineB]);
  const tempo = makeTempo();
  const scene = new SceneRuntime();
  const compCache = new CompletionTimesCache();
  const simCache = new SimultaneousNotesCache();
  scene.compile(chart, tempo);
  assert.equal(simCache.update(chart, tempo).size, 2);
  assert.deepEqual(compCache.update(scene.lines, [lineA.notes, lineB.notes], tempo), [1, 1]);

  for (const [label, noise, expectExcluded] of [
    ["v2 normal", makeValidV2NoiseSettings(false), true],
    ["v2 inverted", makeValidV2NoiseSettings(true), true],
    ["v1 legacy", structuredClone(LEGACY_V1_NOISE_SETTINGS), false],
    ["malformed v2", { version: 2, invert: false }, false],
    ["standard restored", undefined, false],
  ]) {
    const nextLineA = noise === undefined ? { ...lineA } : { ...lineA, _reduxNoiseLine: noise };
    if (noise === undefined) {
      delete nextLineA._reduxNoiseLine;
    }
    const nextChart = { ...chart, judgeLineList: [nextLineA, lineB] };
    scene.compile(nextChart, tempo);
    const expectedCount = expectExcluded ? 1 : 2;
    assert.equal(
      compCache.update(scene.lines, [nextLineA.notes, lineB.notes], tempo).length,
      expectedCount,
      label,
    );
    assert.equal(simCache.update(nextChart, tempo).size, expectExcluded ? 0 : 2, label);
    assert.equal(hitTimeline(nextChart, tempo).length, expectedCount, label);
    assert.equal(
      scanNoteDensity(nextChart, { ...DEFAULT_NOTE_DENSITY_OPTIONS, caution: 1 }).peak,
      expectedCount,
      label,
    );
    if (label === "v2 normal") {
      const soloScene = new SceneRuntime();
      soloScene.compile(makeSimpleChart([lineA]), tempo);
      const solo = makeHitEffectSurfaceAndFrame(soloScene, { hitFxDuration: 0.4 });
      assert.equal(drawHitEffects(solo.surface, solo.makeFrame(1.05, 10.0)), true);
      soloScene.compile(makeSimpleChart([nextLineA]), tempo);
      assert.equal(drawHitEffects(solo.surface, solo.makeFrame(1.1, 10.1)), false);
    }
  }
});

test("T3-6: note type & range conversion pairwise (Inverted Tap -> Normal Hold -> Reversed Hold -> Zero Hold -> Inverted Flick)", () => {
  const tempo = makeTempo();
  const baseA = createLine("A");
  const baseB = makeLineWithNotes("B", [makeNote(1, [6, 0, 1])]);
  const scene = new SceneRuntime();
  const compCache = new CompletionTimesCache();
  const simCache = new SimultaneousNotesCache();
  for (const state of [
    {
      label: "invTap",
      note: makeNote(1, [6, 0, 1], [2, 0, 1]),
      play: true,
      end: 3,
      w: 1,
      iss: 0,
      gh: 1,
    },
    {
      label: "hold",
      note: makeNote(2, [6, 0, 1], [8, 0, 1]),
      play: true,
      end: 4,
      w: 0,
      iss: 0,
      gh: 1,
    },
    {
      label: "revHold",
      note: makeNote(2, [6, 0, 1], [3, 0, 1]),
      play: false,
      end: 0,
      w: 0,
      iss: 1,
      gh: 0,
    },
    {
      label: "zeroHold",
      note: makeNote(2, [6, 0, 1], [6, 0, 1]),
      play: true,
      end: 3,
      w: 0,
      iss: 1,
      gh: 1,
    },
    {
      label: "invFlick",
      note: makeNote(3, [6, 0, 1], [2, 0, 1]),
      play: true,
      end: 3,
      w: 1,
      iss: 0,
      gh: 1,
    },
  ]) {
    const lineA = { ...baseA, notes: [state.note], numOfNotes: countScoringNotes([state.note]) };
    const chart = makeSimpleChart([lineA, baseB]);
    scene.compile(chart, tempo);
    assert.deepEqual(
      compCache.update(scene.lines, [lineA.notes, baseB.notes], tempo),
      state.play ? [3, state.end].sort((a, b) => a - b) : [3],
      state.label,
    );
    assert.equal(lineA.numOfNotes, state.w, state.label);
    assert.equal(hitTimeline(chart, tempo).length, state.play ? 2 : 1, state.label);
    assert.equal(simCache.update(chart, tempo).size, state.play ? 2 : 0, state.label);
    assert.equal(scanInvalidAndDensity(chart).issues.length, state.iss, state.label);
    assert.equal(countGhostDraws([state.note]).total, state.gh, state.label);
  }
});

test("T3-7: placed count (extractMeta, statusbar, LineCard, summary) vs RPE numOfNotes vs playable combo", async () => {
  const extractMeta = await requireContractExport(CHART_META_SPEC, "extractMeta", "function");
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const line0 = makeZeroEventLine("Mixed", [
    makeNote(1, [1, 0, 1]),
    makeNote(2, [2, 0, 1], [4, 0, 1]),
    makeNote(2, [5, 0, 1], [3, 0, 1]),
    makeNote(1, [6, 0, 1], [6, 0, 1], { isFake: 1 }),
  ]);
  const line1 = makeZeroEventLine("HoldsOnly", [makeNote(2, [7, 0, 1], [9, 0, 1])]);
  const chart = makeSimpleChart([line0, line1]);
  const doc = createPagedDocument(chart, { maxCachedLines: 1 });
  await withStatusBarPresenter(async (presenter) => {
    presenter.render(EditorSession.fromDocument(doc), "00:01");
    assertStatusBarCounts({ notes: 4, events: 0, lines: 2, totalNotes: 5, totalEvents: 0 });
  });
  assert.equal(extractMeta(await doc.materializeAll()).noteCount, 5);
  assert.equal(
    lineCardNoteCount(doc.chart, doc.chart.judgeLineList[0], 0) +
      lineCardNoteCount(doc.chart, doc.chart.judgeLineList[1], 1),
    5,
  );
  assert.equal(doc.summary(0).noteCount + doc.summary(1).noteCount, 5);
  assert.equal(countScoringNotes(line0.notes) + countScoringNotes(line1.notes), 2);
  const scene = new SceneRuntime();
  scene.compile(chart, makeTempo());
  assert.equal(
    new CompletionTimesCache().update(
      scene.lines,
      chart.judgeLineList.map((line) => line.notes),
      makeTempo(),
    ).length,
    3,
  );
});

test("T3-8: budgeted extendNotes + withEventLine + shared scene.lines pairwise across 15 lines", () => {
  const { chart, tempo } = makeMultiLineBatchChart(15, 1);
  const scene = new SceneRuntime();
  const cache = new CompletionTimesCache();
  scene.compile(chart, tempo);
  assert.equal(
    cache.update(
      scene.lines,
      chart.judgeLineList.map((line) => line.notes),
      tempo,
    ).length,
    15,
  );
  const line14RevBefore = scene.lines[14].notesRevision;
  assert.equal(typeof line14RevBefore, "number");

  const { nextChart: appended } = appendNoteToLines(chart, indexRange(14), 30);
  appended.judgeLineList[14] = withMoveX(appended.judgeLineList[14], 180);
  const changed = indexRange(15);
  scene.compile(appended, tempo, undefined, changed, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, true);
  assert.equal(
    cache.update(
      scene.lines,
      scene.orderLines.map((line) => line?.notes),
      tempo,
    ).length,
    27,
  );
  scene.compile(appended, tempo, undefined, changed, undefined, { maxLines: 12 });
  assert.equal(scene.hasDeferredCompile, false);
  assert.equal(scene.lines[14].notesRevision, line14RevBefore);
  assert.equal(
    cache.update(
      scene.lines,
      scene.orderLines.map((line) => line?.notes),
      tempo,
    ).length,
    29,
  );
});

test("T3-9: spatial point-note pairwise across TimelineCache, drawMultiLineNotes, LineOverviewIndex, summarizeChartLine, ensureTime", async () => {
  const notes = [
    makeNote(1, [10, 0, 1], [1, 0, 1], { visibleTime: 0.5 }),
    makeNote(3, [10, 0, 1], [80, 0, 1], { visibleTime: 0.5 }),
  ];
  const line = makeBoundedAlphaLine("Spatial", [0, 0, 1], [2, 0, 1], notes);
  const chart = makeSimpleChart([line]);
  const tempo = makeTempo();
  const tlCache = new TimelineCache();
  tlCache.refreshNotes(0, line.notes);
  assert.deepEqual(tlCache.noteBeatBounds(line.notes), { start: 10, end: 10 });
  assert.equal(tlCache.visibleNotes(0, 75, 85).length, 0);
  assert.equal(tlCache.visibleNotes(0, 9.5, 10.5).length, 2);

  const { receiver, drawnHeads } = makeMultiLineDrawingReceiver(chart, tempo, {
    bottomBeat: 9,
    topBeat: 11,
  });
  drawMultiLineNotes.call(receiver, recordingContext(), 400, 800);
  assert.equal(drawnHeads.length, 2);
  const overview = new LineOverviewIndex(line, tempo);
  assert.equal(overview.matches(30, 45, true, false), false);
  assert.equal(overview.matches(4.9, 5.1, true, false), true);
  assert.equal(summarizeChartLine(line, 0, tempo).endSeconds, 5);

  const doc = createPagedDocument(chart);
  await doc.ensureTime(35, 2);
  assert.equal(doc.isLoaded(0), false);
  await doc.ensureTime(5, 0.5);
  assert.equal(doc.isLoaded(0), true);
});

test("T3-10: 24-step deterministic differential mutation loop asserts incremental vs cold parity across caches and exports", () => {
  let seed = 1337;
  const nextInt = (max) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % max;
  };
  let chart = makeSimpleChart([
    makeLineWithNotes("D0", [makeNote(1, [2, 0, 1], [1, 0, 1])]),
    makeLineWithNotes("D1", [makeNote(2, [4, 0, 1], [6, 0, 1])]),
    makeLineWithNotes("D2", [makeNote(3, [4, 0, 1], [12, 0, 1], { isFake: "0" })]),
    makeLineWithNotes("D3", [makeNote(2, [8, 0, 1], [5, 0, 1])]),
  ]);
  const tempo = makeTempo();
  const scene = new SceneRuntime();
  const compCache = new CompletionTimesCache();
  const simCache = new SimultaneousNotesCache();
  const tlCache = new TimelineCache();

  for (let step = 0; step < 24; step += 1) {
    const lines = [...chart.judgeLineList];
    const target = nextInt(lines.length);
    const line = lines[target];
    const action = step % 6;
    if (action === 0) {
      const type = [1, 2, 3, 4][nextInt(4)];
      const start = 2 + nextInt(20);
      const end = Math.max(0, start + (nextInt(3) - 1) * (type === 2 ? 2 : 4));
      const fake = IS_FAKE_MATRIX[nextInt(IS_FAKE_MATRIX.length)].value;
      const notes = [...line.notes, makeNote(type, [start, 0, 1], [end, 0, 1], { isFake: fake })];
      lines[target] = { ...line, notes, numOfNotes: countScoringNotes(notes) };
    } else if (action === 1 && line.notes.length > 0) {
      const nIdx = nextInt(line.notes.length);
      const fake = IS_FAKE_MATRIX[nextInt(IS_FAKE_MATRIX.length)].value;
      lines[target] = {
        ...line,
        notes: line.notes.map((n, i) => (i === nIdx ? { ...n, isFake: fake } : n)),
      };
    } else if (action === 2) {
      const mode = nextInt(4);
      const updated = { ...line };
      if (mode === 0) {
        updated._reduxNoiseLine = makeValidV2NoiseSettings(nextInt(2) === 1);
      } else if (mode === 1) {
        updated._reduxNoiseLine = structuredClone(LEGACY_V1_NOISE_SETTINGS);
      } else if (mode === 2) {
        updated._reduxNoiseLine = { version: 2, invert: false };
      } else {
        delete updated._reduxNoiseLine;
      }
      lines[target] = updated;
    } else if (action === 3 && line.notes.length > 0) {
      const nIdx = nextInt(line.notes.length);
      const notes = line.notes.map((n, i) =>
        i === nIdx ? { ...n, type: n.type === 2 ? 1 : 2 } : n,
      );
      lines[target] = { ...line, notes, numOfNotes: countScoringNotes(notes) };
    } else if (action === 4) {
      lines[target] = withMoveX(line, step * 10);
    } else {
      lines.push(makeLineWithNotes(`Added ${step}`, [makeNote(1, [3 + step, 0, 1])]));
    }
    chart = { ...chart, judgeLineList: lines };
    const beforeEndTimes = chart.judgeLineList.map((l) =>
      l.notes.map((n) => (n.type !== 2 ? JSON.stringify(n.endTime) : null)),
    );

    scene.compile(chart, tempo);
    const incComp = compCache.update(
      scene.lines,
      chart.judgeLineList.map((l) => l.notes),
      tempo,
    );
    const coldComp = scene.lines
      .flatMap((rt) => completionTimesForEntries(rt.notes))
      .sort((a, b) => a - b);
    const oracle = expectedPlayableOracle(chart, tempo);
    assert.deepEqual(incComp, coldComp, `step ${step} inc vs cold`);
    assert.deepEqual(incComp, oracle.completionTimes, `step ${step} inc vs oracle`);
    assert.equal(
      hitTimeline(chart, tempo).length,
      oracle.playableNotes.length,
      `step ${step} audio`,
    );
    assert.equal(
      countOfficialNotes(JSON.parse(serializeOfficialChart(chart).text)),
      expectedOfficialNoteCount(chart),
      `step ${step} official`,
    );
    assert.deepEqual(
      new Set(simCache.update(chart, tempo)),
      simultaneousNotes(chart, tempo),
      `step ${step} sim`,
    );
    const freshTl = new TimelineCache();
    for (let li = 0; li < chart.judgeLineList.length; li += 1) {
      tlCache.refreshNotes(li, chart.judgeLineList[li].notes);
      freshTl.refreshNotes(li, chart.judgeLineList[li].notes);
      assert.equal(
        tlCache.visibleNotes(li, 0, 100).length,
        freshTl.visibleNotes(li, 0, 100).length,
        `step ${step} line ${li} tl`,
      );
    }
    assert.deepEqual(
      chart.judgeLineList.map((l) =>
        l.notes.map((n) => (n.type !== 2 ? JSON.stringify(n.endTime) : null)),
      ),
      beforeEndTimes,
      `step ${step} raw endTime mutated`,
    );
  }
});
