/**
 * Preserves negative zero in chart JSON, for pretty and streaming writers.
 *
 * JSON.stringify normally turns `-0` into `0`. Both complete-chart and chunked
 * serializers use this one detector and marker replacement so the saved bytes
 * preserve the authored negative-zero semantic value.
 */

/** True when the value graph contains a negative zero that JSON would drop. */
export function containsNegativeZero(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === "number") {
    return Object.is(value, -0);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const child of value) {
      if (containsNegativeZero(child, seen)) {
        return true;
      }
    }
    return false;
  }
  const record = value as Record<string, unknown>;
  for (const key in record) {
    if (Object.hasOwn(record, key) && containsNegativeZero(record[key], seen)) {
      return true;
    }
  }
  return false;
}

/**
 * Serialize JSON while keeping negative zero as `-0`.
 *
 * `space` uses the JSON.stringify indentation contract; omission keeps the
 * streaming writer's compact output. Without negative zero the native JSON
 * path is the fast path.
 */
export function stringifyJsonPreservingNegativeZero(value: unknown, space?: number): string {
  if (!containsNegativeZero(value)) {
    return JSON.stringify(value, null, space);
  }
  const ordinary = JSON.stringify(value, null, space);
  let marker = "\u0000rpe-negative-zero\u0000";
  while (ordinary.includes(JSON.stringify(marker))) {
    marker += "#";
  }
  return JSON.stringify(
    value,
    (key, entry) => (Object.is(entry, -0) ? marker : entry),
    space,
  ).replaceAll(JSON.stringify(marker), "-0");
}
