/**
 * Adapts the mounted editor's code-cell runtime to the local HTTP bridge.
 *
 * The bridge accepts only the Code Cell methods (`cell.guide`, `cell.run`,
 * `cell.frame`, and `cell.frameData`). Chart reads, transaction writes, and
 * capability checks stay inside the sandbox facade owned by `core/codecell/`.
 */
import type { Chart } from "../../global/chart/chart.ts";
import type { DocumentRevisions } from "../../contracts/revisions.ts";
import { revisionConflicts } from "../../contracts/revisions.ts";
import type {
  CodeCellErrorCode,
  CodeCellProfile,
  CodeCellRequest,
  CodeCellResult,
} from "../../codecell/contract.ts";
import { isCodeCellProfile } from "../../codecell/profiles.ts";
import type { CodeCellAccessMode } from "../../codecell/enabled.ts";
import {
  normalizePreviewFrameRequest,
  type PreviewFrameImage,
  type PreviewFrameSpec,
} from "../preview/frame.ts";
import {
  frozenPreviewFrameDataResult,
  normalizePreviewFrameDataRequest,
  type PreviewFrameDataResult,
  type PreviewFrameDataSpec,
} from "../preview/frameData.ts";
import { isRecord } from "../../utils/guards.ts";
import type { EditorSession } from "../session/session.ts";
import { getCodeCellGuide } from "./guide.ts";
import {
  authorizeWorkbenchScriptSave,
  compileWorkbenchScript,
  previewWorkbenchScript,
  type WorkbenchScriptInteropInput,
} from "./workbenchScriptInterop.ts";
import {
  AI_ROOM_BLOCKED_MESSAGE,
  aiRoomBlocked,
  reportAiRoomBlock,
} from "../../codecell/roomGate.ts";
import { media, type MediaRenderRequest } from "../../api/media.ts";
import { chartSchema, type ChartSchemaKind } from "../../api/chartSchema.ts";
import { chart as chartApi } from "../../api/chart.ts";
import { scripts as scriptsApi } from "../../api/scripts.ts";

export type CodeCellRevisions = DocumentRevisions;

export interface CodeCellDocumentState {
  readonly revisions: DocumentRevisions;
}

/** The mounted one-shot runner supplied by the active editor. */
export interface CodeCellHost {
  run(request: CodeCellRequest, signal?: AbortSignal): Promise<CodeCellResult>;
}

export interface CodeCellAdapterOptions {
  readonly state: () => CodeCellDocumentState;
  /** Whether an editable or viewable chart document is currently open. */
  readonly hasDocument?: () => boolean;
  /** Present only while the editor mount can run a code cell. */
  readonly code?: CodeCellHost;
  /** Present while the mounted editor can render chart frames. */
  readonly frame?: (request: PreviewFrameSpec, signal?: AbortSignal) => Promise<PreviewFrameImage>;
  /** Present while the mounted editor can render a frame from a detached preview chart. */
  readonly frameForChart?: (
    chart: Chart,
    request: PreviewFrameSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameImage>;
  /** Present while the mounted editor can sample structured chart frame data. */
  readonly frameData?: (
    request: PreviewFrameDataSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameDataResult>;
  /** Rechecks the user's code-execution consent for direct frame requests. */
  readonly enabled?: () => boolean;
  /** Rechecks the user's AI access mode (`off` | `read` | `write`) for script writes. */
  readonly accessMode?: () => CodeCellAccessMode;
  /** Supplies the active editor session for detached workbench script previews. */
  readonly session?: () => EditorSession | null;
  /** Optional override for the `allowScriptWrite` policy gate. */
  readonly allowScriptWrite?: () => boolean;
}

export interface CodeCellResponse<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: {
    readonly code: string;
    readonly message?: string;
    readonly details?: unknown;
  };
  readonly revisions: CodeCellRevisions | null;
}

export interface CodeCellAdapter {
  readonly handle: (request: unknown, signal?: AbortSignal) => Promise<CodeCellResponse<unknown>>;
}

/** Freeze the revision triple returned by the editor state seam. */
function revisionsFrom(state: CodeCellDocumentState): CodeCellRevisions {
  return Object.freeze({
    chartFingerprint: state.revisions.chartFingerprint,
    diskSnapshot: state.revisions.diskSnapshot,
    generation: state.revisions.generation,
  });
}

type Parsed<T> = { readonly ok: true; readonly value?: T } | { readonly ok: false };

/** Parse the optional revision pin accepted by a cell request. */
function parseRevisionPin(value: unknown): Parsed<Partial<CodeCellRevisions>> {
  if (value === undefined) {
    return { ok: true };
  }
  if (!isRecord(value)) {
    return { ok: false };
  }
  for (const key of ["chartFingerprint", "diskSnapshot"] as const) {
    const revision = value[key];
    if (revision !== undefined && revision !== null && typeof revision !== "string") {
      return { ok: false };
    }
  }
  const generation = value.generation;
  if (
    generation !== undefined &&
    (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0)
  ) {
    return { ok: false };
  }
  return { ok: true, value: value as Partial<CodeCellRevisions> };
}

interface CodeCellRunParams {
  readonly source: string;
  readonly profile?: CodeCellProfile;
  readonly args?: unknown;
  readonly expected?: Partial<CodeCellRevisions>;
  readonly timeoutMs?: number;
}

/** Validate the public request envelope before starting a sandbox. */
function codeCellRunOptions(value: unknown): CodeCellRunParams | null {
  if (!isRecord(value) || typeof value.source !== "string" || !value.source.trim()) {
    return null;
  }
  const profile = value.profile;
  if (profile !== undefined && !isCodeCellProfile(profile)) {
    return null;
  }
  if (value.args !== undefined && value.args !== null && typeof value.args !== "object") {
    return null;
  }
  if (
    value.timeoutMs !== undefined &&
    (typeof value.timeoutMs !== "number" ||
      !Number.isSafeInteger(value.timeoutMs) ||
      value.timeoutMs < 1_000 ||
      value.timeoutMs > 20_000)
  ) {
    return null;
  }
  const expected = parseRevisionPin(value.expected);
  if (!expected.ok) {
    return null;
  }
  return {
    source: value.source,
    ...(profile !== undefined ? { profile } : {}),
    ...(value.args !== undefined ? { args: value.args } : {}),
    ...(expected.value ? { expected: expected.value } : {}),
    ...(value.timeoutMs !== undefined ? { timeoutMs: value.timeoutMs as number } : {}),
  };
}

/**
 * Codes that the HTTP transport elevates to a non-200 transport envelope.
 * Script and execution outcomes (syntax, exception, capabilityDenied, timeout,
 * cancelled, runtime) stay in the structured HTTP 200 `CodeCellResult` so top-
 * level `logs` and timing remain intact.
 */
const CELL_RUN_TRANSPORT_CODES: Partial<Record<CodeCellErrorCode, string>> = Object.freeze({
  disabled: "disabled",
  invalid_request: "invalid_request",
  stale_read: "stale_read",
  busy: "busy",
  too_large: "too_large",
});

/** Error codes preserved verbatim when a `cell.frameData` callback rejects. */
const FRAME_DATA_ERROR_CODES = new Set([
  "disabled",
  "invalid_request",
  "stale_read",
  "busy",
  "cancelled",
  "too_large",
  "unavailable",
  "runtime",
  "not_found",
  "timeout",
  "failed",
]);

/** Whether a rejection represents an abort from any realm or structured object. */
function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (isRecord(error) && error.name === "AbortError")
  );
}

/** Extract a human-readable message from an Error, structured error object, or primitive. */
function errorMessage(error: unknown, fallback?: string): string {
  if (error instanceof Error) {
    return error.message || fallback || error.name;
  }
  if (isRecord(error) && typeof error.message === "string" && error.message.length > 0) {
    return error.message;
  }
  return fallback ?? String(error);
}

/** Read the latest document revisions without throwing if the state seam tore down. */
function safeRevisions(
  options: CodeCellAdapterOptions,
  fallback: CodeCellRevisions,
): CodeCellRevisions {
  try {
    return revisionsFrom(options.state());
  } catch {
    return fallback;
  }
}

/** Map a thrown frame-data error onto a Code Cell transport error code. */
function frameDataErrorCode(error: unknown): string {
  if (isRecord(error) && typeof error.code === "string" && FRAME_DATA_ERROR_CODES.has(error.code)) {
    return error.code;
  }
  if (error instanceof RangeError || (isRecord(error) && error.name === "RangeError")) {
    return "invalid_request";
  }
  return "runtime";
}

/** Build a failed response with the current editor revisions. */
function failure(
  code: string,
  revisions: CodeCellRevisions | null,
  message?: string,
  details?: unknown,
): CodeCellResponse<never> {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code,
      ...(message ? { message } : {}),
      ...(details === undefined ? {} : { details }),
    }),
    revisions,
  });
}

/** Run one cell after checking its optimistic-concurrency pin and abort state. */
async function runCell(
  options: CodeCellAdapterOptions,
  params: CodeCellRunParams,
  current: CodeCellRevisions,
  signal?: AbortSignal,
): Promise<CodeCellResponse<CodeCellResult>> {
  if (!options.code) {
    return failure("disabled", current, "Code execution is unavailable");
  }
  if (signal?.aborted) {
    return failure("cancelled", current, "Code cell was cancelled");
  }
  const conflicts = revisionConflicts(params.expected, current);
  if (conflicts.length) {
    return failure("stale_read", current, "Code cell base revision is stale", {
      conflicts,
      expected: params.expected,
      current,
    });
  }
  try {
    const result = await options.code.run(
      {
        source: params.source,
        ...(params.profile !== undefined ? { profile: params.profile } : {}),
        ...(params.args !== undefined ? { args: params.args } : {}),
        ...(params.expected !== undefined ? { expected: params.expected } : {}),
        ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
      },
      signal,
    );
    const after = safeRevisions(options, current);
    if (result.error) {
      const code = CELL_RUN_TRANSPORT_CODES[result.error.code];
      if (code) {
        return failure(code, after, result.error.message, result);
      }
    } else if (signal?.aborted) {
      return failure("cancelled", after, "Code cell was cancelled");
    }
    return Object.freeze({ ok: true, value: result, revisions: after });
  } catch (error) {
    const after = safeRevisions(options, current);
    if (signal?.aborted || isAbortError(error)) {
      return failure("cancelled", after, errorMessage(error, "Code cell was cancelled"));
    }
    return failure("failed", after, errorMessage(error));
  }
}

/** Build the HTTP-facing Code Cell adapter for one mounted editor. */
export function createCodeCellAdapter(options: CodeCellAdapterOptions): CodeCellAdapter {
  const handle = async (
    request: unknown,
    signal?: AbortSignal,
  ): Promise<CodeCellResponse<unknown>> => {
    let current: CodeCellRevisions;
    try {
      current = revisionsFrom(options.state());
    } catch (error) {
      return failure("failed", null, error instanceof Error ? error.message : String(error));
    }
    if (!isRecord(request) || typeof request.method !== "string") {
      return failure("invalid_request", current, "Code Cell request must contain a method");
    }
    if (request.method === "cell.guide") {
      if (request.params !== undefined) {
        return failure("invalid_request", current, "cell.guide does not accept params");
      }
      return Object.freeze({
        ok: true,
        value: Object.freeze({ text: getCodeCellGuide() }),
        revisions: current,
      });
    }
    if (request.method === "chart.schema") {
      const kind =
        isRecord(request.params) && typeof request.params.kind === "string"
          ? request.params.kind
          : "chart";
      if (kind !== "chart") {
        return failure("invalid_request", current, "Unknown chart schema kind");
      }
      return Object.freeze({
        ok: true,
        value: chartSchema(kind as ChartSchemaKind),
        revisions: current,
      });
    }
    if (request.method === "chart.inspect") {
      const params = isRecord(request.params) ? request.params : {};
      const result = await chartApi.inspect(params);
      return result.ok
        ? Object.freeze({ ok: true, value: result.value, revisions: current })
        : failure(result.error.code, current, result.error.message);
    }
    if (request.method === "scripts.extensions") {
      return Object.freeze({
        ok: true,
        value: Object.freeze({ scripts: scriptsApi.listExtensions() }),
        revisions: current,
      });
    }
    if (request.method === "scripts.previewExtension") {
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (options.hasDocument && !options.hasDocument()) {
        return failure("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        reportAiRoomBlock("scripts.previewExtension");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      const params = isRecord(request.params) ? request.params : {};
      const key = typeof params.key === "string" ? params.key.trim() : "";
      if (!key) {
        return failure("invalid_request", current, "An Extension script key is required");
      }
      const values = isRecord(params.values) ? params.values : {};
      const preview = await scriptsApi.previewExtension(key, values);
      return Object.freeze({ ok: true, value: preview, revisions: current });
    }
    if (request.method === "media.render") {
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (options.hasDocument && !options.hasDocument()) {
        return failure("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        reportAiRoomBlock("media.render");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (
        !isRecord(request.params) ||
        (request.params.kind !== "frame" &&
          request.params.kind !== "data" &&
          request.params.kind !== "clip" &&
          request.params.kind !== "audio") ||
        !isRecord(request.params.request)
      ) {
        return failure("invalid_request", current, "media.render parameters are invalid");
      }
      const result = media.render(request.params as unknown as MediaRenderRequest);
      return result.ok
        ? Object.freeze({ ok: true, value: result.value, revisions: current })
        : failure(result.error.code, current, result.error.message);
    }
    if (request.method === "media.job" || request.method === "media.cancel") {
      const params = isRecord(request.params) ? request.params : {};
      const jobId = typeof params.jobId === "string" ? params.jobId : "";
      if (!jobId) {
        return failure("invalid_request", current, "A media job id is required");
      }
      const result = request.method === "media.job" ? media.job(jobId) : media.cancel(jobId);
      return result.ok
        ? Object.freeze({ ok: true, value: result.value, revisions: current })
        : failure(result.error.code, current, result.error.message);
    }
    if (request.method === "media.artifact") {
      const params = isRecord(request.params) ? request.params : {};
      const artifactId = typeof params.artifactId === "string" ? params.artifactId : "";
      if (!artifactId) {
        return failure("invalid_request", current, "A media artifact id is required");
      }
      const result = media.artifact(artifactId);
      return result.ok
        ? Object.freeze({ ok: true, value: result.value, revisions: current })
        : failure(result.error.code, current, result.error.message);
    }
    if (request.method === "workbench.compile") {
      if (aiRoomBlocked()) {
        reportAiRoomBlock("workbench.compile");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (!isRecord(request.params)) {
        return failure("invalid_request", current, "workbench.compile requires an object payload");
      }
      const compiled = compileWorkbenchScript(request.params as WorkbenchScriptInteropInput);
      return Object.freeze({
        ok: true,
        value: Object.freeze(compiled),
        revisions: current,
      });
    }
    if (request.method === "workbench.authorizeSave") {
      if (aiRoomBlocked()) {
        reportAiRoomBlock("workbench.authorizeSave");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!isRecord(request.params)) {
        return failure(
          "invalid_request",
          current,
          "workbench.authorizeSave requires an object payload",
        );
      }
      const auth = authorizeWorkbenchScriptSave(request.params as WorkbenchScriptInteropInput, {
        codeEnabled: options.enabled,
        accessMode: options.accessMode,
        allowScriptWrite: options.allowScriptWrite,
      });
      if (!auth.ok) {
        return failure(auth.error.code, current, auth.error.message, auth.error.details);
      }
      return Object.freeze({
        ok: true,
        value: Object.freeze(auth),
        revisions: current,
      });
    }
    if (request.method === "workbench.preview") {
      if (aiRoomBlocked()) {
        reportAiRoomBlock("workbench.preview");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (options.hasDocument && !options.hasDocument()) {
        return failure("unavailable", current, "No chart document is open");
      }
      if (!isRecord(request.params)) {
        return failure("invalid_request", current, "workbench.preview requires an object payload");
      }
      const preview = await previewWorkbenchScript(request.params as WorkbenchScriptInteropInput, {
        session: options.session ? options.session() : undefined,
        ...(options.frameForChart ? { captureFrameForChart: options.frameForChart } : {}),
        ...(options.frame ? { captureFrame: options.frame } : {}),
        signal,
      });
      return Object.freeze({
        ok: true,
        value: Object.freeze(preview),
        revisions: current,
      });
    }
    if (request.method === "cell.frame") {
      if (aiRoomBlocked()) {
        reportAiRoomBlock("cell.frame");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (options.hasDocument && !options.hasDocument()) {
        return failure("unavailable", current, "No chart document is open");
      }
      if (!options.frame) {
        return failure("unavailable", current, "Frame rendering is unavailable");
      }
      let spec: PreviewFrameSpec;
      try {
        spec = normalizePreviewFrameRequest(request.params);
      } catch (error) {
        return failure(
          "invalid_request",
          current,
          error instanceof Error ? error.message : String(error),
        );
      }
      try {
        const frame = await options.frame(spec, signal);
        const after = safeRevisions(options, current);
        return Object.freeze({
          ok: true,
          value: Object.freeze(frame),
          revisions: after,
        });
      } catch (error) {
        const after = safeRevisions(options, current);
        if (signal?.aborted || isAbortError(error)) {
          return failure("cancelled", after, errorMessage(error, "Frame capture was cancelled"));
        }
        return failure("runtime", after, errorMessage(error));
      }
    }
    if (request.method === "cell.frameData") {
      if (aiRoomBlocked()) {
        reportAiRoomBlock("cell.frameData");
        return failure("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (options.enabled && !options.enabled()) {
        return failure("disabled", current, "Code execution is unavailable");
      }
      if (options.hasDocument && !options.hasDocument()) {
        return failure("unavailable", current, "No chart document is open");
      }
      if (!options.frameData) {
        return failure("unavailable", current, "Frame data sampling is unavailable");
      }
      let spec: PreviewFrameDataSpec;
      try {
        spec = normalizePreviewFrameDataRequest(request.params);
      } catch (error) {
        return failure("invalid_request", current, errorMessage(error));
      }
      if (signal?.aborted) {
        return failure("cancelled", current, "Frame data request was cancelled");
      }
      try {
        const data = await options.frameData(spec, signal);
        const after = safeRevisions(options, current);
        if (signal?.aborted) {
          return failure("cancelled", after, "Frame data request was cancelled");
        }
        if (options.hasDocument && !options.hasDocument()) {
          return failure("unavailable", after, "No chart document is open");
        }
        if (!isRecord(data)) {
          return failure("runtime", after, "Frame data sampler returned an invalid payload");
        }
        return Object.freeze({
          ok: true,
          value: frozenPreviewFrameDataResult(data),
          revisions: after,
        });
      } catch (error) {
        const after = safeRevisions(options, current);
        if (signal?.aborted || isAbortError(error)) {
          return failure(
            "cancelled",
            after,
            errorMessage(error, "Frame data request was cancelled"),
          );
        }
        const details = isRecord(error) && "details" in error ? error.details : undefined;
        return failure(frameDataErrorCode(error), after, errorMessage(error), details);
      }
    }
    if (request.method !== "cell.run") {
      return failure(
        "method_not_allowed",
        current,
        `Code Cell method is not available: ${request.method}`,
      );
    }
    if (options.hasDocument && !options.hasDocument()) {
      return failure("unavailable", current, "No chart document is open");
    }
    const params = codeCellRunOptions(request.params);
    if (!params) {
      return failure("invalid_request", current, "cell.run parameters are invalid");
    }
    return runCell(options, params, current, signal);
  };

  return Object.freeze({ handle });
}
