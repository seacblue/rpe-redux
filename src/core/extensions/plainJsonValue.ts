/**
 * One plain-JSON predicate for Extension storage and public hook boundaries.
 *
 * Recursion is bounded, circular graphs and host objects are rejected, and
 * sparse arrays are not JSON data because JSON.stringify would silently turn
 * their holes into nulls. Callers own the diagnostic they raise on failure.
 */

/** Maximum nesting accepted by Extension JSON boundaries. */
const MAX_JSON_DEPTH = 32;

/** Whether a value is a plain object with only own enumerable data properties. */
function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Reject circular graphs, host objects, sparse arrays, and non-JSON primitives. */
export function isPlainJsonValue(
  value: unknown,
  ancestors: Set<object> = new Set(),
  depth = 0,
): boolean {
  if (depth > MAX_JSON_DEPTH) {
    return false;
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value !== "object") {
    return false;
  }
  if (ancestors.has(value)) {
    return false;
  }
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return false;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value) || !isPlainJsonValue(value[index], ancestors, depth + 1)) {
          return false;
        }
      }
      return true;
    }
    return Object.values(value).every((entry) => isPlainJsonValue(entry, ancestors, depth + 1));
  } finally {
    ancestors.delete(value);
  }
}
