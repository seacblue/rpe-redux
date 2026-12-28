/**
 * Estimates retained byte sizes for copy-on-write history entries.
 *
 * Shared subtrees short-circuit by reference identity so incremental edits only
 * account for changed nodes while keeping per-entry byte limits accurate.
 */
const retainedByteCache = new WeakMap<object, number>();

/** Estimates bytes retained by one change, sharing unchanged subtrees. */
export function retainedChangeBytes(before: unknown, after: unknown): number {
  if (before === after) {
    return 0;
  }
  if (!before || typeof before !== "object") {
    return estimateRetained(before) + estimateRetained(after);
  }
  if (!after || typeof after !== "object") {
    return estimateRetained(before) + estimateRetained(after);
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    // Find the untouched prefix and suffix by reference. A note inserted at the
    // front of a large array shifts every later element.
    const shared = Math.min(before.length, after.length);
    let prefix = 0;
    while (prefix < shared && before[prefix] === after[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < shared - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    let bytes = Math.max(before.length, after.length) * 8;
    if (before.length === after.length) {
      for (let index = prefix; index < before.length - suffix; index++) {
        bytes += retainedChangeBytes(before[index], after[index]);
      }
      return bytes;
    }
    for (let index = prefix; index < before.length - suffix; index++) {
      bytes += estimateRetained(before[index]);
    }
    for (let index = prefix; index < after.length - suffix; index++) {
      bytes += estimateRetained(after[index]);
    }
    return bytes;
  }
  let bytes = 64;
  const previous = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  for (const key in previous) {
    if (!Object.hasOwn(previous, key)) {
      continue;
    }
    if (Object.hasOwn(next, key)) {
      if (previous[key] === next[key]) {
        continue;
      }
      bytes += retainedChangeBytes(previous[key], next[key]);
    } else {
      bytes += estimateRetained(previous[key]);
    }
  }
  for (const key in next) {
    if (!Object.hasOwn(next, key) || Object.hasOwn(previous, key)) {
      continue;
    }
    bytes += estimateRetained(next[key]);
  }
  return bytes;
}

/** Rough retained size of a value, caching object results and breaking cycles. */
function estimateRetained(value: unknown, seen: WeakSet<object> = new WeakSet()): number {
  if (typeof value === "string") {
    return value.length * 2 + 24;
  }
  if (!value || typeof value !== "object") {
    return 16;
  }
  const cached = retainedByteCache.get(value);
  if (cached !== undefined) {
    return cached;
  }
  if (seen.has(value)) {
    return 0;
  }
  seen.add(value);
  let bytes = Array.isArray(value) ? value.length * 8 : 64;
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      bytes += estimateRetained((value as Record<string, unknown>)[key], seen);
    }
  }
  retainedByteCache.set(value, bytes);
  return bytes;
}
