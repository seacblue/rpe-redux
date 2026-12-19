/**
 * Regression: the playhead must not move when playback stops.
 *
 * The playhead's screen row is
 *
 *   row = height - judgementOffset - (seconds(beat) - seconds(origin)) * scale
 *
 * so it is pinned only while `beat` (the chart time being drawn) and `origin`
 * (the viewport anchor published by playback) describe the same instant.
 *
 * During playback both come from `updatePlaybackViewportOrigin`, which republishes
 * the origin from the frame's own beat, so they agree. When playback stops the
 * transport freezes its audio position while the visible playhead holds its last
 * drawn frame, so navigation starts from the position the user can see.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorPlayback } from "../../../core/edit/playback/transport.ts";

/** A transport stub whose running position can be ahead of its frozen time. */
function createAudio(state) {
  return {
    playing: false,
    position: 11,
    /** The authoritative time a pause would freeze. */
    get time() {
      return this.playing ? state.drawn : this.position;
    },
    play() {
      this.playing = true;
      return Promise.resolve();
    },
    pause() {
      this.position = this.time;
      this.playing = false;
    },
    seek(seconds) {
      this.position = seconds;
    },
  };
}

test("pause republishes the viewport origin at the last visible position", () => {
  // The viewport report uses the visual frame, not the transport's audio clock.
  const state = { drawn: 11.012 };
  const audio = createAudio(state);
  const reasons = [];
  const playback = new EditorPlayback(
    audio,
    { chart: null, prepare: async () => {}, stop: () => {} },
    (reason) => {
      reasons.push(reason);
    },
  );

  audio.playing = true;
  state.drawn = 11.012;
  playback.pause();

  assert.equal(audio.playing, false, "pause must stop the transport");
  assert.equal(audio.position, 11.012, "pause freezes the authoritative position");
  assert.deepEqual(reasons, ["pause"], "pause must publish one visible-position report");
});

test("seek publishes one report with its final position", () => {
  const state = { drawn: 11 };
  const audio = createAudio(state);
  const reasons = [];
  const playback = new EditorPlayback(
    audio,
    { chart: null, prepare: async () => {}, stop: () => {} },
    (reason) => {
      reasons.push(reason);
    },
  );

  playback.seek(20);

  assert.equal(audio.position, 20);
  assert.deepEqual(reasons, ["seek"], "a seek releases the hold and reports once");
});

test("toggle pauses a running transport and reports the visible stop", async () => {
  const state = { drawn: 12.5 };
  const audio = createAudio(state);
  const reasons = [];
  const playback = new EditorPlayback(
    audio,
    { chart: null, prepare: async () => {}, stop: () => {} },
    (reason) => {
      reasons.push(reason);
    },
  );

  audio.playing = true;
  await playback.toggle({ judgeLineList: [] });

  assert.equal(audio.playing, false);
  assert.deepEqual(reasons, ["pause"]);
});
