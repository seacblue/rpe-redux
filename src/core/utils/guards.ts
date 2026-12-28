/**
 * Checks whether an arbitrary value read from storage has a requested shape.
 */

/** Only a non-null, non-array object can carry named fields. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Read a non-null, non-array object as a record, or null for every other value. */
export function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}
