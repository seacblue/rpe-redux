/** Migration diagnostics detect playable content that a noise area cannot own. */
import assert from "node:assert/strict";
import test from "node:test";
import { lineNoiseConflicts } from "../../../core/global/chart/noise/lineNoiseConflicts.ts";

test("noise diagnostics count notes, opacity, speed, and custom textures", () => {
  const line = {
    Name: "Line",
    Texture: "cover.png",
    notes: [{ id: "note" }],
    numOfNotes: 1,
    eventLayers: [
      {
        alphaEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 255, end: 255 }],
        speedEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 1, end: 1 }],
      },
    ],
  };
  assert.deepEqual(lineNoiseConflicts(line), {
    notes: 1,
    alphaEvents: 1,
    speedEvents: 1,
    textures: 1,
  });
});

test("a default line texture is not a noise conflict", () => {
  assert.equal(lineNoiseConflicts({ Name: "Line", Texture: "line.png" }).textures, 0);
  assert.equal(lineNoiseConflicts({ Name: "Line" }).textures, 0);
});
