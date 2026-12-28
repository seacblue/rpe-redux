/**
 * Regression coverage for preview hit-effect identity validation across note
 * deletions and index shifts, cursor invalidation on same-length sorted
 * mutations, and simultaneous Tap + Hold key isolation.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { recentHitsInto } from "../../../frontend/screens/editor/workspace/preview/drawing/hitEffects.ts";
import { drawHitEffects } from "../../../frontend/screens/editor/workspace/preview/drawing/previewHitEffects.ts";

/** Create a pure-Node hit-effect rendering helper backed by one SceneRuntime. */
function createHitEffectRunner(scene, overrides = {}) {
  const surface = {
    skin: { particleFrameCount: 8, hitFxDuration: 0.4, tinted: () => ({}) },
    noteSize: 1,
    hitEffectScale: 1,
    effectsSince: 0,
    hitEffectEpoch: 0,
    showHitParticles: false,
    defaultParticleColor: [255, 255, 255],
    hitStateCache: new Map(),
    ...overrides,
  };
  const render = (seconds, effectTime) => {
    const pictures = [];
    const active = drawHitEffects(surface, {
      context: { drawImage: (...args) => pictures.push(args), fillRect() {} },
      scene,
      order: scene.order,
      seconds,
      effectTime,
      width: 200,
      height: 200,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
    });
    return { active, pictures: pictures.length };
  };
  return { surface, render };
}

test("drawHitEffects evicts deleted notes and preserves live notes across index shifts (with IDs)", () => {
  const chart = createChart();
  const tempo = new TempoMap(chart.BPMList);
  const hitAt = tempo.seconds(2);

  // Repro A6a: deleting active noteA while trailing noteB slides into index 0 evicts noteA.
  const noteA = { ...createNote(1, 2, 0), id: "note-A" };
  const noteB = { ...createNote(1, 10, 0), id: "note-B" };
  chart.judgeLineList[0].notes = [noteA, noteB];
  const sceneA = new SceneRuntime();
  sceneA.compile(chart, tempo);
  const runnerA = createHitEffectRunner(sceneA);

  assert.deepEqual(runnerA.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });
  sceneA.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [noteB] }] },
    tempo,
  );
  assert.deepEqual(
    runnerA.render(hitAt + 0.1, 10.05),
    { active: false, pictures: 0 },
    "deleted active noteA must not survive when trailing noteB slides into index 0",
  );

  // Repro A6b: prepending fake note (both later beat 10 and earlier beat 0.5) preserves live noteA once.
  for (const fakeBeat of [10, 0.5]) {
    const sceneB = new SceneRuntime();
    const liveA = { ...createNote(1, 2, 0), id: "note-A" };
    sceneB.compile(
      { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [liveA] }] },
      tempo,
    );
    const runnerB = createHitEffectRunner(sceneB);
    assert.deepEqual(runnerB.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });

    const fakeX = { ...createNote(1, fakeBeat, 0), id: "fake-X", isFake: 1 };
    sceneB.compile(
      { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [fakeX, liveA] }] },
      tempo,
    );
    assert.deepEqual(
      runnerB.render(hitAt + 0.1, 10.05),
      { active: true, pictures: 1 },
      `prepending fake note at beat ${fakeBeat} preserves live noteA without eviction or duplication`,
    );
  }

  // Repro A6c: deleting note0 while marking active noteA fake shifts note2 into noteIndex 1 -> evicts noteA.
  const note0 = { ...createNote(1, 0.5, 0), id: "note-0" };
  const activeA = { ...createNote(1, 2, 0), id: "note-A" };
  const note2 = { ...createNote(1, 10, 0), id: "note-2" };
  const sceneC = new SceneRuntime();
  sceneC.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [note0, activeA, note2] }] },
    tempo,
  );
  const runnerC = createHitEffectRunner(sceneC, { effectsSince: tempo.seconds(1) });
  assert.deepEqual(runnerC.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });

  sceneC.compile(
    {
      ...chart,
      judgeLineList: [{ ...chart.judgeLineList[0], notes: [{ ...activeA, isFake: 1 }, note2] }],
    },
    tempo,
  );
  assert.deepEqual(
    runnerC.render(hitAt + 0.1, 10.05),
    { active: false, pictures: 0 },
    "now-fake noteA is evicted even when normal note2 slides into its former slot",
  );
});

test("drawHitEffects handles ID-less deletions, prepends, shifted fake edits, and immutable non-fake rebuilds", () => {
  const chart = createChart();
  const tempo = new TempoMap(chart.BPMList);
  const hitAt = tempo.seconds(2);

  // ID-less A6a: delete noteA while noteB slides into index 0.
  const noteA = createNote(1, 2, 0);
  const noteB = createNote(1, 10, 0);
  const sceneA = new SceneRuntime();
  sceneA.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [noteA, noteB] }] },
    tempo,
  );
  const runnerA = createHitEffectRunner(sceneA);
  assert.deepEqual(runnerA.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });
  sceneA.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [noteB] }] },
    tempo,
  );
  assert.deepEqual(runnerA.render(hitAt + 0.1, 10.05), { active: false, pictures: 0 });

  // ID-less A6b: prepend fake note at beat 0.5 before live noteA (same object ref).
  const sceneB = new SceneRuntime();
  const liveA = createNote(1, 2, 0);
  sceneB.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [liveA] }] },
    tempo,
  );
  const runnerB = createHitEffectRunner(sceneB);
  assert.deepEqual(runnerB.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });
  sceneB.compile(
    {
      ...chart,
      judgeLineList: [
        { ...chart.judgeLineList[0], notes: [{ ...createNote(1, 0.5, 0), isFake: 1 }, liveA] },
      ],
    },
    tempo,
  );
  assert.deepEqual(runnerB.render(hitAt + 0.1, 10.05), { active: true, pictures: 1 });

  // ID-less A6c: delete note0 and mark noteA fake while note2 slides into slot 1.
  const sceneC = new SceneRuntime();
  const note0 = createNote(1, 0.5, 0);
  const activeA = createNote(1, 2, 0);
  const note2 = createNote(1, 10, 0);
  sceneC.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [note0, activeA, note2] }] },
    tempo,
  );
  const runnerC = createHitEffectRunner(sceneC, { effectsSince: tempo.seconds(1) });
  assert.deepEqual(runnerC.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });
  sceneC.compile(
    {
      ...chart,
      judgeLineList: [{ ...chart.judgeLineList[0], notes: [{ ...activeA, isFake: 1 }, note2] }],
    },
    tempo,
  );
  assert.deepEqual(runnerC.render(hitAt + 0.1, 10.05), { active: false, pictures: 0 });

  // ID-less immutable non-fake rebuild at the same slot keeps animating.
  const sceneD = new SceneRuntime();
  const baseTap = createNote(1, 2, 0);
  sceneD.compile(
    { ...chart, judgeLineList: [{ ...chart.judgeLineList[0], notes: [baseTap] }] },
    tempo,
  );
  const runnerD = createHitEffectRunner(sceneD);
  assert.deepEqual(runnerD.render(hitAt + 0.05, 10.0), { active: true, pictures: 1 });
  sceneD.compile(
    {
      ...chart,
      judgeLineList: [{ ...chart.judgeLineList[0], notes: [{ ...baseTap, positionX: 120 }] }],
    },
    tempo,
  );
  assert.deepEqual(runnerD.render(hitAt + 0.1, 10.05), { active: true, pictures: 1 });
});

test("recentHitsInto cursor invalidates on same-length in-place sorted hitTimes mutations", () => {
  const makeEntry = (start) => ({ start, end: start, note: { type: 1, isFake: 0 } });
  const buf = [];

  // Repro B2: same-length sorted shift must emit live 2.0 and never future 2.6.
  const e0 = makeEntry(1.0);
  const e1 = makeEntry(2.0);
  const e2 = makeEntry(3.0);
  const shiftRuntime = {
    hitTimes: [e0, e1, e2],
    holdIndex: { size: 0, query: () => [] },
    holdHitRate: 1,
  };
  assert.equal(recentHitsInto(shiftRuntime, 2.2, 0, buf, 0.6), 1);
  assert.equal(buf[0].entry, e1);

  const eNew = makeEntry(2.6);
  shiftRuntime.hitTimes.splice(0, 1);
  shiftRuntime.hitTimes.splice(1, 0, eNew);
  assert.equal(recentHitsInto(shiftRuntime, 2.3, 0, buf, 0.6), 1);
  assert.equal(buf[0].entry, e1, "emits live e1(2.0), never future eNew(2.6)");

  // Single-element same-length sorted replacement must not miss the new entry at index 0.
  const replaceRuntime = {
    hitTimes: [makeEntry(1.0), makeEntry(3.0)],
    holdIndex: { size: 0, query: () => [] },
    holdHitRate: 1,
  };
  assert.equal(recentHitsInto(replaceRuntime, 2.0, 0, buf, 0.5), 0);
  const replaced = makeEntry(2.2);
  replaceRuntime.hitTimes[0] = replaced;
  assert.equal(recentHitsInto(replaceRuntime, 2.5, 0, buf, 0.5), 1);
  assert.equal(buf[0].entry, replaced);
});

test("simultaneous Tap and Hold on the same beat do not collide or evict each other", () => {
  for (const withIds of [false, true]) {
    const chart = createChart();
    const tap = withIds ? { ...createNote(1, 2, -200), id: "tap-0" } : createNote(1, 2, -200);
    const hold = withIds ? { ...createNote(2, 2, 200, 6), id: "hold-0" } : createNote(2, 2, 200, 6);
    chart.judgeLineList[0].notes = [tap, hold];
    const tempo = new TempoMap(chart.BPMList);
    const scene = new SceneRuntime();
    scene.compile(chart, tempo);
    const hitAt = tempo.seconds(2);
    const runner = createHitEffectRunner(scene);

    assert.deepEqual(
      runner.render(hitAt + 0.05, 10.0),
      { active: true, pictures: 2 },
      `same-beat Tap + Hold (withIds=${withIds}) draw both effects without seed=0 collision`,
    );

    // Making ONLY the Tap fake mid-flight evicts the Tap while Hold pulse 0 keeps animating.
    scene.compile(
      {
        ...chart,
        judgeLineList: [{ ...chart.judgeLineList[0], notes: [{ ...tap, isFake: 1 }, hold] }],
      },
      tempo,
    );
    assert.deepEqual(
      runner.render(hitAt + 0.08, 10.03),
      { active: true, pictures: 1 },
      `evicting Tap (withIds=${withIds}) leaves simultaneous Hold pulse 0 active`,
    );
  }
});
