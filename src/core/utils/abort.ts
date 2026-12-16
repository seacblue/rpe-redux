/** Shared cancellation guard for cooperative asynchronous operations. */

/**
 * Build an error with `AbortError` identity for a cancelled operation.
 *
 * An existing AbortError reason is preserved; a string reason becomes the
 * message, and every other reason uses the caller's stage-specific fallback.
 */
export function createAbortError(signal?: AbortSignal, fallback = "Operation aborted"): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") {
    return reason;
  }
  const error = new Error(typeof reason === "string" && reason ? reason : fallback);
  error.name = "AbortError";
  return error;
}

/** Throw an AbortError when an operation was cancelled between await points. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  throw Object.assign(new Error("Operation cancelled"), { name: "AbortError" });
}
