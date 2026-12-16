/**
 * Shared human-readable normalization for unknown thrown values.
 *
 * Host-facing error contracts retain their own codes and localized wrappers;
 * this helper only extracts an Error's message or stringifies a primitive.
 */

/** Read an Error's message, or the string form of an unknown thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
