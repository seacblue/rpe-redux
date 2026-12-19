/** Owns shared result envelopes and frozen geometry values for public API handles. */
import type { ApiError, ApiErrorCode, ApiErrorDetails, ApiResult } from "./contract.ts";
import { createApiError } from "../contracts/result.ts";
import { errorMessage } from "../utils/errors.ts";

/** A structured unavailable result for a call made before the editor mounts. */
export function unavailableResult<T>(message: string, details?: ApiErrorDetails): ApiResult<T> {
  return { ok: false, error: createApiError("unavailable", message, { details, retryable: true }) };
}

/** Return true when a value is a non-empty public structured error code. */
function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && value.length > 0;
}

/** Map a thrown operation error onto the public error contract. */
export function normalizeApiError(error: unknown): ApiError {
  const record = error as
    | {
        code?: unknown;
        message?: unknown;
        details?: unknown;
        issues?: unknown;
        retryable?: unknown;
      }
    | undefined;
  const code = record?.code === "bridge.limit" ? "limit_exceeded" : record?.code;
  const details =
    record?.details && typeof record.details === "object"
      ? (record.details as ApiErrorDetails)
      : undefined;
  const issues =
    Array.isArray(record?.issues) && record.issues.every((item) => typeof item === "string")
      ? (record.issues as readonly string[])
      : undefined;
  if (isApiErrorCode(code)) {
    return createApiError(
      code,
      typeof record?.message === "string" ? record.message : errorMessage(error),
      {
        details,
        issues,
        retryable: typeof record?.retryable === "boolean" ? record.retryable : undefined,
      },
    );
  }
  if (error instanceof RangeError) {
    return createApiError("invalid_request", error.message, { retryable: false });
  }
  return createApiError("failed", errorMessage(error), { retryable: false });
}

/** Convert one thrown operation error into a structured failure envelope. */
export function errorResult<T>(error: unknown): ApiResult<T> {
  return { ok: false, error: normalizeApiError(error) };
}

/** Run one synchronous facade call behind the shared result envelope. */
export function apiCall<T>(run: () => T): ApiResult<T> {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return errorResult(error);
  }
}

/** Run one asynchronous facade call behind the shared result envelope. */
export async function apiCallAsync<T>(run: () => Promise<T>): Promise<ApiResult<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return errorResult(error);
  }
}

/** Freeze a point-shaped value without widening it to a new interface. */
export function frozenPoint<T extends { x: number; y: number }>(point: T): T {
  return Object.freeze({ ...point });
}

/** Freeze a rectangle-shaped value without widening it to a new interface. */
export function frozenRect<T extends { left: number; top: number; width: number; height: number }>(
  rect: T,
): T {
  return Object.freeze({ ...rect });
}
