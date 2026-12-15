/** Event value labels stay beneath the column header band in both render paths. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TimelineOverlayBatch } from "../../../frontend/screens/editor/canvas/timelineOverlayBatch.ts";
import { eventTopValueLabelY } from "../../../frontend/screens/editor/workspace/timeline/events/eventDrawing.ts";
import { drawEventText } from "../../../frontend/screens/editor/workspace/timeline/events/eventTextDrawing.ts";

function recordingContext() {
  const calls = [];
  return {
    calls,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    fillStyle: "",
    save() {
      calls.push(["save"]);
    },
    restore() {
      calls.push(["restore"]);
    },
    beginPath() {
      calls.push(["beginPath"]);
    },
    rect(...args) {
      calls.push(["rect", ...args]);
    },
    clip() {
      calls.push(["clip"]);
    },
    fillRect(...args) {
      calls.push(["fillRect", ...args]);
    },
    fillText(...args) {
      calls.push(["fillText", ...args]);
    },
    measureText(text) {
      return { width: text.length * 7 };
    },
  };
}

function batchWith(context) {
  const batch = Object.create(TimelineOverlayBatch.prototype);
  Object.assign(batch, {
    active: true,
    contextLost: false,
    width: 200,
    height: 100,
    labelContext: context,
    labelDirty: false,
  });
  return batch;
}

test("a clipped event value label is cut off below the header band", () => {
  const context = recordingContext();
  drawEventText(context, null, "0.00", 100, 18, "13px sans", "#fff", "center", 1, 23);

  const clipIndex = context.calls.findIndex((call) => call[0] === "clip");
  const textIndex = context.calls.findIndex((call) => call[0] === "fillText");
  assert.ok(context.calls.some((call) => call[0] === "rect" && call[2] === 23));
  assert.ok(clipIndex >= 0 && clipIndex < textIndex, "the header-top clip precedes drawing");
  assert.ok(
    context.calls.findIndex((call) => call[0] === "restore") > textIndex,
    "the clip-scoped state is restored after the label",
  );

  const unclipped = recordingContext();
  drawEventText(unclipped, null, "header", 100, 16, "13px sans", "#fff", "center");
  assert.ok(!unclipped.calls.some((call) => call[0] === "clip"));
});

test("the GPU label texture clips event values at the header band", () => {
  const context = recordingContext();
  const batch = batchWith(context);
  batch.addText("0.00", 100, 18, undefined, "13px sans", "#fff", "center", 1, 23);
  batch.addTextChip("0.00", 100, 18, "13px sans", "#fff", "#000", 1, 23);

  const clips = context.calls.filter((call) => call[0] === "rect" && call[2] >= 23);
  assert.ok(clips.length >= 2, "both plain labels and selected-value chips are clipped");
  assert.ok(
    context.calls.some((call) => call[0] === "fillRect"),
    "the selected-value chip still paints its background inside the clip",
  );

  const forwarded = [];
  drawEventText(
    null,
    {
      addText(...args) {
        forwarded.push(args);
      },
    },
    "0.00",
    100,
    28,
    "13px sans",
    "#fff",
    "center",
    1,
    23,
  );
  assert.equal(forwarded[0][8], 23, "drawEventText forwards the clip to the overlay");
});

test("a green top value starts below the mask bar and rises with its bottom value", () => {
  assert.equal(
    eventTopValueLabelY(-60, 200),
    36,
    "a far-above top value waits on the safe line beneath the header",
  );
  assert.equal(
    eventTopValueLabelY(0, 120),
    36,
    "an overflowing top value is not pulled up into the mask bar",
  );
  assert.equal(eventTopValueLabelY(20, 70), 36, "the top label stays under the header");

  const bottomBaseline = 45 - 5;
  const rising = eventTopValueLabelY(15, 45);
  assert.ok(rising < 36, "the green top label starts rising with its bottom label");
  assert.equal(
    rising + 8,
    bottomBaseline,
    "the top and bottom values keep their original minimum spacing while rising",
  );
  assert.equal(eventTopValueLabelY(30, 80), 43, "an in-view top value keeps its natural position");
});

test("every event value label pass uses the header clip, captions do not", () => {
  const source = readFileSync(
    new URL(
      "../../../frontend/screens/editor/workspace/timeline/events/eventDrawing.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const valueCalls = source.match(/drawEventValueLabel\(/gu) ?? [];
  assert.equal(valueCalls.length, 5, "the helper and its four single/multi-line calls are present");
  assert.match(
    source,
    /function drawEventValueLabel\([\s\S]*?EVENT_HEADER_HEIGHT,/u,
    "the value-label helper clips at the column header height",
  );
  assert.match(
    source,
    /labelBatch\?\.addRect\(fillLeft, 0, fillWidth, EVENT_HEADER_HEIGHT, color\);/u,
  );
  assert.doesNotMatch(
    source,
    /Math\.max\((?:36|37),\s*(?:top|value\.top)\s*\+\s*13\)/u,
    "value labels move under the header instead of sticking at a fixed baseline",
  );
  assert.match(
    source,
    /const EVENT_VALUE_LABEL_TOP = EVENT_HEADER_HEIGHT \+ EVENT_VALUE_LABEL_OFFSET;/u,
  );
  assert.equal(
    (source.match(/eventTopValueLabelY\(/gu) ?? []).length,
    4,
    "the top label helper is used by single-line, multi-line, and selected labels",
  );
  assert.match(
    source,
    /function eventTopValueLabelY\([\s\S]*?Math\.min\(baseline, bottomBaseline - EVENT_VALUE_LABEL_MIN_GAP\)/u,
    "a top label rises with its bottom label instead of staying pinned at the header",
  );
  assert.equal(
    (source.match(/top < EVENT_HEADER_HEIGHT \? palette\.topValue : palette\.foreground/gu) ?? [])
      .length,
    3,
    "every top value turns green only while its end is above the visible band",
  );
  assert.doesNotMatch(source, /palette\.bottomValue/u, "bottom value labels stay foreground white");
});
