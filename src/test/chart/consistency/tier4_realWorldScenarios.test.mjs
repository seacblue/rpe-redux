/**
 * Tier 4 E2E consistency suite: 9 realistic end-to-end charter workflows exercising
 * full multi-subsystem pipelines from chart authoring through preview, streaming,
 * validation, export, and library metadata extraction.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createEvent } from "../../../core/global/chart/chart.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { serializePecChart } from "../../../core/global/chart/formats/pec.ts";
import { deleteLine } from "../../../core/global/chart/line/lineEdits.ts";
import { SimultaneousNotesCache } from "../../../core/global/chart/line/simultaneousNotes.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import * as shaderEventsMod from "../../../core/global/chart/shader/shaderEvents.ts";
import {
  replaceShaderEvents,
  shaderEvents,
} from "../../../core/global/chart/shader/shaderEvents.ts";
import { isPlaceholderLine } from "../../../core/global/chart/streaming/chartDocument.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  DEFAULT_NOTE_DENSITY_OPTIONS,
  scanNoteDensity,
} from "../../../core/edit/validation/noteDensityScan.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";
import { recentHits } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import { drawHitEffects } from "../../../frontend/screens/editor/workspace/preview/drawing/previewHitEffects.ts";
import { CompletionTimesCache } from "../../../frontend/screens/editor/workspace/preview/scene/completionTimes.ts";
import { drawMultiLineNotes } from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";
import * as lineTreeModelMod from "../../../frontend/screens/global/sections/lines/lineTreeModel.ts";
import {
  LEGACY_V1_NOISE_SETTINGS,
  appendNoteToLines,
  assertLinePassAfterNotes,
  createPagedDocument,
  expectedPlayableOracle,
  indexRange,
  makeLineWithNotes,
  makeMultiLineBatchChart,
  makeNoiseLineWithResidualNotes,
  makeNote,
  makeShaderEvent,
  makeSimpleChart,
  makeTempo,
  makeValidV2NoiseSettings,
  makeZeroEventLine,
  requireContractExport,
  requireExport,
  scanInvalidAndDensity,
} from "./helpers.mjs";
import {
  assertStatusBarCounts,
  countInvalidOverlays,
  createConfiguredPreview,
  createPausedFrameHarness,
  makeHitEffectSurfaceAndFrame,
  makeMultiLineDrawingReceiver,
  recordingContext,
  withFakePreviewDom,
  withMoveX,
  withStatusBarPresenter,
} from "./harnesses.mjs";

const CHART_META_SPEC = "../../../core/platform/browser/documentStore/chartMeta.ts";

test("T4-S1: 20-line batch edit while paused -> multi-frame catchup -> playback scoring -> pause at chart end", () => {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(20, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    assert.equal(preview.completionTimes.length, 20);

    const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(20), 30);
    const harness = createPausedFrameHarness({
      chart: nextChart,
      tempo,
      preview,
      sessionRevision: 1,
      changedLineIndexes,
    });
    harness.runFrame(16);
    assert.equal(preview.scene.hasDeferredCompile, true);
    assert.equal(harness.state.dirty, true);
    harness.runFrame(32);
    assert.equal(preview.scene.hasDeferredCompile, false);
    assert.equal(harness.state.dirty, false);
    harness.runFrame(48);
    assert.equal(harness.state.paintedFrames, 2);

    const times = preview.completionTimes;
    assert.equal(times.length, 40);
    assert.deepEqual(scoreAt(times, 0), { combo: 0, score: 0 });
    const midTime = times[19];
    assert.equal(scoreAt(times, midTime).combo, 19);
    assert.equal(scoreAt(times, midTime + 1e-6).combo, 20);
    const finalTime = times[times.length - 1];
    assert.equal(scoreAt(times, finalTime).combo, 39);
    assert.deepEqual(scoreAt(times, finalTime + 0.01), { combo: 40, score: 1000000 });
  });
});

test("T4-S2: opening streamed paged chart with unloaded placeholders -> editing notes, events, shaders, lines -> undo/redo -> eviction", async () => {
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  await withStatusBarPresenter(async (presenter) => {
    const lines = indexRange(6).map((idx) =>
      makeZeroEventLine(`StreamLine ${idx}`, [
        makeNote(1, [idx + 1, 0, 1]),
        makeNote(2, [idx + 2, 0, 1], [idx + 4, 0, 1]),
      ]),
    );
    const doc = createPagedDocument(makeSimpleChart(lines), { maxCachedLines: 2 });
    const session = EditorSession.fromDocument(doc);

    session.lineIndex = 4;
    assert.equal(isPlaceholderLine(doc.chart.judgeLineList[4]), true);
    presenter.render(session, "00:01");
    assertStatusBarCounts({ notes: 2, events: 0, lines: 6, totalNotes: 12, totalEvents: 0 });
    assert.equal(lineCardNoteCount(doc.chart, doc.chart.judgeLineList[4], 4), 2);

    session.lineIndex = 0;
    await doc.ensureLine(0);
    session.insertNotes([makeNote(1, [20, 0, 1], [20, 0, 1], { isFake: 1 })]);
    const editedLines = [...session.chart.judgeLineList];
    editedLines[0] = {
      ...editedLines[0],
      eventLayers: [{ moveXEvents: [createEvent(0, 100, [0, 0, 1], [4, 0, 1])] }],
    };
    session.commitChart("add moveX", { ...session.chart, judgeLineList: editedLines });
    presenter.render(session, "00:02");
    assertStatusBarCounts({ notes: 3, events: 1, lines: 6, totalNotes: 13, totalEvents: 1 });
    assert.equal(lineCardNoteCount(doc.chart, doc.chart.judgeLineList[0], 0), 3);

    session.commitChart(
      "add shader",
      replaceShaderEvents(session.chart, 0, [makeShaderEvent(0, "rain")]),
    );
    assert.equal(shaderEvents(session.chart, 0).length, 1);
    session.addLine();
    session.commitLineChart("delete line 5", deleteLine(session.chart, 5), 0);
    presenter.render(session, "00:03");
    assertStatusBarCounts({ notes: 3, events: 2, lines: 6, totalNotes: 11, totalEvents: 7 });

    assert.equal(session.travel("undo") && session.travel("undo") && session.travel("undo"), true);
    assert.equal(shaderEvents(session.chart, 0).length, 0);
    assert.equal(Object.hasOwn(doc.chart, "effects"), false);
    assert.equal(session.travel("redo"), true);
    assert.equal(shaderEvents(session.chart, 0).length, 1);

    await doc.ensureLine(1);
    await doc.ensureLine(2);
    await doc.ensureLine(3);
    assert.equal(isPlaceholderLine(doc.chart.judgeLineList[1]), true);
    assert.equal(lineCardNoteCount(doc.chart, doc.chart.judgeLineList[1], 1), 2);
    presenter.render(session, "00:04");
    assertStatusBarCounts({ notes: 3, events: 2, lines: 6, totalNotes: 13, totalEvents: 2 });
  });
});

test("T4-S3: importing corrupted third-party RPE chart -> library, statusbar, LineCard, preview, timeline, validation & export", async () => {
  const extractMeta = await requireContractExport(CHART_META_SPEC, "extractMeta", "function");
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const noisyLines = [
    makeLineWithNotes("Messy0", [
      makeNote(1, [2, 0, 1], [0, 1, 2], { visibleTime: 0 }),
      makeNote(3, [4, 0, 1], [1000000, 0, 1], { visibleTime: 0 }),
      makeNote(2, [6, 0, 1], [3, 0, 1], { visibleTime: 0 }),
      makeNote(2, [8, 0, 1], [8, 0, 1], { visibleTime: 0 }),
      makeNote(1, [10, 0, 1], [10, 0, 1], { isFake: "0", visibleTime: 0 }),
      makeNote(1, [12, 0, 1], [12, 0, 1], { isFake: "1", visibleTime: 0 }),
    ]),
    makeNoiseLineWithResidualNotes(
      "normal",
      [makeNote(1, [2, 0, 1], [2, 0, 1], { visibleTime: 0 })],
      "ResidualV2Noise",
    ),
    makeLineWithNotes("LegacyV1", [makeNote(4, [14, 0, 1], [1, 0, 1], { visibleTime: 0 })], {
      _reduxNoiseLine: structuredClone(LEGACY_V1_NOISE_SETTINGS),
    }),
    makeLineWithNotes("MalformedV2", [makeNote(1, [16, 0, 1], [16, 0, 1], { visibleTime: 0 })], {
      _reduxNoiseLine: { version: 2, invert: false, bottomLeft: [-0.5, -0.5] },
    }),
  ];
  const chart = makeSimpleChart(noisyLines, 120, { META: { numOfNotes: 777 } });
  const beforeJson = JSON.stringify(chart);
  const tempo = makeTempo();
  const oracle = expectedPlayableOracle(chart, tempo);

  assert.equal(extractMeta(chart).noteCount, 9);
  assert.equal(
    noisyLines.reduce((sum, line, idx) => sum + lineCardNoteCount(chart, line, idx), 0),
    9,
  );
  await withStatusBarPresenter(async (presenter) => {
    presenter.render(new EditorSession(chart), "00:01");
    assertStatusBarCounts({ notes: 6, events: 5, lines: 4, totalNotes: 9, totalEvents: 18 });
  });

  withFakePreviewDom(() => {
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    assert.deepEqual(preview.completionTimes, oracle.completionTimes);
    assert.deepEqual(scoreAt(preview.completionTimes, 100), {
      combo: oracle.playableNotes.length,
      score: 1000000,
    });
  });
  assert.deepEqual(
    hitTimeline(chart, tempo).map((entry) => entry.time),
    oracle.hitTimes,
  );
  const densityOpts = { ...DEFAULT_NOTE_DENSITY_OPTIONS, caution: 1, includeFake: false };
  assert.equal(scanNoteDensity(chart, densityOpts).peak, 1);
  assert.equal(
    scanInvalidAndDensity(chart, true, densityOpts).issues.filter((i) => i.kind === "invalid-range")
      .length,
    2,
  );

  const { receiver, drawnHeads, drawnHolds } = makeMultiLineDrawingReceiver(chart, tempo, {
    bottomBeat: 0,
    topBeat: 20,
    targetLineIndices: [0],
  });
  const ctx = recordingContext();
  drawMultiLineNotes.call(receiver, ctx, 400, 800);
  assert.equal(drawnHeads.length, 4);
  assert.equal(drawnHolds.length, 2);
  assert.equal(countInvalidOverlays(ctx), 2);
  assert.equal(JSON.parse(serializeOfficialChart(chart).text).judgeLineList.length, 3);
  assert.equal(
    serializePecChart(chart).warnings.some((w) => /noise line/i.test(w)),
    true,
  );
  assert.equal(JSON.stringify(chart), beforeJson);
});

test("T4-S4: charter authoring & repairing reversed Hold synchronizes preview, audio, issues, simultaneous, and LineCard", () => {
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const chart = makeSimpleChart([
    makeLineWithNotes("Lead", [makeNote(2, [8, 0, 1], [4, 0, 1])]),
    makeLineWithNotes("Partner", [makeNote(1, [8, 0, 1])]),
  ]);
  const tempo = makeTempo();
  const session = new EditorSession(chart);
  const scene = new SceneRuntime();
  const compCache = new CompletionTimesCache();
  const simCache = new SimultaneousNotesCache();

  scene.compile(session.chart, tempo);
  assert.deepEqual(
    compCache.update(
      scene.lines,
      session.chart.judgeLineList.map((l) => l.notes),
      tempo,
    ),
    [4],
  );
  assert.equal(hitTimeline(session.chart, tempo).length, 1);
  assert.equal(simCache.update(session.chart, tempo).size, 0);
  assert.equal(scanInvalidAndDensity(session.chart).issues.length, 1);

  const beforeDraw = makeMultiLineDrawingReceiver(session.chart, tempo, {
    bottomBeat: 0,
    topBeat: 12,
  });
  const beforeCtx = recordingContext();
  drawMultiLineNotes.call(beforeDraw.receiver, beforeCtx, 400, 800);
  assert.equal(countInvalidOverlays(beforeCtx), 1);

  const repairedLines = session.chart.judgeLineList.map((line, idx) =>
    idx === 0
      ? { ...line, notes: [{ ...line.notes[0], startTime: [4, 0, 1], endTime: [8, 0, 1] }] }
      : line,
  );
  session.commitChart("fix hold range", { ...session.chart, judgeLineList: repairedLines });
  scene.compile(session.chart, tempo);
  assert.deepEqual(
    compCache.update(
      scene.lines,
      session.chart.judgeLineList.map((l) => l.notes),
      tempo,
    ),
    [4, 4],
  );
  assert.deepEqual(
    hitTimeline(session.chart, tempo).map((entry) => entry.time),
    [2, 4],
  );
  assert.ok(recentHits(scene.lines[0], 2.5, 2.0).length >= 1);
  assert.equal(scanInvalidAndDensity(session.chart).issues.length, 0);
  assert.equal(lineCardNoteCount(session.chart, session.chart.judgeLineList[0], 0), 1);
});

test("T4-S5: shader artist workflow with root effects, META.effects, paintEvents, line insert/delete, undo & cache stability", async () => {
  const rootShaderEventCounts = requireExport(shaderEventsMod, "rootShaderEventCounts", "function");
  await withStatusBarPresenter(async (presenter) => {
    const lines = [
      makeZeroEventLine("S0", [], { extended: { paintEvents: [makeShaderEvent(0, "chromatic")] } }),
      makeZeroEventLine("S1", []),
      makeZeroEventLine("S2", []),
    ];
    const baseChart = makeSimpleChart(lines, 120, {
      shaderEvents: [makeShaderEvent(1, "blur")],
      META: { effects: [makeShaderEvent(2, "vignette")] },
    });
    const doc = createPagedDocument(baseChart);
    const session = EditorSession.fromDocument(doc);
    await doc.ensureLine(0);

    presenter.render(session, "00:01");
    assertStatusBarCounts({ notes: 0, events: 1, lines: 3, totalNotes: 0, totalEvents: 3 });
    const refBefore = shaderEvents(session.chart, 1);
    assert.strictEqual(shaderEvents(session.chart, 1), refBefore);

    session.commitChart(
      "add root shader",
      replaceShaderEvents(session.chart, 0, [
        makeShaderEvent(0, "rain"),
        makeShaderEvent(0, "glitch"),
      ]),
    );
    assert.equal(shaderEvents(session.chart, 0).length, 2);
    assert.equal(rootShaderEventCounts(session.chart).get(0), 2);
    presenter.render(session, "00:02");
    assertStatusBarCounts({ notes: 0, events: 2, lines: 3, totalNotes: 0, totalEvents: 4 });

    session.addLine();
    assert.equal(doc.lineCount, 4);
    assert.equal(doc.header.lineCount, 4);
    session.commitLineChart("delete S1", deleteLine(session.chart, 1), 0);
    assert.equal(doc.lineCount, 3);
    assert.equal(doc.header.lineCount, 3);
    presenter.render(session, "00:03");
    assertStatusBarCounts({ notes: 0, events: 2, lines: 3, totalNotes: 0, totalEvents: 8 });

    assert.equal(session.travel("undo") && session.travel("undo") && session.travel("undo"), true);
    assert.equal(Object.hasOwn(doc.chart, "effects"), false);
    assert.equal(shaderEvents(session.chart, 0).length, 1);
    presenter.render(session, "00:04");
    assertStatusBarCounts({ notes: 0, events: 1, lines: 3, totalNotes: 0, totalEvents: 3 });
  });
});

test("T4-S6: noise-line conversion mid-playback immediately purges active hit effects, combo, simultaneous partner, audio & export", () => {
  const line0 = makeLineWithNotes("Hero", [makeNote(1, [2, 0, 1])]);
  const line1 = makeLineWithNotes("Partner", [makeNote(1, [2, 0, 1])]);
  const chart = makeSimpleChart([line0, line1]);
  const tempo = makeTempo();
  const scene = new SceneRuntime();
  const compCache = new CompletionTimesCache();
  const simCache = new SimultaneousNotesCache();
  scene.compile(chart, tempo);

  const soloScene = new SceneRuntime();
  soloScene.compile(makeSimpleChart([line0]), tempo);
  const hitFx = makeHitEffectSurfaceAndFrame(soloScene, { hitFxDuration: 0.4 });
  assert.equal(drawHitEffects(hitFx.surface, hitFx.makeFrame(1.05, 10.0)), true);
  assert.equal(compCache.update(scene.lines, [line0.notes, line1.notes], tempo).length, 2);
  assert.equal(simCache.update(chart, tempo).size, 2);
  assert.equal(hitTimeline(chart, tempo).length, 2);
  assert.equal(JSON.parse(serializeOfficialChart(chart).text).judgeLineList.length, 2);

  const line0Normal = { ...line0, _reduxNoiseLine: makeValidV2NoiseSettings(false) };
  const noiseChart = { ...chart, judgeLineList: [line0Normal, line1] };
  scene.compile(noiseChart, tempo);
  soloScene.compile(makeSimpleChart([line0Normal]), tempo);
  assert.equal(drawHitEffects(hitFx.surface, hitFx.makeFrame(1.1, 10.1)), false);
  assert.equal(compCache.update(scene.lines, [line0Normal.notes, line1.notes], tempo).length, 1);
  assert.equal(simCache.update(noiseChart, tempo).size, 0);
  assert.equal(hitTimeline(noiseChart, tempo).length, 1);
  assert.equal(JSON.parse(serializeOfficialChart(noiseChart).text).judgeLineList.length, 1);

  const line0Inverted = { ...line0, _reduxNoiseLine: makeValidV2NoiseSettings(true) };
  scene.compile({ ...chart, judgeLineList: [line0Inverted, line1] }, tempo);
  assert.equal(compCache.update(scene.lines, [line0Inverted.notes, line1.notes], tempo).length, 1);

  scene.compile(chart, tempo);
  assert.equal(compCache.update(scene.lines, [line0.notes, line1.notes], tempo).length, 2);
  assert.equal(simCache.update(chart, tempo).size, 2);
  assert.equal(hitTimeline(chart, tempo).length, 2);
  assert.equal(JSON.parse(serializeOfficialChart(chart).text).judgeLineList.length, 2);
});

test("T4-S7: heavy paged chart (>6,000 objects + 25 lines + zOrder above notes + father transform) batch catchup while paused", async () => {
  await withFakePreviewDom(async () => {
    const allIndices = indexRange(25);
    const alphaTrack = indexRange(400).map((eIdx) =>
      createEvent(255, 255, [eIdx, 0, 1], [eIdx + 1, 0, 1]),
    );
    const lines = allIndices.map((idx) => {
      const line = makeLineWithNotes(
        `Heavy ${idx}`,
        indexRange(160).map((nIdx) => makeNote(1, 1 + nIdx * 0.25 + idx * 0.01)),
      );
      line.eventLayers[0].alphaEvents = alphaTrack.map((ev) => ({ ...ev }));
      return line;
    });
    const doc = createPagedDocument(makeSimpleChart(lines));
    await doc.ensureLines(allIndices);
    const tempo = makeTempo();
    const preview = createConfiguredPreview();
    preview.draw(doc.chart, tempo, 0, 0, new Map(), { documentRevision: doc.contentRevision });
    assert.equal(preview.completionTimes.length, 4000);

    // 25 lines x (160 notes + 404 events = 564 objects) = 14,100 objects (>6,000) & 4,025 notes (<=5,000):
    // maxObjects caps each slice at 10 lines (<12), so catchup takes 3 frames with zero deferHeavyFrame leak.
    for (const idx of allIndices) {
      const current = doc.chart.judgeLineList[idx];
      let updated = {
        ...current,
        notes: [makeNote(1, 0.5 + idx * 0.01), ...current.notes.slice(1), makeNote(1, 100 + idx)],
      };
      if (idx === 0) {
        updated = { ...withMoveX(updated, 320), zOrder: 2000 };
      } else if (idx === 24) {
        updated = { ...updated, father: 0 };
      }
      doc.replaceLine(idx, updated);
    }

    const harness = createPausedFrameHarness({
      chart: doc.chart,
      tempo,
      preview,
      sessionRevision: doc.contentRevision,
      changedLineIndexes: allIndices,
    });

    let frames = 0;
    let firstFrameDeferred = false;
    do {
      frames += 1;
      harness.runFrame(frames * 16);
      if (frames === 1) {
        firstFrameDeferred = preview.scene.hasDeferredCompile;
      }
    } while (harness.state.dirty && frames < 15);

    assert.equal(firstFrameDeferred, true);
    assert.ok(frames >= 3 && frames < 15, `expected bounded multi-frame catchup, got ${frames}`);
    assert.equal(preview.scene.hasDeferredCompile, false);
    assert.equal(harness.state.dirty, false);
    const paintedAtStop = harness.state.paintedFrames;
    harness.runFrame((frames + 1) * 16);
    assert.equal(harness.state.paintedFrames, paintedAtStop);

    assert.equal(preview.completionTimes.length, 4025);
    assert.deepEqual(
      preview.completionTimes,
      expectedPlayableOracle(doc.chart, tempo).completionTimes,
    );
    assert.equal(preview.scene.sample(1)[24].x, 320);
    assertLinePassAfterNotes(preview.passes, 0);
  });
});

test("T4-S8: full browser library round-trip workflow (metadata-only import -> populate -> paged open -> evict -> edit -> re-scan)", async () => {
  const extractMeta = await requireContractExport(CHART_META_SPEC, "extractMeta", "function");
  const lineCardNoteCount = requireExport(lineTreeModelMod, "lineCardNoteCount", "function");
  const minimal = {
    META: {
      charter: "LibraryAuthor",
      composer: "Synth",
      level: "IN Lv.14",
      background: "art.png",
      song: "bgm.ogg",
      numOfNotes: 12,
    },
    judgeLineList: [],
  };
  assert.equal(extractMeta(minimal).noteCount, 12);

  const fullChart = makeSimpleChart(
    [
      makeZeroEventLine("L0", [makeNote(1, 1), makeNote(2, 2, 4)]),
      makeZeroEventLine("L1", [
        makeNote(2, 5, 7),
        makeNote(1, 8, 8, { isFake: 1 }),
        makeNote(4, 9),
      ]),
      makeZeroEventLine("L2", [makeNote(3, 10), makeNote(2, 11, 13)]),
    ],
    120,
    { META: minimal.META },
  );
  const doc = createPagedDocument(fullChart, { maxCachedLines: 1 });
  const session = EditorSession.fromDocument(doc);
  await doc.ensureLine(0);
  await doc.ensureLine(1);
  assert.equal(isPlaceholderLine(doc.chart.judgeLineList[0]), true);
  await doc.ensureLine(0);
  session.insertNotes([makeNote(2, [15, 0, 1], [17, 0, 1]), makeNote(1, [18, 0, 1])]);

  const reScanned = extractMeta(await doc.materializeAll());
  assert.equal(reScanned.noteCount, 9);
  assert.equal(reScanned.charter, "LibraryAuthor");
  await withStatusBarPresenter(async (presenter) => {
    presenter.render(session, "00:05");
    assertStatusBarCounts({ notes: 4, events: 0, lines: 3, totalNotes: 9, totalEvents: 0 });
  });
  assert.equal(
    doc.chart.judgeLineList.reduce(
      (sum, line, idx) => sum + lineCardNoteCount(doc.chart, line, idx),
      0,
    ),
    9,
  );
});

test("T4-S9: rapid multi-line extendNotes note-placement burst interleaved with event-only edits under 12-line budget", () => {
  withFakePreviewDom(() => {
    const { chart: initialChart, tempo } = makeMultiLineBatchChart(16, 1);
    const preview = createConfiguredPreview();
    preview.draw(initialChart, tempo, 0, 0);
    assert.equal(preview.completionTimes.length, 16);

    let currentChart = initialChart;
    const allIndices = indexRange(16);
    const line15InitialNotes = currentChart.judgeLineList[15].notes;
    for (let burst = 0; burst < 3; burst += 1) {
      const { nextChart } = appendNoteToLines(currentChart, indexRange(15), 30 + burst * 10);
      nextChart.judgeLineList[15] = withMoveX(nextChart.judgeLineList[15], (burst + 1) * 50);
      currentChart = nextChart;
      let frames = 0;
      do {
        preview.draw(currentChart, tempo, 0, 0, new Map(), { changedLineIndexes: allIndices });
        frames += 1;
      } while (preview.scene.hasDeferredCompile && frames < 10);
      assert.equal(preview.scene.hasDeferredCompile, false, `burst ${burst}`);
      assert.equal(preview.completionTimes.length, 16 + (burst + 1) * 15, `burst ${burst}`);
    }
    assert.strictEqual(currentChart.judgeLineList[15].notes, line15InitialNotes);
    assert.equal(preview.completionTimes.length, 61);
    assert.deepEqual(scoreAt(preview.completionTimes, 999), { combo: 61, score: 1000000 });
  });
});
