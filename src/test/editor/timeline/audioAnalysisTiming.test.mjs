/** Waveform sampling uses chart/audio alignment and ignores playback-only picture lead. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  AudioAnalysis,
  createAudioAnalysisVisibility,
  waveformAudioOffsetSeconds,
  waveformAudioSeconds,
} from "../../../frontend/screens/editor/workspace/timeline/audioAnalysis/audioAnalysis.ts";

test("waveform sampling applies the chart audio offset exactly once", () => {
  assert.ok(Math.abs(waveformAudioSeconds(10, { audioOffsetSeconds: 0.02 }) - 10.02) < 1e-12);
  assert.ok(Math.abs(waveformAudioSeconds(10, { audioOffsetSeconds: 0.02 }) - 10.02) < 1e-12);
});

test("analysis redraws keep the last chart audio offset when no options are passed", () => {
  const configured = waveformAudioOffsetSeconds(0, { audioOffsetSeconds: 0.052 });
  assert.equal(configured, 0.052);
  assert.equal(
    waveformAudioOffsetSeconds(configured),
    0.052,
    "async analysis completion must not redraw the waveform in offset-free time",
  );
});

test("the overlay retains the offset across an async-completion-style redraw", () => {
  const analysis = new AudioAnalysis(
    null,
    () => null,
    () => ({ decodeForAnalysis: async () => null }),
    createAudioAnalysisVisibility(),
  );
  analysis.draw({ audioOffsetSeconds: 0.052 });
  analysis.draw();
  assert.equal(analysis.audioOffsetSeconds, 0.052);
});
