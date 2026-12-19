/** Owns the conversions between audio, chart, playhead, and navigation time. */
import type { AudioTransport } from "../../media/audio.ts";
import { createPictureClock } from "./pictureClock.ts";

/**
 * The time domains used by editor playback.
 *
 * Audio time is the transport's authoritative position and is the only time
 * accepted by audio seek commands. Chart time subtracts the chart offset.
 * Playhead time is the authoritative chart time. Picture time is a separate
 * render-only projection used only for interpolation and pause stability.
 * Keeping these conversions here prevents a caller from accidentally using a
 * render position for navigation or an audio command.
 */
export interface PlaybackPositionClock {
  /** Current authoritative audio position, suitable for audio commands. */
  audioSeconds(): number;
  /** Current chart position after applying the document offset. */
  chartSeconds(): number;
  /** Current exact chart position represented by the playhead. */
  playheadSeconds(): number;
  /** Current exact playhead position in the audio transport's time domain. */
  playheadAudioSeconds(): number;
  /** Current visible chart position, including the configured visual lead. */
  visualSeconds(): number;
  /** Convert one interpolated audible chart sample into the render position. */
  drawSeconds(audibleChartSeconds: number): number;
  /** Exact chart position from which a navigation gesture must continue. */
  navigationSeconds(): number;
  /** Exact audio-domain seek position corresponding to the navigation point. */
  navigationAudioSeconds(): number;
  /** Exact audio position playback should resume from. */
  resumeAudioSeconds(): number;
  /** Whether the exact navigation position moved away from a saved state. */
  navigationChanged(stateSeconds: number, epsilonSeconds: number): boolean;
  /** Whether an audio-domain navigation state moved away from the exact point. */
  navigationAudioChanged(stateAudioSeconds: number, epsilonSeconds: number): boolean;
  /** Reset transient playhead state after an explicit transport seek. */
  releasePlayhead(): void;
}

/**
 * Apply the user audio compensation to the authored chart-to-audio offset.
 *
 * The authored offset remains the display/document value. This conversion is
 * the only place that defines the internal audio offset.
 */
export function compensatedAudioOffsetSeconds(
  authoredOffsetSeconds: number,
  compensationSeconds: number,
): number {
  const authored = Number.isFinite(authoredOffsetSeconds) ? authoredOffsetSeconds : 0;
  const compensation = Number.isFinite(compensationSeconds) ? compensationSeconds : 0;
  return authored - compensation;
}

/** Build the one position clock shared by preview, playback, and timeline code. */
export function createPlaybackPositionClock(options: {
  /** The transport whose position is authoritative for audio. */
  audio: Pick<AudioTransport, "time" | "playing" | "outputDrainProgress">;
  /** Current chart offset in seconds. */
  offsetSeconds(): number;
}): PlaybackPositionClock {
  const picture = createPictureClock({
    playing: () => options.audio.playing,
    // Visual compensation is intentionally disabled here. The setting belongs
    // to the audio offset, not to the waveform or playhead projection.
    leadSeconds: () => 0,
    drainProgress: () => options.audio.outputDrainProgress,
  });
  const audioSeconds = () => options.audio.time;
  const chartSeconds = () => audioSeconds() - options.offsetSeconds();
  // The picture clock is deliberately absent from these accessors. Its paused
  // hold must never enter the exact playhead, progress, navigation, seek, or
  // pause/resume handoff domains.
  const playheadSeconds = () => chartSeconds();
  const navigationSeconds = playheadSeconds;
  const playheadAudioSeconds = () => audioSeconds();
  const navigationAudioSeconds = () => playheadAudioSeconds();
  const visualSeconds = () => picture.currentSeconds(chartSeconds());
  const drawSeconds = (audibleChartSeconds: number) => picture.seconds(audibleChartSeconds);

  return {
    audioSeconds,
    chartSeconds,
    playheadSeconds,
    playheadAudioSeconds,
    visualSeconds,
    drawSeconds,
    navigationSeconds,
    navigationAudioSeconds,
    resumeAudioSeconds: navigationAudioSeconds,
    navigationChanged: (stateSeconds, epsilonSeconds) =>
      Math.abs(navigationSeconds() - stateSeconds) > epsilonSeconds,
    navigationAudioChanged: (stateAudioSeconds, epsilonSeconds) =>
      Math.abs(navigationAudioSeconds() - stateAudioSeconds) > epsilonSeconds,
    releasePlayhead: () => picture.release(),
  };
}
