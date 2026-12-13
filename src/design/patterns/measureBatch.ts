/**
 * One shared read phase for layout measurements requested by design controls.
 *
 * A control that sizes a decoration from its own box reads layout inside an
 * effect: the segmented thumb needs the selected option's offset, the input
 * decoration needs its field's rectangle. Reading layout after a commit forces
 * the browser to lay the document out, so a commit that mounts or updates dozens
 * of controls pays that cost once per control.
 *
 * Requests land here instead. Everything queued during one commit is measured in
 * a single read phase, and only then are the results applied, so the same commit
 * costs one layout instead of one per control. An owner that queues twice before
 * the phase runs replaces its own request.
 */

/** One queued measurement: a read, and the write that consumes its result. */
interface MeasureRequest {
  read: () => unknown;
  apply: (value: unknown) => void;
}

const requests = new Map<object, MeasureRequest>();
let flushQueued = false;
/** One successful read, or the marker for a request whose node went away. */
type MeasureResult = { ok: true; value: unknown } | { ok: false };

/** Reads every queued request first, then applies the results. */
function flush(): void {
  flushQueued = false;
  const queued = [...requests.values()];
  requests.clear();
  if (!queued.length) {
    return;
  }
  // Every read runs before the first apply, which is what collapses the layout
  // flushes: an apply that writes state cannot force a re-measure mid-phase.
  const results: MeasureResult[] = queued.map((request) => {
    try {
      return { ok: true, value: request.read() };
    } catch {
      // A node that left the document between queueing and the read has no
      // measurement to publish, and its owner is about to unmount.
      return { ok: false };
    }
  });
  queued.forEach((request, index) => {
    const result = results[index];
    if (result.ok) {
      request.apply(result.value);
    }
  });
}

/**
 * Queues one measurement for the shared read phase of the current commit.
 *
 * `owner` is a stable identity for the caller (a ref object), so a control that
 * queues again before the phase runs measures once. `read` must only read
 * layout; `apply` receives its result and owns any state or style write.
 */
export function scheduleMeasure<T>(owner: object, read: () => T, apply: (value: T) => void): void {
  // The map erases the per-owner result type; each entry's read and apply come
  // from the same call, so the value handed back matches what it produced.
  requests.set(owner, { read, apply: apply as (value: unknown) => void });
  if (!flushQueued) {
    flushQueued = true;
    queueMicrotask(flush);
  }
}

/** Drops a queued measurement whose owner is unmounting or no longer needs it. */
export function cancelMeasure(owner: object): void {
  requests.delete(owner);
}
