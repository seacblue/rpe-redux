/**
 * The chart time the picture shows for the audible transport position.
 *
 * The visible picture stays slightly ahead of audible chart time by the configured
 * audio-picture lead. Two transitions need care:
 *
 * - A pause stops that clock. The last drawn picture is held so the playhead
 *   does not jump backwards when the transport freezes between display frames.
 * - A start schedules its first samples one output chain before they reach the
 *   speaker. Jumping straight to the full lead would move the playhead forward
 *   while the sound is still silent, so the lead is established over that drain.
 *
 * An explicit seek releases the transient start position, so a seek reports
 * exactly where the transport landed.
 */

/** Maps the audible chart clock to the chart time the picture shows. */
export interface PictureClock {
  /** Read the last frame position without advancing playback state. */
  currentSeconds(audibleSeconds: number): number;
  /**
   * Commit one chart-time frame for this audible position.
   *
   * While the transport moves, the result leads by the audio-picture lead. The lead is
   * reached gradually over a start's output drain. While the transport is
   * stopped, the last drawn position is held until an explicit seek releases it.
   */
  seconds(audibleSeconds: number): number;
  /** Reset transient playback state after an explicit transport seek. */
  release(): void;
}

/**
 * Builds a picture clock over the live transport state, lead setting, and start
 * drain.
 *
 * The inputs are read per call: playback can start or stop between frames, the
 * lead setting can change while the editor is open, and the drain advances every
 * frame of a start.
 */
export function createPictureClock(options: {
  /** Whether the transport is producing time. */
  playing(): boolean;
  /** How far ahead of the audible position a moving transport draws. */
  leadSeconds(): number;
  /** How far the current start has drained toward the speaker, from 0 to 1. */
  drainProgress(): number;
}): PictureClock {
  let held: number | null = null;
  let starting = false;
  let startDraw = Number.NaN;
  return {
    currentSeconds(audibleSeconds: number): number {
      if (held !== null) {
        return held;
      }
      if (!options.playing()) {
        return audibleSeconds;
      }
      const progress = Number(options.drainProgress());
      const drain = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 1;
      return audibleSeconds + options.leadSeconds() * drain;
    },
    seconds(audibleSeconds: number): number {
      if (!options.playing()) {
        starting = false;
        startDraw = Number.NaN;
        return held ?? audibleSeconds;
      }
      if (!starting) {
        starting = true;
        startDraw = held ?? audibleSeconds;
      }
      const target = audibleSeconds + options.leadSeconds();
      const progress = Number(options.drainProgress());
      const drain = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 1;
      if (drain < 1 && Number.isFinite(startDraw)) {
        held = startDraw + (target - startDraw) * drain;
      } else {
        held = target;
        startDraw = Number.NaN;
      }
      return held;
    },
    release(): void {
      held = null;
      starting = false;
      startDraw = Number.NaN;
    },
  };
}
