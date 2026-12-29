/** Safe own-property writes for records that may originate from untrusted data. */

const UNSAFE_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Defines an enumerable, writable own data property without invoking an inherited setter.
 *
 * Rejecting the three prototype names keeps dynamic record fields from changing an
 * object's prototype. Object.defineProperty also makes fixed-field writes explicit
 * own properties when the containing record came from a persisted chart snapshot.
 */
export function setOwnProperty(target: object, key: PropertyKey, value: unknown): void {
  if (typeof key === "string" && UNSAFE_PROPERTY_KEYS.has(key)) {
    throw new TypeError(`Unsafe property key "${key}" is not allowed`);
  }
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
}
