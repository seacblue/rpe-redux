/**
 * The shared structured-result contract used by host APIs and editor services.
 *
 * Keeping the envelope outside `core/api/` lets editor internals describe the
 * same success/failure shape without depending on the public facade assembly.
 */

/** Stable failure categories shared by host APIs and editor services. */
export type KnownApiErrorCode =
  | "unavailable"
  | "invalid_request"
  | "unsupported"
  | "unchanged"
  | "rejected"
  | "conflict"
  | "stale_read"
  | "unsaved_changes"
  | "multiple_candidates"
  | "save_conflict"
  | "failed"
  | "not_found"
  | "aborted"
  | "limit_exceeded"
  | "capabilityDenied"
  | "methodNotRegistered";

/**
 * Stable API codes may also be owned by a feature, for example `scriptTimeout`.
 * Feature codes are intentionally preserved at the public boundary instead of
 * being collapsed into the generic `failed` category.
 */
export type ApiErrorCode = KnownApiErrorCode | (string & {});

/** Structured metadata safe to send across a public API boundary. */
export type ApiErrorDetails = Readonly<Record<string, unknown>>;

export interface ApiError {
  readonly code: ApiErrorCode;
  readonly message?: string;
  readonly details?: ApiErrorDetails;
  readonly issues?: readonly string[];
  /** Whether retrying the same request may succeed without changing its input. */
  readonly retryable?: boolean;
}
/** Options used when constructing a structured API failure. */
export interface ApiErrorOptions {
  readonly details?: ApiErrorDetails;
  readonly issues?: readonly string[];
  readonly retryable?: boolean;
  readonly cause?: unknown;
}

/**
 * An exception with the same stable fields as an `ApiError`.
 *
 * Registration and programmer-input APIs may still throw, but they must throw this
 * type so trusted callers and the bridge can classify the failure consistently.
 */
export class ApiProtocolError extends Error {
  readonly code: ApiErrorCode;
  readonly details?: ApiErrorDetails;
  readonly issues?: readonly string[];
  readonly retryable?: boolean;

  /** Construct one classified API exception. */
  constructor(code: ApiErrorCode, message: string, options: ApiErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ApiProtocolError";
    this.code = code;
    this.details = options.details;
    this.issues = options.issues;
    this.retryable = options.retryable;
  }
}

/** Create one frozen API error envelope with stable optional metadata. */
export function createApiError(
  code: ApiErrorCode,
  message: string,
  options: ApiErrorOptions = {},
): ApiError {
  return Object.freeze({
    code,
    message,
    ...(options.details ? { details: options.details } : {}),
    ...(options.issues ? { issues: options.issues } : {}),
    ...(options.retryable === undefined ? {} : { retryable: options.retryable }),
  });
}

/** Success value or a structured error. */
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };
