/** Judge-line purpose traits keep meaningless authoring fields out of the panel. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  combineJudgeLineTraits,
  judgeLineTraits,
  lineAllowsNotes,
} from "../../../core/global/chart/line/lineTraits.ts";

test("standard lines keep every playable authoring field", () => {
  const traits = judgeLineTraits({ Name: "Line", notes: [], eventLayers: [] });
  assert.equal(traits.purpose, "standard");
  assert.equal(traits.allowsNotes, true);
  assert.equal(traits.allowsTexture, true);
  assert.equal(traits.allowsAnchor, false);
});

test("custom textures are storyboard lines, not playable judge lines", () => {
  const traits = judgeLineTraits({
    Name: "Storyboard",
    Texture: "cover.png",
    notes: [],
    eventLayers: [],
  });
  assert.equal(traits.purpose, "texture");
  assert.equal(traits.isTexture, true);
  assert.equal(traits.allowsNotes, false);
  assert.equal(traits.allowsTexture, true);
  assert.equal(traits.allowsAnchor, true);
  assert.equal(traits.allowsMask, false);
  assert.equal(traits.allowsSpeedEvents, false);
  assert.equal(traits.allowsZOrder, true);
});

test("UI bindings keep transforms and alpha but not playable content", () => {
  const traits = judgeLineTraits({ Name: "Score", attachUI: "score", notes: [], eventLayers: [] });
  assert.equal(traits.purpose, "ui");
  assert.equal(traits.allowsNotes, false);
  assert.equal(traits.allowsAlphaEvents, true);
  assert.equal(traits.allowsSpeedEvents, false);
  assert.equal(traits.allowsTexture, false);
  assert.equal(traits.allowsUiBinding, true);
});

test("text lines are labels, not texture or note surfaces", () => {
  const traits = judgeLineTraits({
    Name: "Label",
    notes: [],
    eventLayers: [],
    extended: {
      textEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: "Hi", end: "Hi" }],
    },
  });
  assert.equal(traits.purpose, "text");
  assert.equal(traits.allowsNotes, false);
  assert.equal(traits.allowsTexture, false);
  assert.equal(traits.allowsMask, false);
  assert.equal(traits.allowsZOrder, true);
});

test("legacy text-event lines that already own notes remain writable", () => {
  const traits = judgeLineTraits({
    Name: "Legacy mixed line",
    notes: [{ type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1] }],
    eventLayers: [],
    extended: {
      textEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: "Hi", end: "Hi" }],
    },
  });
  assert.equal(traits.purpose, "standard");
  assert.equal(
    lineAllowsNotes({
      Name: "Legacy mixed line",
      notes: [{ type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1] }],
      eventLayers: [],
      extended: {
        textEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: "Hi", end: "Hi" }],
      },
    }),
    true,
  );
});

test("batch traits show a field only when every selected line keeps it", () => {
  const uiLine = { Name: "Score", attachUI: "score", notes: [], eventLayers: [] };
  const traits = combineJudgeLineTraits([{ Name: "Line", notes: [], eventLayers: [] }, uiLine]);
  assert.equal(traits.allowsTexture, false);
  assert.equal(traits.allowsNotes, false);
  assert.equal(traits.allowsUiBinding, true);
  assert.equal(lineAllowsNotes(uiLine), false);
});
