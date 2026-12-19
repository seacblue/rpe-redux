/**
 * JSON transport for the local Go + SQLite service.
 *
 * This module owns request scheduling, timeouts, response decoding, internal
 * write-credential attachment, and the stable `LocalDocumentError` envelope. The
 * `ProjectDocumentStore` class in `client.ts` owns endpoint shapes; business callers
 * keep importing that class.
 */
import { t } from "../../../i18n/index.ts";
import type { FailureSource } from "../../contracts/failure.ts";
import { beginBackendTrace } from "../../diagnostics/backendTrace.ts";
import { browserDevRuntime } from "../../platform/browser/devRuntime.ts";
import { scheduleServiceRequest } from "./requestQueue.ts";
import { errorMessage } from "../../utils/errors.ts";

const DEFAULT_WRITE_TOKEN_HEADER = "X-Redux-Preference-Token";

/** One per-process header credential protecting mutating local service routes. */
export interface DocumentWriteCredential {
  readonly header: string;
  readonly token: string;
}

/** Host-supplied loader for the local service's write token. */
export type DocumentWriteCredentialProvider = (
  origin: string,
  options?: { readonly forceRefresh?: boolean },
) => Promise<DocumentWriteCredential | null>;

let writeCredentialProvider: DocumentWriteCredentialProvider | null = null;

/**
 * Register the host-supplied write-credential loader used for mutating service
 * requests. Returns a disposer that clears the provider if it is still active.
 */
export function setDocumentWriteCredentialProvider(
  provider: DocumentWriteCredentialProvider | null,
): () => void {
  writeCredentialProvider = provider;
  return () => {
    if (writeCredentialProvider === provider) {
      writeCredentialProvider = null;
    }
  };
}

/** Resolve the write credential from the registered host provider or browser dev runtime. */
async function loadDocumentWriteCredential(
  origin: string,
  forceRefresh: boolean,
): Promise<DocumentWriteCredential | null> {
  if (writeCredentialProvider) {
    try {
      const credential = await writeCredentialProvider(origin, { forceRefresh });
      if (credential?.token?.trim()) {
        return {
          header: credential.header?.trim() || DEFAULT_WRITE_TOKEN_HEADER,
          token: credential.token.trim(),
        };
      }
    } catch {
      return null;
    }
  }
  const dev = browserDevRuntime();
  if (dev?.preferenceToken?.trim()) {
    return {
      header: dev.preferenceHeader?.trim() || DEFAULT_WRITE_TOKEN_HEADER,
      token: dev.preferenceToken.trim(),
    };
  }
  return null;
}

/**
 * Return headers merged with the internal write token for `origin`.
 *
 * Preserves an existing matching header unless `forceRefresh` is true, in which
 * case a refreshed token replaces the stale header value.
 */
export async function resolveDocumentWriteHeaders(
  origin: string,
  existingHeaders: Record<string, string> = {},
  forceRefresh = false,
): Promise<Record<string, string>> {
  const result: Record<string, string> = { ...existingHeaders };
  const credential = await loadDocumentWriteCredential(origin, forceRefresh);
  if (!credential) {
    return result;
  }
  const targetLower = credential.header.toLowerCase();
  const existingKey = Object.keys(result).find((key) => key.toLowerCase() === targetLower);
  if (existingKey && !forceRefresh) {
    return result;
  }
  if (existingKey && existingKey !== credential.header) {
    delete result[existingKey];
  }
  result[credential.header] = credential.token;
  return result;
}

/**
 * Return whether a refreshed header map introduces a new non-empty credential
 * compared with the previous attempt.
 */
export function hasUpdatedDocumentWriteHeaders(
  previous: Record<string, string>,
  candidate: Record<string, string>,
  base: Record<string, string>,
): boolean {
  const baseByLower = new Map(
    Object.entries(base).map(([key, value]) => [key.toLowerCase(), value] as const),
  );
  const previousByLower = new Map(
    Object.entries(previous).map(([key, value]) => [key.toLowerCase(), value] as const),
  );
  for (const [key, value] of Object.entries(candidate)) {
    const lower = key.toLowerCase();
    if (!value) {
      continue;
    }
    if (
      previousByLower.get(lower) !== value &&
      (!baseByLower.has(lower) || baseByLower.get(lower) !== value)
    ) {
      return true;
    }
  }
  return false;
}

/** Per-request transport options. */
export interface RequestOptions {
  timeoutMs?: number;
  /** Extra headers, such as the preference-write credential. */
  headers?: Record<string, string>;
}

/** One JSON request before scheduling. */
export interface RequestInput extends RequestOptions {
  method?: string;
  body?: unknown;
  /** Pre-serialized JSON. Used when the chart text must not be marshaled twice. */
  bodyText?: string;
}

/** A failed service request, carrying its HTTP status and service error code. */
export class LocalDocumentError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly source: FailureSource;
  readonly retryable?: boolean;

  /**
   * Build the error.
   *
   * `status` is 0 when the request never reached the service; `details` carries
   * the service's structured error payload when one was returned.
   */
  constructor(
    message: string,
    {
      status = 0,
      code = "transport",
      details,
      source = "backend",
      retryable,
    }: {
      status?: number;
      code?: string;
      details?: unknown;
      source?: FailureSource;
      retryable?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "LocalDocumentError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.source = source;
    this.retryable = retryable;
  }
}

interface ServiceErrorPayload {
  message?: string;
  code?: string;
  details?: unknown;
  source?: FailureSource;
  retryable?: boolean;
}

/** Decode one failed service response into the shared local-documentStore envelope. */
export async function documentStoreErrorFromResponse(
  response: Response,
  fallbackCode = "http_error",
): Promise<LocalDocumentError> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return new LocalDocumentError(t("system.project.requestFailed", { status: response.status }), {
      status: response.status,
      code: "bad_response",
    });
  }
  let payload: { error?: ServiceErrorPayload } & Record<string, unknown>;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return new LocalDocumentError(
      t("system.project.nonJsonResponse", { status: response.status }),
      {
        status: response.status,
        code: "bad_response",
      },
    );
  }
  const error = payload.error;
  const code = error?.code ?? fallbackCode;
  return new LocalDocumentError(
    code === "storage_error"
      ? t("system.project.storageError")
      : (error?.message ?? t("system.project.requestFailed", { status: response.status })),
    {
      status: response.status,
      code,
      details: error?.details,
      source: error?.source,
      retryable: error?.retryable,
    },
  );
}

/**
 * Send one JSON request and normalize transport, HTTP and decode failures into
 * `LocalDocumentError`. Mutating methods automatically attach the internal write
 * token and retry once after refreshing on HTTP 401.
 */
async function performRequest<T>(
  origin: string,
  path: string,
  { method = "GET", body, bodyText, timeoutMs = 4000, headers = {} }: RequestInput = {},
): Promise<T> {
  const trace = beginBackendTrace(method, path);
  const normalizedMethod = method.toUpperCase();
  const isMutating = normalizedMethod !== "GET" && normalizedMethod !== "HEAD";
  const requestBody = bodyText ?? (body === undefined ? undefined : JSON.stringify(body));
  const baseHeaders: Record<string, string> = {
    ...(isMutating ? { "x-redux-client": "1" } : {}),
    ...(requestBody === undefined ? {} : { "content-type": "application/json" }),
    ...headers,
  };
  const send = (requestHeaders: Record<string, string>) => {
    const signal =
      typeof globalThis.AbortSignal?.timeout === "function"
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    return fetch(`${origin}${path}`, {
      method,
      signal,
      headers: requestHeaders,
      body: requestBody,
    });
  };
  let response: Response;
  try {
    const initialHeaders = isMutating
      ? await resolveDocumentWriteHeaders(origin, baseHeaders, false)
      : baseHeaders;
    response = await send(initialHeaders);
    if (isMutating && response.status === 401) {
      const refreshedHeaders = await resolveDocumentWriteHeaders(origin, baseHeaders, true);
      if (hasUpdatedDocumentWriteHeaders(initialHeaders, refreshedHeaders, baseHeaders)) {
        await response.body?.cancel().catch(() => undefined);
        response = await send(refreshedHeaders);
      }
    }
  } catch (error) {
    trace.finish({ status: null, outcome: "error", errorCode: "transport" });
    throw new LocalDocumentError(
      t("system.project.unreachable", {
        message: errorMessage(error),
      }),
    );
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    trace.finish({ status: response.status, outcome: "error", errorCode: "bad_response" });
    throw new LocalDocumentError(t("system.project.requestFailed", { status: response.status }), {
      status: response.status,
      code: "bad_response",
    });
  }
  let payload: {
    error?: ServiceErrorPayload;
  } & Record<string, unknown>;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    trace.finish({ status: response.status, outcome: "error", errorCode: "bad_response" });
    throw new LocalDocumentError(t("system.project.nonJsonResponse", { status: response.status }), {
      status: response.status,
      code: "bad_response",
    });
  }
  if (!response.ok) {
    const code = payload?.error?.code ?? "http_error";
    trace.finish({
      status: response.status,
      outcome: "error",
      errorCode: code,
    });
    throw new LocalDocumentError(
      code === "storage_error"
        ? t("system.project.storageError")
        : (payload?.error?.message ??
            t("system.project.requestFailed", { status: response.status })),
      {
        status: response.status,
        code,
        details: payload?.error?.details,
        source: payload?.error?.source,
        retryable: payload?.error?.retryable,
      },
    );
  }
  trace.finish({ status: response.status, outcome: "success" });
  return payload as T;
}

/**
 * Queue one service request.
 *
 * The queue bounds concurrent loopback calls and gives mutations priority over
 * background listings; the per-request timeout starts only when the task runs,
 * so time spent waiting for a slot does not shorten the HTTP deadline.
 */
export function request<T>(origin: string, path: string, input: RequestInput = {}): Promise<T> {
  return scheduleServiceRequest(input.method ?? "GET", () =>
    performRequest<T>(origin, path, input),
  );
}
