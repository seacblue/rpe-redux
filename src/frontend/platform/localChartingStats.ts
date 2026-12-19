/**
 * Persists local charting counters and daily editing activity for the Welcome
 * page, then reconciles both ledgers with one editor session.
 */
import type { EditorSession, PlacementStats } from "../../core/edit/session/session.ts";

/** Storage slot for counters owned by this browser installation. */
export const LOCAL_CHARTING_STATS_KEY = "redux.localChartingStats";
/** Storage slot for the daily editing activity shown by the Welcome page. */
export const LOCAL_CHARTING_ACTIVITY_KEY = "redux.localChartingActivity";

/**
 * Stored schema version.
 *
 * Version 2 keeps only foreground seconds counted by this installation. A
 * version-1 total may also contain the chart time a document shipped with, so
 * that duration is discarded while the placement counters are kept.
 */
const LOCAL_CHARTING_STATS_VERSION = 2;

/** Counters shown on the welcome panel. */
export interface LocalChartingStats {
  notes: number;
  events: number;
  seconds: number;
}

/** One day's committed chart-editing activity. */
export interface DailyChartingActivity {
  notes: number;
  events: number;
  seconds: number;
}

/** Activity indexed by a local calendar date in `YYYY-MM-DD` form. */
export type LocalChartingActivity = Record<string, DailyChartingActivity>;

const ZERO_STATS: LocalChartingStats = { notes: 0, events: 0, seconds: 0 };
const ZERO_ACTIVITY: DailyChartingActivity = { notes: 0, events: 0, seconds: 0 };
const LOCAL_CHARTING_ACTIVITY_VERSION = 1;
const listeners = new Set<() => void>();

/** Return the browser storage object when storage is available. */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Clamp a persisted or computed value to a finite non-negative integer. */
function count(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
}

/** Return the local calendar date used to group one activity update. */
export function localChartingDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Read the daily editing ledger, dropping malformed or negative values. */
export function readLocalChartingActivity(): LocalChartingActivity {
  const raw = storage()?.getItem(LOCAL_CHARTING_ACTIVITY_KEY);
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    const days = (parsed as { days?: unknown }).days;
    if (!days || typeof days !== "object") {
      return {};
    }
    const activity: LocalChartingActivity = {};
    for (const [date, value] of Object.entries(days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || !value || typeof value !== "object") {
        continue;
      }
      const day = value as Record<string, unknown>;
      activity[date] = {
        notes: count(day.notes),
        events: count(day.events),
        seconds: count(day.seconds),
      };
    }
    return activity;
  } catch {
    return {};
  }
}

/** Persist the daily editing ledger without notifying the Welcome page yet. */
function writeLocalChartingActivity(activity: LocalChartingActivity): void {
  try {
    storage()?.setItem(
      LOCAL_CHARTING_ACTIVITY_KEY,
      JSON.stringify({ version: LOCAL_CHARTING_ACTIVITY_VERSION, days: activity }),
    );
  } catch {
    // A blocked or full storage area must not interrupt editing.
  }
}

/** Apply one committed edit delta to the current local calendar day. */
function updateLocalChartingActivity(delta: Partial<LocalChartingStats>): void {
  if (!delta.notes && !delta.events && !delta.seconds) {
    return;
  }
  const activity = readLocalChartingActivity();
  const date = localChartingDateKey();
  const current = activity[date] ?? { ...ZERO_ACTIVITY };
  activity[date] = {
    notes: count(current.notes + Number(delta.notes ?? 0)),
    events: count(current.events + Number(delta.events ?? 0)),
    seconds: count(current.seconds + Number(delta.seconds ?? 0)),
  };
  writeLocalChartingActivity(activity);
}

/** Read the installation-local counters, treating malformed data as empty. */
export function readLocalChartingStats(): LocalChartingStats {
  const raw = storage()?.getItem(LOCAL_CHARTING_STATS_KEY);
  if (!raw) {
    return { ...ZERO_STATS };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { ...ZERO_STATS };
    }
    const value = parsed as Record<string, unknown>;
    return {
      notes: count(value.notes),
      events: count(value.events),
      seconds: count(value.version) >= LOCAL_CHARTING_STATS_VERSION ? count(value.seconds) : 0,
    };
  } catch {
    return { ...ZERO_STATS };
  }
}

/** Publish the changed counters to the local storage slot and subscribers. */
function writeLocalChartingStats(next: LocalChartingStats): void {
  try {
    storage()?.setItem(
      LOCAL_CHARTING_STATS_KEY,
      JSON.stringify({ version: LOCAL_CHARTING_STATS_VERSION, ...next }),
    );
  } catch {
    // A blocked or full storage area must not interrupt editing.
  }
}

/** Apply a signed local delta while keeping every counter non-negative. */
export function updateLocalChartingStats(delta: Partial<LocalChartingStats>): LocalChartingStats {
  const current = readLocalChartingStats();
  const next = {
    notes: count(current.notes + Number(delta.notes ?? 0)),
    events: count(current.events + Number(delta.events ?? 0)),
    seconds: count(current.seconds + Number(delta.seconds ?? 0)),
  };
  writeLocalChartingStats(next);
  updateLocalChartingActivity(delta);
  for (const listener of listeners) {
    listener();
  }
  return next;
}

/** Observe local counter changes made by this renderer. */
export function subscribeLocalChartingStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Add or subtract two note/event placement deltas. */
function addPlacement(left: PlacementStats, right: PlacementStats): PlacementStats {
  return {
    notes: left.notes + right.notes,
    events: left.events + right.events,
  };
}

/** Create the save/discard reconciliation for the currently open session. */
export function createLocalChartingStatsTracker(options: { currentEditSeconds: () => number }) {
  let session: EditorSession | null = null;
  let previousPlacement: PlacementStats = { notes: 0, events: 0 };
  let unsavedPlacement: PlacementStats = { notes: 0, events: 0 };
  let savedEditSeconds = 0;

  /** Mirror one session's placement changes into the local ledger. */
  const sync = (): void => {
    if (!session) {
      return;
    }
    const current = session.localPlacementStats;
    const delta = {
      notes: current.notes - previousPlacement.notes,
      events: current.events - previousPlacement.events,
    };
    if (delta.notes || delta.events) {
      updateLocalChartingStats(delta);
      unsavedPlacement = addPlacement(unsavedPlacement, delta);
    }
    previousPlacement = { ...current };
  };

  /**
   * Stop tracking the previous session and start a document baseline.
   *
   * @param baselineSeconds The document's persisted editing total, including
   * any time it arrived with. It seeds the clock but is never added to the
   * local ledger; only foreground seconds accumulated after it are saved.
   */
  const attach = (next: EditorSession, baselineSeconds: number): void => {
    discard();
    session = next;
    previousPlacement = { ...next.localPlacementStats };
    unsavedPlacement = { notes: 0, events: 0 };
    savedEditSeconds = count(baselineSeconds);
    next.addEventListener("change", sync);
  };

  /** Confirm all current local changes and add the active time since save. */
  const markSaved = (): void => {
    sync();
    if (!session) {
      return;
    }
    const currentSeconds = count(options.currentEditSeconds());
    if (currentSeconds < savedEditSeconds) {
      savedEditSeconds = 0;
    }
    updateLocalChartingStats({ seconds: currentSeconds - savedEditSeconds });
    savedEditSeconds = currentSeconds;
    unsavedPlacement = { notes: 0, events: 0 };
  };

  /** Return foreground seconds since the last successful document-store save. */
  const pendingEditSeconds = (): number => {
    const currentSeconds = count(options.currentEditSeconds());
    if (currentSeconds < savedEditSeconds) {
      savedEditSeconds = 0;
    }
    return currentSeconds - savedEditSeconds;
  };

  /** Roll back local placement changes that have not reached a successful save. */
  const discard = (): void => {
    if (!session) {
      return;
    }
    sync();
    if (unsavedPlacement.notes || unsavedPlacement.events) {
      updateLocalChartingStats({
        notes: -unsavedPlacement.notes,
        events: -unsavedPlacement.events,
      });
    }
    session.removeEventListener("change", sync);
    session = null;
    previousPlacement = { notes: 0, events: 0 };
    unsavedPlacement = { notes: 0, events: 0 };
    savedEditSeconds = 0;
  };

  return { attach, markSaved, pendingEditSeconds, discard, sync };
}
