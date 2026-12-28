/** Shared clip transport rules for bounded media playback and seeking. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clipDuration,
  clipKeyboardTarget,
  clipPlaybackStart,
  clipSeekTarget,
} from "../../../design/components/media/useClipTransport.ts";

test("clip length follows the requested finish bounded by media duration", () => {
  assert.equal(clipDuration(120, 10), 110);
  assert.equal(clipDuration(120, 10, 30), 20);
  assert.equal(clipDuration(12, 10, 30), 2);
  assert.equal(clipDuration(8, 10, 30), 0);
  assert.equal(clipDuration(0, 5), 0);
});

test("clip seeks add the clip start and clamp offsets to the playable range", () => {
  assert.equal(clipSeekTarget(10, 20, 5), 15);
  assert.equal(clipSeekTarget(10, 20, -4), 10);
  assert.equal(clipSeekTarget(10, 20, 99), 30);
  assert.equal(clipSeekTarget(10, 0, 5), 10);
  assert.equal(clipSeekTarget(10, 20, Number.NaN), null);
  assert.equal(clipSeekTarget(10, 20, Number.POSITIVE_INFINITY), null);
});

test("rail keys step by a twentieth of the clip with a half-second floor", () => {
  assert.equal(clipKeyboardTarget("ArrowLeft", 5, 20), 4);
  assert.equal(clipKeyboardTarget("ArrowRight", 5, 10), 5.5);
  assert.equal(clipKeyboardTarget("ArrowLeft", 0, 10), 0);
  assert.equal(clipKeyboardTarget("ArrowRight", 9.8, 10), 10);
  assert.equal(clipKeyboardTarget("Home", 6, 10), 0);
  assert.equal(clipKeyboardTarget("End", 6, 10), 10);
  assert.equal(clipKeyboardTarget("PageUp", 6, 10), null);
});

test("playback reseats outside the start or at the end boundary", () => {
  assert.equal(clipPlaybackStart(2, 5), 5);
  assert.equal(clipPlaybackStart(6, 5, 20), null);
  assert.equal(clipPlaybackStart(19.95, 5, 20), null);
  assert.equal(clipPlaybackStart(19.97, 5, 20), 5);
  assert.equal(clipPlaybackStart(25, 5), null);
});
