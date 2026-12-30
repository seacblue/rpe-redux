/* eslint-disable max-lines -- end-to-end security, policy, lock, preview, and native blockArea script compiler verification. */
/**
 * Security and functional contract suite for native `op: "blockArea"` scripts,
 * built-in noise templates, AI editing policy enforcement across every write
 * primitive, collaboration lock checks in `commitRun`, and preview/snapshot bounds.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  aiTransactionIssues,
  captureAiTransactionPolicySnapshot,
} from "../../../core/edit/aiEditingPolicy.ts";
import { findCollaborationLockConflicts } from "../../../core/collaboration/lockCheck.ts";
import { defaultCloneParameters } from "../../../core/edit/multiEdit/parameters.ts";
import { createDefaultBlockArea } from "../../../core/global/chart/noise/blockAreaFactory.ts";
import {
  clearBlockAreaSelection,
  selectBlockArea,
} from "../../../core/edit/noise/blockAreaSelection.ts";
import { bindSelectionSession } from "../../../core/edit/selection/sessionBinding.ts";
import { registerSessionLockChecker } from "../../../core/edit/session/collaborationLockSeam.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { isUnitSizeNoiseArea } from "../../../core/global/chart/noise/blockArea.ts";
import { beatValue } from "../../../core/global/chart/timing/beat.ts";
import { NOISE_LINE_FIELD } from "../../../core/global/chart/noise/noiseLineSettings.ts";
import {
  compileProgram,
  commitRun,
  requiredProgramCapabilities,
  runTypedProgram,
  runTypedProgramAsync,
  summarizeRuntimePlan,
} from "../../../core/scripts/compiler/index.ts";
import {
  defaultValues,
  resolveParameterValues,
  validateParameterValues,
} from "../../../core/scripts/parameters.ts";
import {
  computeExtensionScriptChartDiff,
  previewScript,
} from "../../../core/scripts/scriptPreview.ts";
import { parameterType } from "../../../core/scripts/scriptRegistry.ts";
import {
  NOISE_BAKE_FROM_LINE_TEMPLATE,
  NOISE_BEAT_PULSE_SCALE_TEMPLATE,
  NOISE_BEAT_STROBE_TEMPLATE,
  NOISE_SPOTLIGHT_INVERT_TEMPLATE,
  NOISE_SWEEP_TRANSITION_TEMPLATE,
} from "../../../core/scripts/scriptTemplates.ts";
import { programFromSteps, stepsFromProgram } from "../../../core/scripts/stepProgram.ts";
import { validateStepProgram } from "../../../core/scripts/steps.ts";

/** Build a test chart with two judge lines, variable BPM, notes, events, and optional block areas. */
function createNoiseScriptFixture({ includeBlockAreas = true, variableBpm = false } = {}) {
  const chart = createChart();
  chart.META.name = "Noise Script Security Fixture";
  chart.BPMList = variableBpm
    ? [
        { bpm: 120, startTime: [0, 0, 1] },
        { bpm: 240, startTime: [4, 0, 1] },
      ]
    : [{ bpm: 120, startTime: [0, 0, 1] }];

  const line0 = chart.judgeLineList[0];
  line0.Name = "Main";
  line0.eventLayers = [
    {
      moveXEvents: [createEvent(-200, 200, [0, 0, 1], [8, 0, 1])],
      moveYEvents: [createEvent(-100, 150, [0, 0, 1], [8, 0, 1])],
      rotateEvents: [createEvent(0, 90, [0, 0, 1], [8, 0, 1])],
      alphaEvents: [createEvent(255, 255, [0, 0, 1], [8, 0, 1])],
      speedEvents: [createEvent(10, 10, [0, 0, 1], [8, 0, 1])],
    },
  ];
  line0.notes = [createNote(1, [0, 0, 1], -100), createNote(1, [2, 0, 1], 100)];
  line0.numOfNotes = 2;

  const line1 = createLine("Child");
  line1.father = 0;
  line1.eventLayers = [
    {
      moveXEvents: [createEvent(40, 40, [0, 0, 1], [8, 0, 1])],
      moveYEvents: [createEvent(20, 20, [0, 0, 1], [8, 0, 1])],
      rotateEvents: [createEvent(15, 45, [0, 0, 1], [8, 0, 1])],
      alphaEvents: [createEvent(255, 255, [0, 0, 1], [8, 0, 1])],
      speedEvents: [createEvent(10, 10, [0, 0, 1], [8, 0, 1])],
    },
  ];
  chart.judgeLineList.push(line1);

  if (includeBlockAreas) {
    const regular = createDefaultBlockArea({
      name: "Stage Window",
      centerX: 0,
      centerY: 0,
      width: 400,
      height: 300,
      color: [255, 255, 255],
      appearTime: [0, 0, 1],
      disappearTime: [16, 0, 1],
    });
    regular.activeIntervals = [{ startTime: [1, 0, 1], endTime: [3, 0, 1], readyFlash: 0.5 }];
    regular.scaleXEvents = [createEvent(1, 2, [0, 0, 1], [8, 0, 1])];
    regular.scaleYEvents = [createEvent(1, 1, [0, 0, 1], [8, 0, 1])];

    const unitBox = createDefaultBlockArea({
      name: "Unit Box",
      centerX: 0,
      centerY: 0,
      width: 1,
      height: 1,
      color: [255, 255, 255],
      appearTime: [0, 0, 1],
      disappearTime: [16, 0, 1],
    });
    unitBox.activeIntervals = [{ startTime: [0, 0, 1], endTime: [4, 0, 1], readyFlash: 0.5 }];
    unitBox.scaleXEvents = [createEvent(300, 300, [0, 0, 1], [8, 0, 1])];
    unitBox.scaleYEvents = [createEvent(300, 300, [0, 0, 1], [8, 0, 1])];

    chart.blockAreaList = [regular, unitBox];
  }

  normalizeChartObjectIds(chart);
  return chart;
}

/** Build a minimal compile environment with optional parameter types. */
function buildCompileEnv(parameters) {
  const paramMap = new Map();
  if (parameters) {
    for (const [key, def] of Object.entries(parameters.parameters)) {
      paramMap.set(key, parameterType(def));
    }
  }
  return {
    declarations: { properties: [], methods: [] },
    parameters: paramMap,
  };
}

/** Compile and run a step program synchronously with optional parameters and AI policy. */
function executeSteps(session, steps, { parameters, params, aiPolicy } = {}) {
  const validationError = validateStepProgram(steps);
  assert.equal(validationError, null, `Unexpected step validation error: ${validationError ?? ""}`);
  const converted = programFromSteps(steps);
  const environment = buildCompileEnv(parameters);
  const compiled = compileProgram(
    { name: "test", source: converted.source, statements: converted.statements },
    environment,
  );
  assert.equal(
    compiled.canExecute,
    true,
    `Expected clean compile, got diagnostics: ${JSON.stringify(compiled.diagnostics)}`,
  );
  return runTypedProgram(session, compiled.typedProgram, {
    params: params ?? {},
    ...(aiPolicy ? { aiPolicy } : {}),
  });
}

/** Build an AI policy snapshot with explicit feature flags and deletion switch. */
function makeAiPolicy({ extendedEvents = true, allowLineDeletion = true, noteSpeed = true } = {}) {
  const base = captureAiTransactionPolicySnapshot();
  return captureAiTransactionPolicySnapshot({
    allowedFeatures: {
      ...base.allowedFeatures,
      extendedEvents,
      noteSpeed,
    },
    allowLineDeletion,
  });
}

test("op: blockArea covers all 5 actions, chart.blockAreas reads, variable-BPM readyFlashBeats, fromLine bake, and step round-trip", () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: true, variableBpm: true });
  const session = new EditorSession(chart);

  const steps = [
    // Read existing blockAreas metadata strongly typed
    {
      op: "define",
      name: "firstIsUnit",
      value: {
        kind: "member",
        receiver: {
          kind: "index",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "blockAreas" },
          index: 0,
        },
        name: "isUnitSize",
      },
    },
    {
      op: "define",
      name: "secondIsUnit",
      value: {
        kind: "member",
        receiver: {
          kind: "index",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "blockAreas" },
          index: 1,
        },
        name: "isUnitSize",
      },
    },
    // 1. create native block area
    {
      op: "blockArea",
      action: "create",
      fields: [
        { field: "Name", value: "Script Native" },
        { field: "width", value: 320 },
        { field: "height", value: 180 },
        { field: "isInvert", value: true },
        { field: "color", value: "#12abef" },
      ],
      as: "createdId",
    },
    // 2. update by id
    {
      op: "blockArea",
      action: "update",
      target: { kind: "variable", name: "createdId" },
      fields: [
        { field: "Name", value: "Script Native Renamed" },
        { field: "centerX", value: 120 },
      ],
    },
    // 3. addInterval with readyFlashBeats across BPM boundary (4..6 at 240 BPM, 1 beat before beat 4 is 0.5s at 120 BPM)
    {
      op: "blockArea",
      action: "addInterval",
      target: { kind: "variable", name: "createdId" },
      startTime: [4, 0, 1],
      endTime: [6, 0, 1],
      readyFlashBeats: [1, 0, 1],
    },
    // 4. setEvents replaceRange clips existing scaleXEvents on #0 across [2, 5] preserving split easing and fresh id
    {
      op: "blockArea",
      action: "setEvents",
      target: 0,
      track: "scaleXEvents",
      mode: "replaceRange",
      startTime: [2, 0, 1],
      endTime: [5, 0, 1],
      startValue: 1.5,
      endValue: 1.5,
      easingType: 4,
    },
    // 5. create with fromLine bake from child judge line (index 1, with father=0)
    {
      op: "blockArea",
      action: "create",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      fields: [
        { field: "fromLine", value: 1 },
        { field: "width", value: 200 },
        { field: "height", value: 200 },
        { field: "sampleDivision", value: 8 },
        { field: "followRotation", value: true },
      ],
      as: "bakedId",
    },
    // 6. delete temporary unit box (#1)
    {
      op: "blockArea",
      action: "delete",
      target: 1,
    },
    // Emit notice proving unit-size reads worked
    {
      op: "if",
      condition: {
        source: "selection",
        kind: "notes",
        test: "count",
        operator: "greater",
        value: 0,
      },
      when: {
        kind: "binary",
        operator: "and",
        left: {
          kind: "unary",
          operator: "not",
          value: { kind: "variable", name: "firstIsUnit" },
        },
        right: { kind: "variable", name: "secondIsUnit" },
      },
      then: [{ op: "notice", message: "unit-check-ok" }],
      else: [{ op: "notice", message: "unit-check-fail" }],
    },
  ];

  // Round-trip Step -> AST -> Step and capability check (no new capabilities)
  const converted = programFromSteps(steps);
  const roundTripped = stepsFromProgram(converted);
  assert.ok(roundTripped, "Expected round-tripped step list");
  assert.equal(roundTripped.length, steps.length);
  assert.equal(roundTripped[2].op, "blockArea");
  assert.equal(roundTripped[2].action, "create");
  const compiledForCaps = compileProgram(
    { name: "caps", source: converted.source, statements: converted.statements },
    buildCompileEnv(),
  );
  assert.equal(compiledForCaps.canExecute, true);
  assert.deepEqual(
    requiredProgramCapabilities(compiledForCaps.typedProgram)
      .map((entry) => entry.capability)
      .sort(),
    ["chart.read", "chart.write", "ui.notice"],
  );

  const run = executeSteps(session, steps);
  assert.equal(run.ok, true, `Run failed: ${run.ok ? "" : run.reason}`);
  assert.deepEqual(run.plan.notices, ["unit-check-ok"]);

  const areas = run.plan.chart.blockAreaList ?? [];
  assert.equal(areas.length, 3);
  assert.equal(areas[0].Name, "Stage Window");
  assert.equal(areas[0].scaleXEvents.length, 3);
  // All 3 split/inserted events carry distinct non-empty ids
  const scaleIds = new Set(areas[0].scaleXEvents.map((ev) => ev.id));
  assert.equal(scaleIds.size, 3);

  const created = areas.find((a) => a.Name === "Script Native Renamed");
  assert.ok(created);
  assert.equal(created.isInvert, true);
  assert.equal(Object.hasOwn(created, "isSubtract"), false);
  assert.equal(created.color, "#12abef");
  assert.equal(created.bottomLeft.x, 120 - 160);
  assert.equal(created.topRight.x, 120 + 160);
  assert.equal(created.activeIntervals.length, 1);
  // 1 beat before beat 4 at 120 BPM = 0.5s
  assert.equal(created.activeIntervals[0].readyFlash, 0.5);

  const baked = areas.find((a) => a.Name.includes("Child"));
  assert.ok(baked);
  assert.equal(Object.hasOwn(baked, NOISE_LINE_FIELD), false);
  assert.ok((baked.moveXEvents?.length ?? 0) >= 1);
  assert.ok((baked.moveYEvents?.length ?? 0) >= 1);
  assert.ok((baked.rotateEvents?.length ?? 0) >= 1);
  assert.equal(baked.activeIntervals.length, 1);
  assert.equal(isUnitSizeNoiseArea(baked), false);
});

test("op: blockArea refuses forbidden legacy fields (isSubtract and _reduxNoiseLine)", () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: false });
  const session = new EditorSession(chart);

  const rejectSubtract = executeSteps(session, [
    {
      op: "blockArea",
      action: "create",
      fields: [{ field: "isSubtract", value: true }],
    },
  ]);
  assert.equal(rejectSubtract.ok, false);
  assert.match(rejectSubtract.reason, /isSubtract|isInvert/i);

  const rejectLegacyLine = executeSteps(session, [
    {
      op: "blockArea",
      action: "create",
      fields: [{ field: NOISE_LINE_FIELD, value: true }],
    },
  ]);
  assert.equal(rejectLegacyLine.ok, false);
  assert.match(rejectLegacyLine.reason, /_reduxNoiseLine|Unsupported/i);
});

test("all 5 built-in noise templates compile, preview, and execute cleanly end-to-end", async () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: true });
  const session = new EditorSession(chart);
  const unbindSession = bindSelectionSession(() => session);
  selectBlockArea(chart.blockAreaList[0].id);

  const templates = [
    {
      template: NOISE_BEAT_STROBE_TEMPLATE,
      overrides: { targetArea: "auto", pulseCount: 4, readyFlashBeats: 0.5 },
      verify(planChart) {
        assert.equal(planChart.blockAreaList[0].activeIntervals.length, 5);
      },
    },
    {
      template: NOISE_SPOTLIGHT_INVERT_TEMPLATE,
      overrides: { durationBeats: 4, windowSize: 360, introScale: 0.3, isInvert: true },
      verify(planChart) {
        const added = planChart.blockAreaList.find((a) => a.Name === "Spotlight Invert");
        assert.ok(added);
        assert.equal(added.isInvert, true);
        assert.equal(added.scaleXEvents.length, 1);
        assert.equal(added.scaleYEvents.length, 1);
      },
    },
    {
      template: NOISE_BEAT_PULSE_SCALE_TEMPLATE,
      overrides: { targetAreas: "#0, #1", pulseCount: 2, periodBeats: 1, peakScale: 1.5 },
      verify(planChart) {
        // #0 is 400x300 (baseScale = 1 -> peak = 1.5); #1 is 1x1 unit box (baseScale = 300 -> peak = 450)
        const area0Peak = planChart.blockAreaList[0].scaleXEvents.find(
          (ev) => ev.start === 1.5 && ev.end === 1,
        );
        const area1Peak = planChart.blockAreaList[1].scaleXEvents.find(
          (ev) => ev.start === 450 && ev.end === 300,
        );
        assert.ok(area0Peak, "Expected regular box to pulse around multiplicative scale 1.5 -> 1");
        assert.ok(area1Peak, "Expected 1x1 unit box to pulse around pixel scale 450 -> 300");
      },
    },
    {
      template: NOISE_SWEEP_TRANSITION_TEMPLATE,
      overrides: { style: "gates", durationBeats: 2, angleDeg: 20, barWidth: 240 },
      verify(planChart) {
        const curtainA = planChart.blockAreaList.find((a) => a.Name === "Sweep Curtain A");
        const curtainB = planChart.blockAreaList.find((a) => a.Name === "Sweep Curtain B");
        assert.ok(curtainA && curtainB);
        assert.equal(curtainA.activeIntervals[0].readyFlash, false);
        assert.equal(curtainB.activeIntervals[0].readyFlash, false);
      },
    },
    {
      template: NOISE_BAKE_FROM_LINE_TEMPLATE,
      overrides: { sourceLine: 1, startBeat: "0:0/1", endBeat: "4:0/1", sizePx: 220 },
      verify(planChart) {
        const baked = planChart.blockAreaList.find((a) => a.Name.includes("Child"));
        assert.ok(baked);
        assert.equal(Object.hasOwn(baked, NOISE_LINE_FIELD), false);
        assert.ok(baked.moveXEvents.length >= 1);
      },
    },
  ];

  try {
    for (const { template, overrides, verify } of templates) {
      const schema = template.parameters;
      const rawInputs = { ...defaultValues(schema), ...overrides };
      const context = {
        lineCount: session.chart.judgeLineList.length,
        blockAreaCount: session.chart.blockAreaList.length,
        selectedBlockAreaIndices: [0],
      };
      const validated = validateParameterValues(schema, rawInputs, context);
      assert.equal(
        validated.ok,
        true,
        `Template ${template.id} validation failed: ${JSON.stringify(validated)}`,
      );
      const resolved = resolveParameterValues(schema, validated.values, context);
      assert.equal(
        resolved.ok,
        true,
        `Template ${template.id} resolution failed: ${JSON.stringify(resolved)}`,
      );

      const preview = await previewScript(
        {
          id: template.id,
          label: template.id,
          steps: template.steps,
          parameters: schema,
        },
        rawInputs,
        { aiPolicy: null },
      );
      assert.equal(
        preview.ok,
        true,
        `Template ${template.id} preview failed: ${preview.reason ?? ""}`,
      );
      assert.equal(preview.status, "previewed", `Template ${template.id} should report previewed`);
      assert.equal(preview.diff.changed, true);

      // AI preview under extendedEvents=true & allowLineDeletion=false also succeeds for new-area templates
      if (
        template.id === "noise-spotlight-invert" ||
        template.id === "noise-sweep-transition" ||
        template.id === "noise-bake-from-line"
      ) {
        const aiPreview = await previewScript(
          {
            id: template.id,
            label: template.id,
            steps: template.steps,
            parameters: schema,
          },
          rawInputs,
          { aiPolicy: makeAiPolicy({ extendedEvents: true, allowLineDeletion: false }) },
        );
        assert.equal(
          aiPreview.ok,
          true,
          `Template ${template.id} AI preview failed: ${aiPreview.reason ?? ""}`,
        );
      }

      const converted = programFromSteps(template.steps);
      const environment = buildCompileEnv(schema);
      const compiled = compileProgram(
        { name: template.id, source: converted.source, statements: converted.statements },
        environment,
      );
      assert.equal(compiled.canExecute, true);
      const planResult = await runTypedProgramAsync(session, compiled.typedProgram, {
        params: resolved.values,
      });
      assert.equal(planResult.ok, true, `Template ${template.id} run failed`);
      verify(planResult.plan.chart);
    }
  } finally {
    clearBlockAreaSelection();
    unbindSession();
  }
});

test("aiPolicy blocks every bypass path: blockArea, marker, shaderEvent, effect, batchEdit, cloneEvents, and _reduxNoiseLine", () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: true });
  chart.markers = [{ id: "m-keep", beat: 2, name: "Keep" }];
  chart.shaderEvents = [
    {
      id: "sh-keep",
      shader: "glitch",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      global: true,
    },
  ];
  chart.META.effects = [
    {
      id: "fx-keep",
      shader: "glitch",
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      global: true,
    },
  ];
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);

  // 1. extendedEvents=false blocks blockArea, marker, shaderEvent, effect
  const noExtended = makeAiPolicy({ extendedEvents: false, allowLineDeletion: true });
  for (const [label, steps] of [
    [
      "blockArea.create",
      [{ op: "blockArea", action: "create", fields: [{ field: "Name", value: "Blocked" }] }],
    ],
    ["marker.create", [{ op: "marker", action: "create", beat: 4, name: "Blocked" }]],
    [
      "shaderEvent.create",
      [
        {
          op: "shaderEvent",
          action: "create",
          shader: "glitch",
          startTime: [0, 0, 1],
          endTime: [2, 0, 1],
          global: true,
        },
      ],
    ],
    [
      "effect.create",
      [
        {
          op: "effect",
          action: "create",
          shader: "glitch",
          startTime: [0, 0, 1],
          endTime: [2, 0, 1],
          global: true,
        },
      ],
    ],
  ]) {
    const res = executeSteps(session, steps, { aiPolicy: noExtended });
    assert.equal(res.ok, false, `Expected ${label} to be rejected when extendedEvents=false`);
  }

  // 2. allowLineDeletion=false (even with extendedEvents=true) blocks destructive ops
  const noDelete = makeAiPolicy({ extendedEvents: true, allowLineDeletion: false });
  for (const [label, steps] of [
    ["blockArea.delete", [{ op: "blockArea", action: "delete", target: 0 }]],
    [
      "blockArea.addInterval(replace)",
      [
        {
          op: "blockArea",
          action: "addInterval",
          target: 0,
          startTime: [5, 0, 1],
          endTime: [6, 0, 1],
          replace: true,
        },
      ],
    ],
    [
      "blockArea.setEvents(replaceTrack)",
      [
        {
          op: "blockArea",
          action: "setEvents",
          target: 0,
          track: "scaleXEvents",
          mode: "replaceTrack",
          startTime: [0, 0, 1],
          endTime: [2, 0, 1],
          startValue: 1,
          endValue: 1,
        },
      ],
    ],
    ["marker.delete", [{ op: "marker", action: "delete", id: "m-keep" }]],
    ["shaderEvent.delete", [{ op: "shaderEvent", action: "delete", id: "sh-keep" }]],
    ["effect.delete", [{ op: "effect", action: "delete", id: "fx-keep" }]],
    [
      "cloneEvents(retainSource:false)",
      [
        {
          op: "cloneEvents",
          target: {
            kind: "entityId",
            entity: "events",
            value: chart.judgeLineList[0].eventLayers[0].moveXEvents[0].id,
          },
          recipe: {
            ...defaultCloneParameters("1"),
            retainSource: false,
            division: 4,
          },
        },
      ],
    ],
  ]) {
    const res = executeSteps(session, steps, { aiPolicy: noDelete });
    assert.equal(res.ok, false, `Expected ${label} to be rejected when allowLineDeletion=false`);
  }

  // 3. batchEdit cannot bypass disabled noteSpeed policy
  const noNoteSpeed = makeAiPolicy({
    extendedEvents: true,
    allowLineDeletion: true,
    noteSpeed: false,
  });
  const batchSpeedRes = executeSteps(
    session,
    [
      {
        op: "batchEdit",
        target: { kind: "entityId", entity: "notes", value: chart.judgeLineList[0].notes[0].id },
        recipe: {
          mode: "edit",
          field: "speed",
          operation: "To",
          lower: "2.5",
          upper: "2.5",
          easingType: 1,
          cycle: "1",
          disturbance: "0",
          eventApplicationMode: "per-line",
          eventTypes: [],
        },
      },
    ],
    { aiPolicy: noNoteSpeed },
  );
  assert.equal(batchSpeedRes.ok, false, "Expected batchEdit on speed to respect noteSpeed=false");

  // 4. AI policy hard-refuses writing _reduxNoiseLine even when extendedEvents=true
  const legacyChart = createNoiseScriptFixture({ includeBlockAreas: false });
  const legacyLine = createLine("Legacy Noise");
  legacyLine[NOISE_LINE_FIELD] = { active: true };
  legacyChart.judgeLineList.push(legacyLine);
  normalizeChartObjectIds(legacyChart);
  const fullAi = makeAiPolicy({ extendedEvents: true, allowLineDeletion: true });
  const legacyFieldIssues = aiTransactionIssues(
    {
      lines: {
        update: [{ id: legacyLine.id, patch: { [NOISE_LINE_FIELD]: { active: true } } }],
      },
    },
    legacyChart,
    fullAi,
  );
  assert.ok(
    legacyFieldIssues.length > 0,
    "Expected AI write to patch._reduxNoiseLine to be hard-rejected even when extendedEvents=true",
  );
});

test("commitRun enforces collaboration locks (blockArea:<id> blocks; peer line lock allows blockArea edit) and preserves noise multiLineMode", () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: true });
  const session = new EditorSession(chart);
  session.multiLineMode = "noise";
  session.multiLineEnabled = true;

  const targetAreaId = chart.blockAreaList[0].id;
  const line0Id = chart.judgeLineList[0].id;
  const beforeHistoryDepth = session.history.depth;

  const run = executeSteps(session, [
    {
      op: "blockArea",
      action: "update",
      target: targetAreaId,
      fields: [{ field: "Name", value: "Locked Update" }],
    },
  ]);
  assert.equal(run.ok, true);

  // 1. Peer holds lock on blockArea:<id> -> commitRun returns code="locked" without mutating chart or history
  const expiresAt = Date.now() + 60_000;
  const clearAreaLock = registerSessionLockChecker(session, (before, after, affectedIds) =>
    findCollaborationLockConflicts(
      {
        roomId: "room-1",
        memberId: "local-user",
        locks: [{ id: `blockArea:${targetAreaId}`, ownerId: "peer-1", scope: "object", expiresAt }],
      },
      before,
      after,
      affectedIds,
    ),
  );
  try {
    const blocked = commitRun(session, run.plan, "Blocked Noise Edit");
    assert.equal(blocked.status, "rejected");
    assert.equal(blocked.code, "locked");
    assert.equal(session.chart.blockAreaList[0].Name, "Stage Window");
    assert.equal(session.history.depth, beforeHistoryDepth);
  } finally {
    clearAreaLock();
  }

  // 2. Peer holds lock only on line:<line0Id> -> independent blockArea edit commits cleanly and keeps noise multiLineMode
  const clearLineLock = registerSessionLockChecker(session, (before, after, affectedIds) =>
    findCollaborationLockConflicts(
      {
        roomId: "room-1",
        memberId: "local-user",
        locks: [{ id: `line:${line0Id}`, ownerId: "peer-2", scope: "line", expiresAt }],
      },
      before,
      after,
      affectedIds,
    ),
  );
  try {
    const allowed = commitRun(session, run.plan, "Allowed Noise Edit");
    assert.equal(allowed.status, "committed");
    assert.equal(session.chart.blockAreaList[0].Name, "Locked Update");
    assert.equal(session.multiLineMode, "noise");
    assert.equal(session.multiLineEnabled, true);
  } finally {
    clearLineLock();
  }
});

test("preview diff reports 4-number noise stats + warnings, skips [1000000,0,1] sentinels, and bounds intermediate frames to <=32", () => {
  const chart = createNoiseScriptFixture({ includeBlockAreas: true });
  const session = new EditorSession(chart);

  // Create a noise area with no active intervals and extreme scale, plus verify sentinel exclusion in sampleBeats
  const run = executeSteps(session, [
    {
      op: "blockArea",
      action: "create",
      fields: [
        { field: "Name", value: "Warn Area" },
        { field: "width", value: 200 },
        { field: "height", value: 200 },
        { field: "appearTime", value: [2, 0, 1] },
        { field: "disappearTime", value: [1000000, 0, 1] },
      ],
      as: "warnId",
    },
    {
      op: "blockArea",
      action: "setEvents",
      target: { kind: "variable", name: "warnId" },
      track: "scaleXEvents",
      mode: "replaceTrack",
      startTime: [2, 0, 1],
      endTime: [6, 0, 1],
      startValue: 1,
      endValue: 15,
    },
  ]);
  assert.equal(run.ok, true);

  const diff = computeExtensionScriptChartDiff(session.chart, run.plan.chart);
  assert.equal(diff.changed, true);
  assert.equal(diff.blockAreasAdded, 1);
  assert.equal(diff.blockAreasModified, 0);
  assert.equal(diff.blockAreasRemoved, 0);
  assert.equal(diff.blockAreaEventsAdded, 5);
  assert.deepEqual(diff.changedBlockAreaIndices, [2]);
  assert.ok(diff.affectedBeatRange);
  assert.deepEqual(diff.affectedBeatRange.start, [2, 0, 1]);
  assert.deepEqual(diff.affectedBeatRange.end, [6, 0, 1]);
  assert.ok(diff.warnings?.includes("no_active_intervals"));
  assert.ok(diff.warnings?.includes("extreme_scale"));

  const planSummary = summarizeRuntimePlan(session.chart, run.plan);
  assert.equal(planSummary.changed, true);
  assert.equal(planSummary.blockAreas?.added, 1);
  assert.ok(planSummary.sampleBeats.every((beat) => beatValue(beat) < 1_000_000));
  assert.ok(
    planSummary.sampleBeats.some((beat) => beatValue(beat) === 6),
    "block-area preview samples the transform event end boundary",
  );

  // Bounded intermediate frame cap: >40 mutations produce at most 32 intermediate frames
  const loopRun = executeSteps(session, [
    {
      op: "repeat",
      count: 45,
      steps: [
        {
          op: "blockArea",
          action: "update",
          target: 0,
          fields: [{ field: "centerX", value: 10 }],
        },
      ],
    },
  ]);
  assert.equal(loopRun.ok, true);
  assert.ok(
    loopRun.plan.intermediate.length <= 32,
    `Expected <= 32 intermediate frames, got ${loopRun.plan.intermediate.length}`,
  );

  // Heavy chart (>400 notes + block areas) disables intermediate snapshot recording
  const heavyChart = createNoiseScriptFixture({ includeBlockAreas: true });
  for (let i = 0; i < 405; i += 1) {
    heavyChart.judgeLineList[0].notes.push(createNote(1, [i, 0, 4], 0));
  }
  heavyChart.judgeLineList[0].numOfNotes = heavyChart.judgeLineList[0].notes.length;
  normalizeChartObjectIds(heavyChart);
  const heavySession = new EditorSession(heavyChart);
  const heavyRun = executeSteps(heavySession, [
    {
      op: "blockArea",
      action: "update",
      target: 0,
      fields: [{ field: "Name", value: "Heavy Chart Update" }],
    },
  ]);
  assert.equal(heavyRun.ok, true);
  assert.equal(heavyRun.plan.intermediate.length, 0);
});
