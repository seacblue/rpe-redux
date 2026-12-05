/** Keeps the current chart-edit history captured by the macro recorder. */
import type { EditorSession } from "./session.ts";
import type { HistoryEntrySummary } from "./history.ts";

/** One local chart edit captured during a recording session. */
export interface MacroRecorderStep {
  readonly historyId: number;
  readonly label: string;
  readonly affectedCount: number;
  readonly at: number;
  readonly origin?: HistoryEntrySummary["origin"];
}

/** The recorder state exposed to the Inspector surface. */
export interface MacroRecorderSnapshot {
  readonly recording: boolean;
  readonly startedAt: number | null;
  readonly steps: readonly MacroRecorderStep[];
}

const EMPTY_STEPS: readonly MacroRecorderStep[] = Object.freeze([]);
let snapshot: MacroRecorderSnapshot = Object.freeze({
  recording: false,
  startedAt: null,
  steps: EMPTY_STEPS,
});
let boundSession: EditorSession | null = null;
let disposeHistory: (() => void) | null = null;
let seenHistoryIds = new Set<number>();
const listeners = new Set<() => void>();

/** Notifies every recorder surface after a state transition. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Replaces the immutable recorder state and publishes the new snapshot. */
function publish(next: MacroRecorderSnapshot): void {
  snapshot = Object.freeze(next);
  notify();
}

/** Copies new local chart edits from the bound session into the recording. */
function captureHistory(): void {
  if (!boundSession || !snapshot.recording) {
    return;
  }
  const additions: MacroRecorderStep[] = [];
  for (const entry of boundSession.history.entries().undo) {
    if (seenHistoryIds.has(entry.id)) {
      continue;
    }
    seenHistoryIds.add(entry.id);
    // Selection-only and remote collaboration entries are not replayable chart
    // operations, so they do not become macro steps.
    if (entry.affectedCount === 0 || entry.origin?.kind.startsWith("collaboration-") === true) {
      continue;
    }
    additions.push({
      historyId: entry.id,
      label: entry.label,
      affectedCount: entry.affectedCount,
      at: entry.at,
      ...(entry.origin ? { origin: entry.origin } : {}),
    });
  }
  if (additions.length > 0) {
    publish({ ...snapshot, steps: Object.freeze([...snapshot.steps, ...additions]) });
  }
}

/** Binds recording to the replaceable editor session used by the current document. */
export function bindMacroRecorderSession(session: EditorSession): void {
  if (boundSession === session) {
    return;
  }
  disposeHistory?.();
  boundSession = session;
  disposeHistory = session.history.subscribe(captureHistory);
  seenHistoryIds = new Set();
  publish({ recording: false, startedAt: null, steps: EMPTY_STEPS });
}

/** Starts a new recording after the current history has been marked as baseline. */
export function startMacroRecording(startedAt = Date.now()): boolean {
  if (!boundSession) {
    return false;
  }
  seenHistoryIds = new Set(boundSession.history.entries().undo.map((entry) => entry.id));
  publish({ recording: true, startedAt, steps: EMPTY_STEPS });
  return true;
}

/** Stops recording while keeping the captured steps available for inspection. */
export function stopMacroRecording(): void {
  if (!snapshot.recording) {
    return;
  }
  publish({ ...snapshot, recording: false });
}

/** Clears the current draft and returns the recorder to its idle state. */
export function clearMacroRecording(): void {
  seenHistoryIds = new Set(boundSession?.history.entries().undo.map((entry) => entry.id) ?? []);
  publish({ recording: false, startedAt: null, steps: EMPTY_STEPS });
}

/** Returns the current recorder snapshot. */
export function getMacroRecorderSnapshot(): MacroRecorderSnapshot {
  return snapshot;
}

/** Subscribes to recording state and captured-step changes. */
export function subscribeMacroRecorder(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
