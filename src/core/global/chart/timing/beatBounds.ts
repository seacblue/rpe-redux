/**
 * Sparse-safe beat bound reads shared by content ranges and transaction diffs.
 *
 * Both scans visit authored records without trusting shape; malformed beat
 * tuples and non-finite scalars are ignored rather than aborting a summary.
 */
import { beatValue } from "./beat.ts";

/** Read a beat tuple or scalar, returning null for malformed or non-finite values. */
export function readBeat(value: unknown): number | null {
  try {
    const beat = Array.isArray(value) ? beatValue(value) : Number(value);
    return Number.isFinite(beat) ? beat : null;
  } catch {
    return null;
  }
}

/** Extend a running beat interval with one readable authored time value. */
export function extendBeat(bounds: { start: number; end: number }, value: unknown): void {
  const beat = readBeat(value);
  if (beat === null) {
    return;
  }
  bounds.start = Math.min(bounds.start, beat);
  bounds.end = Math.max(bounds.end, beat);
}
