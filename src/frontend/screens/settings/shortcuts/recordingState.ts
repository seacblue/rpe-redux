/**
 * Reference-counted ownership locks for shortcut recording.
 *
 * Global shortcut owners read these flags before dispatching so the recorder
 * owns the keyboard without leaking keys into the main editor. Tracking active
 * owner tokens prevents concurrent controls or an unmounting control from
 * prematurely clearing another active lock.
 */
import { createValue } from "../../../../core/state/values.ts";

/** Caller-owned lock identity used to pair lock acquisition and release. */
export type RecordingLockToken = string | symbol;

const DEFAULT_LOCK_TOKEN: unique symbol = Symbol("shortcut-lock-default");

const recordingOwners = new Set<RecordingLockToken>();
const recording = createValue<boolean>({ initial: false });

/** Whether any shortcut editor currently captures input. */
export const isShortcutRecording = recording.get;

/**
 * Publish whether `token` currently owns a shortcut-recording lock.
 *
 * Multiple callers may hold concurrent tokens; recording stays active until
 * every active token has been released.
 */
export function setShortcutRecording(
  active: boolean,
  token: RecordingLockToken = DEFAULT_LOCK_TOKEN,
): void {
  if (active) {
    recordingOwners.add(token);
  } else {
    recordingOwners.delete(token);
  }
  recording.set(recordingOwners.size > 0);
}

/** Acquire a token-scoped shortcut-recording lock and return its idempotent disposer. */
export function acquireShortcutRecording(
  token: RecordingLockToken = Symbol("shortcut-recording"),
): () => void {
  setShortcutRecording(true, token);
  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    setShortcutRecording(false, token);
  };
}

/** Number of currently active shortcut-recording lock holders. */
export function activeShortcutRecordingCount(): number {
  return recordingOwners.size;
}
