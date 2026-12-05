/**
 * Which notes are inside a hit animation right now, and what each one shows.
 *
 * The preview plays an effect for every note the playhead has just crossed, so
 * this looks the current second up in an interval index, keeps the notes whose
 * animation window is open, and answers with the frame each one is on. The
 * reading half of the effect; `render/` draws what it returns.
 */
import { isPlayableNoteRange } from "../../../../../../core/global/chart/chart.ts";
import { isNoiseLine } from "../../../../../../core/global/chart/noise/noiseLineSettings.ts";
import { noteIsFake } from "../../../../../../core/global/chart/optionalFeatures.ts";
import type { IntervalIndex } from "../../../../../../core/utils/intervalIndex.ts";
import type { NoteEntry } from "../../../../../../core/global/chart/runtime/scene.ts";

/** Seconds between repeated hold-hit pulses at rate 1. */
export const HOLD_HIT_INTERVAL = 20 / 120;

/** Minimum pulse interval permitted before falling back to the default Hold rate. */
const MIN_HOLD_HIT_INTERVAL = 1e-4;

/** The slice of `LineRuntime` the hit feed reads. */
export interface HitRuntime {
  hitTimes: NoteEntry[];
  holdIndex: IntervalIndex<NoteEntry>;
  /** The line's `bpmfactor`: how much faster or slower its Holds pulse. */
  holdHitRate: number;
  /** Optional source judge line; valid v2 noise lines suppress all hit effects. */
  readonly line?:
    { readonly _reduxNoiseLine?: unknown } | Readonly<Record<string, unknown>> | undefined;
}

interface HitTimeCursor {
  hitTimes: NoteEntry[];
  length: number;
  seconds: number;
  since: number;
  lifetime: number;
  first: number;
  last: number;
}

const hitTimeCursors = new WeakMap<HitRuntime, HitTimeCursor>();

/** One rendered hit: the note entry, its time in seconds, and its particle seed. */
export interface Hit {
  entry: NoteEntry;
  time: number;
  seed: number;
}

/** True when a note carries authored beat fields that fail range validation. */
function hasInvalidAuthoredRange(note: NoteEntry["note"], isHold: boolean): boolean {
  const hasAuthoredRange = isHold
    ? note.startTime !== undefined || note.endTime !== undefined
    : note.startTime !== undefined;
  return hasAuthoredRange && !isPlayableNoteRange(note);
}

/** Read one owned `hitTimes` entry with a finite `start`, or `null` when sparse/malformed. */
function ownedFiniteEntry(hitTimes: readonly NoteEntry[], index: number): NoteEntry | null {
  if (!Object.hasOwn(hitTimes, index)) {
    return null;
  }
  const entry = hitTimes[index];
  if (!entry || typeof entry !== "object" || !Number.isFinite(entry.start)) {
    return null;
  }
  return entry;
}

/** Sparse-safe `upperBound` over `hitTimes`; returns `null` if any probed slot is missing or non-finite. */
function findHitBound(hitTimes: readonly NoteEntry[], target: number): number | null {
  if (!ownedFiniteEntry(hitTimes, 0) || !ownedFiniteEntry(hitTimes, hitTimes.length - 1)) {
    return null;
  }
  let low = 0;
  let high = hitTimes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const entry = ownedFiniteEntry(hitTimes, middle);
    if (!entry) {
      return null;
    }
    if (entry.start <= target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Append one non-Hold hit to `hits` when the entry is playable and not fake. */
function pushNonHoldHit(hits: Hit[], entry: NoteEntry, index: number): void {
  if (!entry.note || typeof entry.note !== "object") {
    return;
  }
  if (
    Number(entry.note.type) === 2 ||
    noteIsFake(entry.note) ||
    hasInvalidAuthoredRange(entry.note, false)
  ) {
    return;
  }
  const slot = hits.length;
  const hit = Object.hasOwn(hits, slot) ? hits[slot] : (hits[slot] = { entry, time: 0, seed: 0 });
  hit.entry = entry;
  hit.time = entry.start;
  hit.seed = index;
  hits.length = slot + 1;
}

/** Fill a caller-owned hit buffer for a frame without allocating a hit array. */
export function recentHitsInto(
  runtime: HitRuntime,
  seconds: number,
  since: number,
  hits: Hit[],
  lifetime = 2 / 3,
): number {
  hits.length = 0;
  if (
    !runtime ||
    isNoiseLine(runtime.line) ||
    !Number.isFinite(seconds) ||
    !Number.isFinite(lifetime) ||
    lifetime <= 0 ||
    Number.isNaN(since) ||
    since >= seconds
  ) {
    return 0;
  }
  const lower = Math.max(seconds - lifetime, since);
  const hitTimes = runtime.hitTimes;
  if (Array.isArray(hitTimes) && hitTimes.length > 0) {
    const cached = hitTimeCursors.get(runtime);
    let first = 0;
    let last = 0;
    let sparse = false;
    const canReuseCursor =
      cached !== undefined &&
      cached.hitTimes === hitTimes &&
      cached.length === hitTimes.length &&
      cached.since === since &&
      cached.lifetime === lifetime &&
      seconds >= cached.seconds &&
      cached.first <= hitTimes.length &&
      cached.last <= hitTimes.length;
    let cursorValid = false;
    if (canReuseCursor && cached) {
      const prevFirst = cached.first > 0 ? ownedFiniteEntry(hitTimes, cached.first - 1) : null;
      const prevLast = cached.last > 0 ? ownedFiniteEntry(hitTimes, cached.last - 1) : null;
      cursorValid =
        (cached.first === 0 || (prevFirst !== null && prevFirst.start <= lower)) &&
        (cached.last === 0 || (prevLast !== null && prevLast.start <= seconds));
    }
    if (cursorValid && cached) {
      first = cached.first;
      while (first < hitTimes.length) {
        const entry = ownedFiniteEntry(hitTimes, first);
        if (!entry) {
          sparse = true;
          break;
        }
        if (entry.start > lower) {
          break;
        }
        first += 1;
      }
      if (!sparse) {
        last = cached.last;
        while (last < hitTimes.length) {
          const entry = ownedFiniteEntry(hitTimes, last);
          if (!entry) {
            sparse = true;
            break;
          }
          if (entry.start > seconds) {
            break;
          }
          last += 1;
        }
      }
    } else {
      const foundFirst = findHitBound(hitTimes, lower);
      const foundLast = foundFirst === null ? null : findHitBound(hitTimes, seconds);
      if (foundFirst === null || foundLast === null) {
        sparse = true;
      } else {
        first = foundFirst;
        last = foundLast;
      }
    }
    if (sparse) {
      hitTimeCursors.delete(runtime);
      for (let index = 0; index < hitTimes.length; index += 1) {
        const entry = ownedFiniteEntry(hitTimes, index);
        if (!entry || entry.start <= lower || entry.start > seconds) {
          continue;
        }
        pushNonHoldHit(hits, entry, index);
      }
    } else {
      if (cached && cached.hitTimes === hitTimes) {
        cached.length = hitTimes.length;
        cached.seconds = seconds;
        cached.since = since;
        cached.lifetime = lifetime;
        cached.first = first;
        cached.last = last;
      } else {
        hitTimeCursors.set(runtime, {
          hitTimes,
          length: hitTimes.length,
          seconds,
          since,
          lifetime,
          first,
          last,
        });
      }
      for (let index = first; index < last; index += 1) {
        const entry = ownedFiniteEntry(hitTimes, index);
        if (!entry) {
          hitTimeCursors.delete(runtime);
          continue;
        }
        pushNonHoldHit(hits, entry, index);
      }
    }
  }
  if (runtime.holdIndex && runtime.holdIndex.size !== 0) {
    // The authored `bpmfactor` scales only this line's Hold pulse rate; the note
    // times themselves stay on the chart's global BPM grid.
    const rate =
      Number.isFinite(runtime.holdHitRate) && runtime.holdHitRate > 0 ? runtime.holdHitRate : 1;
    const rawInterval = HOLD_HIT_INTERVAL / rate;
    const interval =
      Number.isFinite(rawInterval) && rawInterval >= MIN_HOLD_HIT_INTERVAL
        ? rawInterval
        : HOLD_HIT_INTERVAL;
    const holdEntries = runtime.holdIndex.query(seconds - lifetime, seconds);
    if (Array.isArray(holdEntries)) {
      for (let entryIndex = 0; entryIndex < holdEntries.length; entryIndex += 1) {
        if (!Object.hasOwn(holdEntries, entryIndex)) {
          continue;
        }
        const queried = holdEntries[entryIndex];
        if (!queried || typeof queried !== "object") {
          continue;
        }
        const { item: entry, index } = queried;
        if (
          !entry ||
          !entry.note ||
          typeof entry.note !== "object" ||
          Number(entry.note.type) !== 2 ||
          noteIsFake(entry.note) ||
          hasInvalidAuthoredRange(entry.note, true) ||
          !Number.isFinite(entry.start) ||
          !Number.isFinite(entry.end) ||
          entry.end <= entry.start
        ) {
          continue;
        }
        const firstPulse = Math.max(0, Math.floor((lower - entry.start) / interval) + 1);
        const lastPulse = Math.min(
          Math.floor((seconds - entry.start) / interval),
          Math.ceil((entry.end - entry.start) / interval) - 1,
        );
        if (!Number.isSafeInteger(firstPulse) || !Number.isSafeInteger(lastPulse)) {
          continue;
        }
        for (let pulse = firstPulse; pulse <= lastPulse; pulse += 1) {
          const slot = hits.length;
          const hit = Object.hasOwn(hits, slot)
            ? hits[slot]
            : (hits[slot] = { entry, time: 0, seed: 0 });
          hit.entry = entry;
          hit.time = entry.start + pulse * interval;
          hit.seed = index * 65537 + pulse;
          hits.length = slot + 1;
        }
      }
    }
  }
  return hits.length;
}

/** Allocates a hit buffer for the hits inside `lifetime`; see `recentHitsInto`. */
export function recentHits(
  runtime: HitRuntime,
  seconds: number,
  since: number,
  lifetime = 2 / 3,
): Hit[] {
  const hits: Hit[] = [];
  recentHitsInto(runtime, seconds, since, hits, lifetime);
  return hits;
}
