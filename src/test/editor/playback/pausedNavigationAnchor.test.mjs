/** Regression coverage for navigation that starts at the visible paused position. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  compensatedAudioOffsetSeconds,
  createPlaybackPositionClock,
} from "../../../core/edit/playback/positionClock.ts";

test("audio compensation changes only the internal offset", () => {
  assert.ok(Math.abs(compensatedAudioOffsetSeconds(0.1, 0.052) - 0.048) < 1e-12);
  assert.equal(compensatedAudioOffsetSeconds(0.1, Number.NaN), 0.1);
});

/** Create a position clock over a controllable transport. */
function createClock() {
  const audio = {
    playing: true,
    time: 10,
    rate: 1,
    outputDrainProgress: 1,
  };
  const position = createPlaybackPositionClock({
    audio,
    offsetSeconds: () => 0,
  });
  return { audio, position };
}

test("the clock keeps audio, chart, and playhead domains distinct", () => {
  const { position } = createClock();
  position.drawSeconds(10);

  assert.equal(position.audioSeconds(), 10);
  assert.equal(position.chartSeconds(), 10);
  assert.equal(position.playheadSeconds(), 10);
  assert.equal(position.navigationSeconds(), 10);
  assert.equal(position.drawSeconds(10), 10);
});

test("navigation exposes an audio seek point without losing the chart anchor", () => {
  const audio = {
    playing: false,
    time: 10,
    rate: 1,
    outputDrainProgress: 1,
  };
  const position = createPlaybackPositionClock({
    audio,
    offsetSeconds: () => 0.1,
  });

  assert.equal(position.navigationSeconds(), 9.9);
  assert.equal(position.navigationAudioSeconds(), 10);
  assert.equal(position.playheadAudioSeconds(), 10);
});

test("wheel navigation starts from the visible position after pause", () => {
  const { audio, position } = createClock();

  position.drawSeconds(10);
  audio.playing = false;
  audio.time = 10.01;
  assert.equal(position.playheadSeconds(), 10.01);
  assert.equal(position.navigationSeconds(), 10.01);
  assert.equal(position.playheadAudioSeconds(), 10.01);
});

test("pausing keeps the playhead on the authoritative audio position", () => {
  const { audio, position } = createClock();

  position.drawSeconds(10);
  audio.playing = false;
  audio.time = 10.01;

  assert.equal(position.playheadSeconds(), 10.01);
  assert.equal(position.playheadAudioSeconds(), 10.01);
  assert.equal(position.navigationAudioSeconds(), 10.01);
  assert.equal(position.resumeAudioSeconds(), 10.01);
  assert.equal(position.audioSeconds(), 10.01);
});

test("pausing at slow speed keeps the playhead on the audio position", () => {
  const { audio, position } = createClock();
  audio.rate = 0.25;

  const visibleBeforePause = position.drawSeconds(10);
  assert.equal(visibleBeforePause, 10);
  audio.playing = false;
  audio.time = 10.01;

  assert.equal(position.playheadSeconds(), 10.01);
  assert.equal(position.navigationSeconds(), 10.01);
  assert.equal(position.playheadAudioSeconds(), 10.01);
  assert.equal(position.audioSeconds(), 10.01);
});

test("a slow resume starts audio at the paused audio position without a picture lead", () => {
  const { audio, position } = createClock();
  audio.rate = 0.25;
  position.drawSeconds(10);
  audio.playing = false;
  audio.time = 10.01;
  assert.equal(position.playheadSeconds(), 10.01);

  const resumeAudio = position.resumeAudioSeconds();
  assert.equal(resumeAudio, 10.01);
  audio.time = resumeAudio;
  position.releasePlayhead();
  audio.playing = true;
  audio.outputDrainProgress = 0;
  assert.equal(position.drawSeconds(audio.time), 10.01);

  audio.outputDrainProgress = 0.5;
  assert.equal(position.drawSeconds(audio.time), 10.01);
  audio.outputDrainProgress = 1;
  assert.equal(position.drawSeconds(audio.time), 10.01);
});

test("a progress read cannot move the playhead behind the frame sample", () => {
  const { audio, position } = createClock();
  audio.outputDrainProgress = 0;
  assert.equal(position.drawSeconds(10), 10);

  audio.outputDrainProgress = 0.5;
  audio.time = 10.01;
  const framePosition = position.drawSeconds(10.018);
  const progressPosition = position.playheadAudioSeconds();

  assert.equal(framePosition, 10.009);
  assert.equal(progressPosition, 10.01);
});

test("an external seek is compared in the navigation domain", () => {
  const { audio, position } = createClock();
  position.drawSeconds(10);

  assert.equal(position.navigationChanged(10, 0.02), false);
  audio.time = 11;
  position.releasePlayhead();
  assert.equal(position.navigationChanged(10.05, 0.02), true);
});

test("an explicit seek resets transient playhead state", () => {
  const { audio, position } = createClock();

  audio.playing = false;
  position.playheadSeconds();
  position.releasePlayhead();
  assert.equal(position.playheadSeconds(), 10);
});

test("picture projection does not add an audio timing offset", () => {
  const { audio, position } = createClock();

  audio.rate = 0.25;
  assert.equal(position.drawSeconds(10), 10);
  assert.equal(position.playheadSeconds(), 10);
});

test("the audio compensation does not move the visible picture or navigation", () => {
  const audio = {
    playing: true,
    time: 10,
    rate: 1,
    outputDrainProgress: 1,
  };
  const position = createPlaybackPositionClock({
    audio,
    offsetSeconds: () => 0,
  });

  assert.equal(position.audioSeconds(), 10);
  assert.equal(position.playheadSeconds(), 10);
  assert.equal(position.navigationSeconds(), 10);
  assert.equal(position.visualSeconds(), 10);
  assert.equal(position.drawSeconds(10), 10);
});

test("the audio compensation does not move a paused seek", () => {
  const audio = {
    playing: false,
    time: 10,
    rate: 1,
    outputDrainProgress: 1,
  };
  const position = createPlaybackPositionClock({
    audio,
    offsetSeconds: () => 0,
  });

  assert.equal(position.visualSeconds(), 10);
  assert.equal(position.drawSeconds(10), 10);
  assert.equal(position.navigationSeconds(), 10);
});
