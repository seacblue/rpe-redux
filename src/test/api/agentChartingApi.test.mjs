/**
 * Integration tests for the agent charting loop, advanced transaction writes,
 * filtered reads, line summaries, preview diffs and frame specs, AI-only
 * `undoSelf`, collaboration lock pre-checks, and AI policy/asset guards.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../core/api/index.ts";
import { createChart } from "../../core/global/chart/chart.ts";
import { createChartIdentityFactory } from "../../core/global/chart/identity.ts";
import { createMediaElement } from "../../core/global/chart/media/mediaElementFactory.ts";
import { createChartApi } from "../../core/edit/chart/api.ts";
import { connectPlaybackApi } from "../../core/edit/playback/api.ts";
import { normalizePreviewFrameRequest } from "../../core/edit/preview/frame.ts";
import { EditorSession } from "../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../core/edit/transaction/service.ts";
import {
  cancelPreviewTransaction,
  getPreviewTransactionChart,
} from "../../core/edit/transaction/preview.ts";
import { aiTransactionIssues } from "../../core/edit/aiEditingPolicy.ts";
import { EDITING_FEATURE_AI_KEYS } from "../../core/settings/editingFeatureKeys.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../core/state/preferences.ts";

/** Build a small 2-line chart with notes and events on layers 0 and 1. */
function buildFixtureChart() {
  const ids = createChartIdentityFactory();
  const chart = createChart();
  if (chart.judgeLineList.length < 2) {
    const second = structuredClone(chart.judgeLineList[0]);
    second.id = ids.next();
    second.Name = "Line 1";
    second.notes = [];
    second.eventLayers = [
      {
        moveXEvents: [],
        moveYEvents: [],
        rotateEvents: [],
        alphaEvents: [],
        speedEvents: [],
      },
      {
        moveXEvents: [],
        moveYEvents: [],
        rotateEvents: [],
        alphaEvents: [],
        speedEvents: [],
      },
    ];
    chart.judgeLineList.push(second);
  }
  const line0 = chart.judgeLineList[0];
  line0.Name = "Lead";
  if (line0.eventLayers.length < 2) {
    line0.eventLayers.push({
      moveXEvents: [],
      moveYEvents: [],
      rotateEvents: [],
      alphaEvents: [],
      speedEvents: [],
    });
  }
  line0.notes = [
    {
      id: ids.next(),
      type: 1,
      startTime: [1, 0, 1],
      endTime: [1, 0, 1],
      positionX: -100,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
    {
      id: ids.next(),
      type: 2,
      startTime: [3, 0, 1],
      endTime: [5, 0, 1],
      positionX: 100,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
  ];
  line0.eventLayers[0].moveXEvents = [
    {
      id: ids.next(),
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: 0,
      end: 200,
      easingType: 1,
    },
  ];
  line0.eventLayers[1].moveYEvents = [
    {
      id: ids.next(),
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      start: -50,
      end: 50,
      easingType: 1,
    },
  ];
  const line1 = chart.judgeLineList[1];
  line1.notes = [
    {
      id: ids.next(),
      type: 3,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: 0,
      above: 1,
      alpha: 255,
      isFake: 0,
      size: 1,
      speed: 1,
      visibleTime: 999999,
      yOffset: 0,
    },
  ];
  return chart;
}

/** Disable all 18 AI editing feature toggles in preferences and return a restorer. */
function disableAllAiEditingFeatures() {
  const section = PREFERENCE_SECTIONS.settings;
  const previous = readPreference(section, {});
  const next = { ...previous, "code-execution-enabled": true };
  for (const key of Object.values(EDITING_FEATURE_AI_KEYS)) {
    next[key] = false;
  }
  writePreference(section, next);
  return () => writePreference(section, previous);
}

test("all 18 AI editing features, curveNotes policy, and chart deletion setting are enforced consistently", () => {
  const restore = disableAllAiEditingFeatures();
  const chart = buildFixtureChart();
  const line0Id = chart.judgeLineList[0].id;
  try {
    /** @type {Array<[string, Record<string, unknown>]>} */
    const featureCases = [
      [
        "noteSpeed",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0, speed: 2 },
              },
            ],
          },
        },
      ],
      [
        "noteYOffset",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  yOffset: 10,
                },
              },
            ],
          },
        },
      ],
      [
        "noteVisibleTime",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  visibleTime: 2,
                },
              },
            ],
          },
        },
      ],
      [
        "fakeNotes",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  isFake: 1,
                },
              },
            ],
          },
        },
      ],
      [
        "noteSize",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  size: 1.5,
                },
              },
            ],
          },
        },
      ],
      [
        "noteAlpha",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  alpha: 120,
                },
              },
            ],
          },
        },
      ],
      [
        "noteColor",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  tint: [255, 0, 0],
                },
              },
            ],
          },
        },
      ],
      [
        "noteHitSound",
        {
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  hitsound: "hit.wav",
                },
              },
            ],
          },
        },
      ],
      [
        "linkgroup",
        {
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "moveXEvents",
                layer: 0,
                event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 1, linkgroup: 2 },
              },
            ],
          },
        },
      ],
      [
        "easingRange",
        {
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "moveXEvents",
                layer: 0,
                event: {
                  startTime: [0, 0, 1],
                  endTime: [1, 0, 1],
                  start: 0,
                  end: 1,
                  easingLeft: 0.2,
                },
              },
            ],
          },
        },
      ],
      [
        "bezier",
        {
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "moveXEvents",
                layer: 0,
                event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 1, bezier: 1 },
              },
            ],
          },
        },
      ],
      [
        "eventLayers",
        {
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "moveXEvents",
                layer: 1,
                event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 1 },
              },
            ],
          },
        },
      ],
      [
        "extendedEvents",
        {
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "scaleXEvents",
                event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 1, end: 2 },
              },
            ],
          },
        },
      ],
      ["lineBpmFactor", { lines: { update: [{ lineIndex: 0, patch: { bpmfactor: 2 } }] } }],
      ["parentLines", { lines: { update: [{ lineIndex: 0, patch: { father: 1 } }] } }],
      ["lineExtended", { lines: { update: [{ lineIndex: 0, patch: { zOrder: 5 } }] } }],
      ["lineAnchor", { lines: { update: [{ lineIndex: 0, patch: { anchor: [0.5, 0.2] } }] } }],
      [
        "mediaElements",
        {
          mediaElements: {
            insert: [{ mediaElement: createMediaElement({ assetName: "poster.png" }) }],
          },
        },
      ],
    ];

    assert.equal(featureCases.length, 18);
    for (const [featureName, request] of featureCases) {
      const issues = aiTransactionIssues(request, chart);
      assert.equal(
        issues.some((entry) => entry.code === "ai.feature.restricted"),
        true,
        `expected feature ${featureName} to be rejected when disabled for AI`,
      );
    }

    // curveNotes inherits note field checks.
    const curveIssues = aiTransactionIssues(
      {
        curveNotes: [
          {
            lineIndex: 0,
            startTime: [0, 0, 1],
            endTime: [2, 0, 1],
            startX: -100,
            endX: 100,
            note: { speed: 2.5, isFake: 1 },
          },
        ],
      },
      chart,
    );
    assert.equal(curveIssues.length, 2);
    assert.equal(curveIssues[0].path, "curveNotes[0].note.speed");
    assert.equal(curveIssues[1].path, "curveNotes[0].note.isFake");

    // lines.delete respects allowLineDeletion gate.
    const deleteDenied = aiTransactionIssues({ lines: { delete: [line0Id] } }, chart, {
      allowLineDeletion: false,
    });
    assert.equal(deleteDenied.length, 1);
    assert.equal(deleteDenied[0].code, "ai.feature.restricted");
    assert.equal(deleteDenied[0].path, "lines.delete");
    assert.match(deleteDenied[0].message, /Deleting existing chart content/u);

    const deleteAllowed = aiTransactionIssues({ lines: { delete: [line0Id] } }, chart, {
      allowLineDeletion: true,
    });
    assert.equal(deleteAllowed.length, 0);

    for (const [path, request] of [
      ["notes.delete", { notes: { delete: ["note-1"] } }],
      ["events.delete", { events: { delete: ["event-1"] } }],
      ["shaderEvents.delete", { shaderEvents: { delete: ["shader-1"] } }],
      ["effects.delete", { effects: { delete: ["effect-1"] } }],
      ["blockAreas.delete", { blockAreas: { delete: ["area-1"] } }],
      ["markers.delete", { markers: { delete: ["marker-1"] } }],
    ]) {
      const denied = aiTransactionIssues(request, chart, { allowLineDeletion: false });
      assert.ok(denied[0]?.path?.startsWith(path), `${path} should be rejected`);
      const allowed = aiTransactionIssues(request, chart, {
        allowLineDeletion: true,
        ...(path.includes(".") && !["notes.delete", "events.delete"].includes(path)
          ? { allowedFeatures: { extendedEvents: true } }
          : {}),
      });
      assert.equal(allowed.length, 0);
    }
  } finally {
    restore();
  }
});

test("multiple previews coexist and can be cancelled independently", () => {
  const session = new EditorSession(buildFixtureChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    const first = redux.transaction.write.preview({ metadata: { name: "First preview" } });
    const second = redux.transaction.write.preview({ metadata: { name: "Second preview" } });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) {
      return;
    }
    assert.notEqual(first.value.previewId, second.value.previewId);
    assert.ok(getPreviewTransactionChart(first.value.previewId));
    assert.ok(getPreviewTransactionChart(second.value.previewId));
    assert.equal(cancelPreviewTransaction(session, first.value.previewId), true);
    assert.equal(getPreviewTransactionChart(first.value.previewId), null);
    assert.ok(getPreviewTransactionChart(second.value.previewId));
    const applied = redux.transaction.write.apply({ previewId: second.value.previewId });
    assert.equal(applied.ok, true);
    assert.equal(applied.value.status, "committed");
    assert.equal(getPreviewTransactionChart(second.value.previewId), null);
  } finally {
    disconnect();
  }
});

test("chart.range reports audioDuration when playback runtime is connected and null otherwise", async () => {
  const chart = buildFixtureChart();
  const api = createChartApi({ chart: () => chart });
  assert.equal((await api.range()).audioDuration, null);

  const disconnectPlayback = connectPlaybackApi({
    state: () => ({
      loaded: true,
      playing: false,
      pending: false,
      audioSeconds: 0,
      chartSeconds: 0,
      duration: 123.45,
      rate: 1,
      offsetSeconds: 0,
      lineIndex: 0,
    }),
    subscribe: () => () => {},
    play: () => {},
    pause: () => {},
    stop: () => {},
    seek: () => {},
    seekBeat: () => {},
    setRate: () => {},
    metrics: {
      start: () => {},
      stop: () => ({}),
      report: () => ({}),
    },
  });
  try {
    assert.equal((await api.range()).audioDuration, 123.45);
  } finally {
    disconnectPlayback();
  }
  assert.equal((await api.range()).audioDuration, null);
});

test("chart.read supports line, beat, noteType, eventType, and layer filters plus the line summary projection", async () => {
  const chart = buildFixtureChart();
  const api = createChartApi({ chart: () => chart });

  const line0Id = chart.judgeLineList[0].id;
  const line0TapId = chart.judgeLineList[0].notes[0].id;
  const line0HoldId = chart.judgeLineList[0].notes[1].id;
  const line1FlickId = chart.judgeLineList[1].notes[0].id;
  const layer1EventId = chart.judgeLineList[0].eventLayers[1].moveYEvents[0].id;

  const line0Notes = await api.read("notes", { lineId: line0Id });
  assert.equal(line0Notes.status, "ok");
  assert.deepEqual(
    line0Notes.items.map((item) => item.id),
    [line0TapId, line0HoldId],
  );

  const holds = await api.read("notes", { lineIndex: 0, noteType: 2 });
  assert.equal(holds.status, "ok");
  assert.deepEqual(
    holds.items.map((item) => item.id),
    [line0HoldId],
  );

  const beatSlice = await api.read("notes", { fromBeat: [1, 1, 2], toBeat: [2, 1, 2] });
  assert.equal(beatSlice.status, "ok");
  assert.deepEqual(
    beatSlice.items.map((item) => item.id),
    [line1FlickId],
  );

  const layer1Events = await api.read("events", {
    lineIndex: 0,
    layer: 1,
    eventType: "moveYEvents",
  });
  assert.equal(layer1Events.status, "ok");
  assert.deepEqual(
    layer1Events.items.map((item) => item.id),
    [layer1EventId],
  );

  // Filtered paging preserves filter across cursors.
  const page1 = await api.read("notes", { lineIndex: 0, limit: 1 });
  assert.equal(page1.status, "ok");
  assert.equal(page1.items.length, 1);
  assert.ok(page1.nextCursor);
  const page2 = await api.read("notes", { cursor: page1.nextCursor });
  assert.equal(page2.status, "ok");
  assert.deepEqual(
    page2.items.map((item) => item.id),
    [line0HoldId],
  );

  // Invalid filters fail with invalid_request / invalid_filter.
  const badLayer = await api.read("notes", { layer: 4 });
  assert.equal(badLayer.status, "invalid_request");
  assert.equal(badLayer.reason, "invalid_filter");
  const badRange = await api.read("notes", { fromBeat: [5, 0, 1], toBeat: [1, 0, 1] });
  assert.equal(badRange.status, "invalid_request");
  assert.equal(badRange.reason, "invalid_filter");

  // lineSummaries returns lightweight per-line counts without deep cloning chart notes/events.
  const summaries = await api.lineSummaries();
  assert.equal(summaries.length, chart.judgeLineList.length);
  assert.equal(summaries[0].index, 0);
  assert.equal(summaries[0].name, "Lead");
  assert.equal(summaries[0].noteCount, 2);
  assert.equal(summaries[0].eventCount, 6);
  assert.equal(summaries[0].speedEventCount, 1);
  assert.equal(summaries[1].noteCount, 1);
});

test("base event layer >= 4 is rejected with event.layer.invalid", () => {
  const session = new EditorSession(buildFixtureChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    const result = redux.transaction.write.apply({
      request: {
        events: {
          insert: [
            {
              lineIndex: 0,
              eventType: "moveXEvents",
              layer: 4,
              event: {
                startTime: [0, 0, 1],
                endTime: [1, 0, 1],
                start: 0,
                end: 100,
                easingType: 1,
              },
            },
          ],
        },
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.value.status, "rejected");
    assert.equal(result.value.issues[0].code, "event.layer.invalid");
    assert.match(result.value.issues[0].message ?? "", /integers from 0 to 3/u);
  } finally {
    disconnect();
  }
});

test("advanced writes (shaderEvents, effects, blockAreas, markers, curveNotes) preview safely and commit atomically", () => {
  const session = new EditorSession(buildFixtureChart());
  const disconnect = connectTransactionApi({ session: () => session });
  try {
    const request = {
      label: "Advanced charting combo",
      shaderEvents: {
        insert: [
          {
            event: {
              shader: "chromatic",
              startTime: [0, 0, 1],
              endTime: [4, 0, 1],
              vars: { power: 0.2 },
            },
          },
        ],
      },
      effects: {
        insert: [
          {
            effect: {
              shader: "glitch",
              start: [1, 0, 1],
              end: [3, 0, 1],
            },
          },
        ],
      },
      blockAreas: {
        insert: [
          {
            area: {
              bottomLeft: { x: -200, y: -100 },
              topRight: { x: 200, y: 100 },
              appearTime: [0, 0, 1],
              disappearTime: [4, 0, 1],
            },
          },
        ],
      },
      markers: {
        insert: [
          {
            marker: {
              beat: 2,
              name: "Drop",
              color: "#ff5500",
            },
          },
        ],
      },
      curveNotes: [
        {
          lineIndex: 0,
          startTime: [6, 0, 1],
          endTime: [8, 0, 1],
          startX: -300,
          endX: 300,
          type: 4,
          division: 4,
          density: 4,
          easingType: 1,
          includeAnchors: true,
        },
      ],
    };

    const preview = redux.transaction.write.preview(request);
    assert.equal(preview.ok, true);
    assert.equal(preview.value.status, "previewed");
    assert.ok(preview.value.previewId);
    assert.ok(preview.value.diff);
    assert.equal(preview.value.diff.shaderEvents.inserted, 2);
    assert.equal(preview.value.diff.blockAreas.inserted, 1);
    assert.equal(preview.value.diff.markers.inserted, 1);
    assert.ok(preview.value.diff.notes.inserted > 0);
    assert.ok(preview.value.diff.affectedLineIndices.includes(0));
    assert.ok(preview.value.diff.beatRange !== null);
    assert.ok(preview.value.diff.changes.length > 0);

    // Detached preview chart is accessible for preview.frame({ previewId }) rendering.
    const previewChart = getPreviewTransactionChart(preview.value.previewId);
    assert.ok(previewChart);
    assert.equal(previewChart.shaderEvents?.length, 1);
    assert.equal(previewChart.blockAreaList?.length, 1);
    assert.equal(previewChart.markers?.length, 1);
    assert.equal(session.chart.shaderEvents?.length ?? 0, 0);

    const frameSpec = normalizePreviewFrameRequest({
      beat: [2, 0, 1],
      previewId: preview.value.previewId,
    });
    assert.equal(frameSpec.previewId, preview.value.previewId);

    const applied = redux.transaction.write.apply({ previewId: preview.value.previewId });
    assert.equal(applied.ok, true);
    assert.equal(applied.value.status, "committed");
    assert.ok(applied.value.diff);
    assert.equal(session.chart.shaderEvents?.length, 1);
    assert.equal(session.chart.effects?.length, 1);
    assert.equal(session.chart.blockAreaList?.length, 1);
    assert.equal(session.chart.markers?.length, 1);
    assert.ok(session.chart.judgeLineList[0].notes.length > 2);
    // Consumed previewId is no longer available.
    assert.equal(getPreviewTransactionChart(preview.value.previewId), null);
  } finally {
    disconnect();
  }
});
