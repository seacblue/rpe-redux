/* eslint-disable max-lines -- this adapter owns the complete transport-neutral MCP method table. */
/**
 * Transport-neutral MCP request adapter for the mounted editor.
 *
 * The loopback WebSocket bridge forwards one JSON-RPC request to `handle`.
 * Chart reads come from the detached read model; writes go through the
 * document coordinator with optimistic revisions and the AI write policy.
 * Preview, media, inspection, extension, and workbench methods reuse the same
 * mounted editor services without executing arbitrary code.
 */
import type {
  ChartApi,
  ChartReadCollection,
  ChartReadFilterOptions,
  ChartReadPage,
  ChartReadPageOptions,
  ChartReadState,
} from "../chart/api.ts";
import type {
  ChangeResult,
  DocumentChangeCoordinator,
  DocumentCoordinationState,
} from "../document/changeCoordinator.ts";
import type {
  ChartTransactionPreviewResult,
  ChartTransactionResult,
  TransactionIssue,
} from "../transaction/contract.ts";
import type { HistoryEntryOrigin } from "../session/history.ts";
import type { DocumentRevisions } from "../../contracts/revisions.ts";
import { revisionConflicts } from "../../contracts/revisions.ts";
import { isRecord } from "../../utils/guards.ts";
import { getMcpGuide } from "./guide.ts";
import type { McpAccessMode } from "../../mcp/enabled.ts";
import type { EditorSession } from "../session/session.ts";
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
import {
  authorizeWorkbenchScriptSave,
  compileWorkbenchScript,
  previewWorkbenchScript,
  type WorkbenchScriptInteropInput,
} from "./workbenchScriptInterop.ts";
import { clearActiveMcpProposal, setActiveMcpProposal } from "./proposal.ts";
import {
  PROPOSAL_SECTION_IDS,
  proposalSectionsFromRequest,
  recordAiProposalRequest,
  supersedePendingAiProposalRequests,
  updateAiProposalRequest,
  type ProposalSectionId,
} from "./aiSessions.ts";
import { buildChartTransformRequest, type ChartTransformAction } from "./chartTransform.ts";
import { AI_ROOM_BLOCKED_MESSAGE, aiRoomBlocked } from "../../mcp/roomGate.ts";
import { media, type MediaRenderRequest } from "../../api/media.ts";
import { chartSchema, type ChartSchemaKind } from "../../api/chartSchema.ts";
import { chart as chartApi } from "../../api/chart.ts";
import { scripts as scriptsApi } from "../../api/scripts.ts";
import { playback as playbackApi } from "../../api/playback.ts";
import { selection as selectionApi } from "../../api/selection.ts";
import { transaction as transactionApi } from "../../api/transaction.ts";

export type McpRevisions = DocumentRevisions;

export type McpDocumentState = Pick<
  DocumentCoordinationState,
  "lifecycle" | "operation" | "source" | "dirty"
> & {
  /** Document/file name shown by the host's document lifecycle. */
  readonly name: string;
  /** Chart `META.name`, which is what the editor window title shows. */
  readonly title: string;
  /** Local path for a file-backed document; null for a new or library document. */
  readonly path: string | null;
  readonly format: "memory" | "json" | "pez";
  readonly revisions: McpRevisions;
};

export interface McpReadParams extends ChartReadFilterOptions {
  readonly collection: ChartReadCollection;
  readonly chartFingerprint?: string | null;
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface McpValidateParams {
  readonly request: unknown;
  readonly expected?: Partial<McpRevisions>;
}

export type McpErrorCode =
  | "disabled"
  | "unavailable"
  | "invalid_request"
  | "stale_read"
  | "conflict"
  | "rejected"
  | "declined"
  | "method_not_allowed"
  | "failed"
  | "busy"
  | "timeout"
  | "cancelled"
  | "runtime";

export interface McpError {
  readonly code: McpErrorCode | string;
  readonly message?: string;
  readonly details?: unknown;
}

export interface McpResponse<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: McpError;
  readonly revisions: McpRevisions | null;
}

export interface McpHost {
  /** Live document revisions and identity; the mounted editor supplies these. */
  readonly state: () => McpDocumentState;
  /** Whether an editable or viewable chart document is currently open. */
  readonly hasDocument?: () => boolean;
  /** Present while the mounted editor can expose a detached chart read model. */
  readonly chart?: () => ChartApi | null;
  /** Validate only; the transaction owner performs the commit. */
  readonly validate: (
    request: unknown,
    revisions: McpRevisions,
  ) => ChartTransactionPreviewResult | Promise<ChartTransactionPreviewResult>;
  readonly transaction: McpTransactionHost;
  readonly aiPolicy?: (request: unknown) => readonly TransactionIssue[];
  /** Present while the editor mount can render chart frames. */
  readonly frame?: (request: PreviewFrameSpec, signal?: AbortSignal) => Promise<PreviewFrameImage>;
  /** Present while the mounted editor can render a frame from a detached preview chart. */
  readonly frameForChart?: (
    chart: import("../../global/chart/chart.ts").Chart,
    request: PreviewFrameSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameImage>;
  /** Present while the mounted editor can sample structured chart frame data. */
  readonly frameData?: (
    request: PreviewFrameDataSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameDataResult>;
}

export interface McpTransactionOrigin {
  readonly clientId?: string;
  readonly requestId?: string;
}

export interface McpTransactionApplyContext {
  readonly expectedChartFingerprint: string;
  readonly origin: HistoryEntryOrigin;
}

export interface McpTransactionHost {
  readonly coordinator: Pick<DocumentChangeCoordinator, "submit" | "trackPending">;
  readonly apply: (
    request: unknown,
    context: McpTransactionApplyContext,
  ) => ChartTransactionResult | Promise<ChartTransactionResult>;
  /** Retain one diffed transaction preview without committing it. */
  readonly preview?: (
    request: unknown,
  ) => ChartTransactionPreviewResult | Promise<ChartTransactionPreviewResult>;
  /** Commit one retained transaction preview by preview id. */
  readonly applyPreview?: (
    previewId: string,
    context: McpTransactionApplyContext,
  ) => ChartTransactionResult | Promise<ChartTransactionResult>;
  /** Cancel one retained transaction preview. */
  readonly cancelPreview?: (previewId: string) => boolean;
}

export interface McpAdapterOptions extends McpHost {
  /** A boolean or a live probe; the Settings toggle is the consent boundary. */
  readonly enabled?: boolean | (() => boolean);
  /** Room authorization: false blocks chart.apply without touching the session. */
  readonly writeAllowed?: () => boolean;
  /** Rechecks the user's AI access mode (`off` | `read` | `write`) for script writes. */
  readonly accessMode?: () => McpAccessMode;
  /** Optional override for the `allowScriptWrite` policy gate. */
  readonly allowScriptWrite?: () => boolean;
  /** Supplies the active editor session for detached workbench script previews. */
  readonly session?: () => EditorSession | null;
  /** Current visible timeline beat range, or null while no timeline is mounted. */
  readonly viewport?: () => { readonly startBeat: number; readonly endBeat: number } | null;
}

export interface McpAdapter {
  readonly handle: (request: unknown, signal?: AbortSignal) => Promise<McpResponse<unknown>>;
}

/** True for one of the readable chart collections. */
function isCollection(value: unknown): value is ChartReadCollection {
  return (
    value === "metadata" ||
    value === "timing" ||
    value === "lines" ||
    value === "notes" ||
    value === "events"
  );
}

/** Freezes the revision triple carried by an MCP response. */
function revisionsFrom(state: McpDocumentState): McpRevisions {
  return Object.freeze({
    chartFingerprint: state.revisions.chartFingerprint,
    diskSnapshot: state.revisions.diskSnapshot,
    generation: state.revisions.generation,
  });
}

/** Combines chart-read revisions with the document's disk snapshot. */
function chartRevisions(state: McpRevisions, chartState: ChartReadState): McpRevisions {
  return Object.freeze({
    chartFingerprint: chartState.chartFingerprint,
    diskSnapshot: state.diskSnapshot,
    generation: chartState.generation,
  });
}

/** True when all three revision fields are equal. */
function sameRevisions(left: McpRevisions, right: McpRevisions): boolean {
  return (
    left.chartFingerprint === right.chartFingerprint &&
    left.diskSnapshot === right.diskSnapshot &&
    left.generation === right.generation
  );
}

/** Builds a frozen failed response with optional message and details. */
function failure(
  code: string,
  revisions: McpRevisions | null,
  message?: string,
  details?: unknown,
): McpResponse<never> {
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

/** Builds a frozen successful response. */
function success<T>(value: T, revisions: McpRevisions): McpResponse<T> {
  return Object.freeze({ ok: true, value, revisions });
}

/** Chooses the revisions a chart-read page reports. */
function pageRevisions(current: McpRevisions, page: ChartReadPage<unknown>): McpRevisions {
  if (page.status === "ok") {
    return chartRevisions(current, page);
  }
  if (page.status === "stale_read") {
    return Object.freeze({
      chartFingerprint: page.currentFingerprint,
      diskSnapshot: current.diskSnapshot,
      generation: page.currentGeneration,
    });
  }
  return current;
}

/** Validates chart.read parameters; null means an invalid request. */
function readOptions(value: unknown): McpReadParams | null {
  if (!isRecord(value) || !isCollection(value.collection)) {
    return null;
  }
  if (
    value.chartFingerprint !== undefined &&
    value.chartFingerprint !== null &&
    typeof value.chartFingerprint !== "string"
  ) {
    return null;
  }
  if (value.cursor !== undefined && value.cursor !== null && typeof value.cursor !== "string") {
    return null;
  }
  if (value.limit !== undefined && typeof value.limit !== "number") {
    return null;
  }
  return {
    collection: value.collection,
    chartFingerprint: value.chartFingerprint as string | null | undefined,
    cursor: value.cursor as string | null | undefined,
    limit: value.limit as number | undefined,
    ...(value.lineId !== undefined ? { lineId: value.lineId as McpReadParams["lineId"] } : {}),
    ...(value.lineIndex !== undefined ? { lineIndex: value.lineIndex as number } : {}),
    ...(value.lineIds !== undefined ? { lineIds: value.lineIds as McpReadParams["lineIds"] } : {}),
    ...(value.lineIndices !== undefined
      ? { lineIndices: value.lineIndices as readonly number[] }
      : {}),
    ...(value.fromBeat !== undefined
      ? { fromBeat: value.fromBeat as number | readonly number[] }
      : {}),
    ...(value.toBeat !== undefined ? { toBeat: value.toBeat as number | readonly number[] } : {}),
    ...(value.fromSeconds !== undefined ? { fromSeconds: value.fromSeconds as number } : {}),
    ...(value.toSeconds !== undefined ? { toSeconds: value.toSeconds as number } : {}),
    ...(value.eventType !== undefined ? { eventType: value.eventType as string } : {}),
    ...(value.layer !== undefined ? { layer: value.layer as number | "extended" } : {}),
    ...(value.noteType !== undefined ? { noteType: value.noteType as number } : {}),
  };
}

type Parsed<T> = { readonly ok: true; readonly value?: T } | { readonly ok: false };

/** Parse the optional revision pin shared by validation. */
function parseRevisionPin(value: unknown): Parsed<Partial<McpRevisions>> {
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
  return { ok: true, value: value as Partial<McpRevisions> };
}

/** Parse the optional audit origin shared by apply. */
function parseOrigin(value: unknown): Parsed<McpTransactionOrigin> {
  if (value === undefined) {
    return { ok: true };
  }
  if (!isRecord(value)) {
    return { ok: false };
  }
  for (const key of ["clientId", "requestId"] as const) {
    const field = value[key];
    if (field !== undefined && typeof field !== "string") {
      return { ok: false };
    }
  }
  return { ok: true, value: value as McpTransactionOrigin };
}

/** Validates chart.validate parameters, including the optional revision pin. */
function validateOptions(value: unknown): McpValidateParams | null {
  if (!isRecord(value) || !("request" in value)) {
    return null;
  }
  const expected = parseRevisionPin(value.expected);
  if (!expected.ok) {
    return null;
  }
  return {
    request: value.request,
    ...(expected.value ? { expected: expected.value } : {}),
  };
}

interface McpApplyParams {
  readonly request: unknown;
  readonly expectedChartFingerprint: string;
  readonly origin?: McpTransactionOrigin;
}

/** Validates chart.apply parameters; a base fingerprint is required. */
function applyOptions(value: unknown): McpApplyParams | null {
  if (!isRecord(value) || !("request" in value)) {
    return null;
  }
  if (typeof value.expectedChartFingerprint !== "string") {
    return null;
  }
  const origin = parseOrigin(value.origin);
  if (!origin.ok) {
    return null;
  }
  return {
    request: value.request,
    expectedChartFingerprint: value.expectedChartFingerprint,
    ...(origin.value ? { origin: origin.value } : {}),
  };
}

/** Builds the audit origin stored on a committed MCP history entry. */
function mcpOrigin(origin: McpTransactionOrigin | undefined): HistoryEntryOrigin {
  return Object.freeze({
    kind: "mcp",
    ...(origin?.clientId ? { clientId: origin.clientId } : {}),
    ...(origin?.requestId ? { requestId: origin.requestId } : {}),
  });
}

/** Maps a coordinated transaction result onto the MCP response shape. */
function transactionResponse(
  result: ChangeResult<ChartTransactionResult>,
  state: () => McpDocumentState,
  expectedChartFingerprint: string,
): McpResponse<ChartTransactionResult> {
  const revisions = revisionsFrom(state());
  if (result.status === "conflict") {
    return failure("conflict", revisions, "MCP transaction base fingerprint is stale", {
      expectedFingerprint: expectedChartFingerprint,
      currentFingerprint: revisions.chartFingerprint,
      conflicts: result.conflicts,
    });
  }
  if (result.status === "stale") {
    return failure("conflict", revisions, "MCP transaction document generation is stale", {
      expectedFingerprint: expectedChartFingerprint,
      currentFingerprint: revisions.chartFingerprint,
      requestedGeneration: result.requestedGeneration,
      currentGeneration: result.currentGeneration,
    });
  }
  if (result.status === "rejected") {
    return failure("rejected", revisions, result.message ?? result.reason, result);
  }
  const value = result.value;
  if (!value) {
    return failure("failed", revisions, "MCP transaction returned no result");
  }
  if (value.status === "conflict") {
    return failure("conflict", revisions, "MCP transaction commit fingerprint is stale", value);
  }
  if (value.status === "rejected" || value.status === "unavailable") {
    return failure("rejected", revisions, "MCP transaction was rejected", value);
  }
  return success(value, revisions);
}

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

/** Error codes preserved verbatim when a frame-data callback rejects. */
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

/** Map a thrown frame-data error onto an MCP transport error code. */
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
function failed(code: string, revisions: McpRevisions | null, message?: string, details?: unknown) {
  return failure(code, revisions, message, details);
}

/** Builds the transport-neutral MCP adapter over a mounted editor. */
export function createMcpAdapter(options: McpAdapterOptions): McpAdapter {
  /** Pending proposal owned by this mount; only one current preview per session. */
  let activeProposal: {
    readonly previewId: string;
    readonly expectedFingerprint: string;
    readonly expectedDiskSnapshot: string | null;
    readonly expectedGeneration: number;
    readonly label: string;
    readonly origin?: McpTransactionOrigin;
    readonly request: Record<string, unknown>;
    readonly sections: readonly ProposalSectionId[];
    readonly sessionId: string;
  } | null = null;
  /** Resolves the live consent flag. */
  const isEnabled = () =>
    typeof options.enabled === "function" ? options.enabled() : options.enabled !== false;
  const hasDocument = () => (options.hasDocument ? options.hasDocument() : true);
  const requireEnabled = () => isEnabled();
  const readRevisions = (): McpRevisions => revisionsFrom(options.state());
  const guide = () => Object.freeze({ text: getMcpGuide() });

  const handle = async (request: unknown, signal?: AbortSignal): Promise<McpResponse<unknown>> => {
    let currentState: McpDocumentState;
    try {
      currentState = options.state();
    } catch (error) {
      return failed("failed", null, errorMessage(error));
    }
    const current = revisionsFrom(currentState);
    if (!isRecord(request) || typeof request.method !== "string") {
      return failed("invalid_request", current, "MCP request must contain a method");
    }
    const method = request.method;

    if (method === "mcp.guide" || method === "cell.guide") {
      if (request.params !== undefined) {
        return failed("invalid_request", current, `${method} does not accept params`);
      }
      return success(guide(), current);
    }

    if (method === "chart.schema") {
      const kind =
        isRecord(request.params) && typeof request.params.kind === "string"
          ? request.params.kind
          : "chart";
      if (kind !== "chart" && kind !== "transaction" && kind !== "script") {
        return failed("invalid_request", current, "Unknown chart schema kind");
      }
      return success(chartSchema(kind as ChartSchemaKind), current);
    }

    if (method === "history.undoSelf") {
      if (!isRecord(request.params)) {
        return failed("invalid_request", current, "history.undoSelf requires an object payload");
      }
      if (options.writeAllowed && !options.writeAllowed()) {
        return failed("rejected", current, "The active room role is read-only");
      }
      const params = request.params;
      const result = transactionApi.undoSelf({
        ...(typeof params.entryId === "number" ? { entryId: params.entryId } : {}),
        ...(typeof params.requestId === "string" ? { requestId: params.requestId } : {}),
        ...(typeof params.clientId === "string" ? { clientId: params.clientId } : {}),
      });
      if (!result.ok) {
        return failed(result.error.code, current, result.error.message);
      }
      return success(result.value, current);
    }

    if (!isEnabled()) {
      return failed("disabled", current, "MCP access is disabled in Settings");
    }

    if (method === "document.state") {
      if (request.params !== undefined) {
        return failed("invalid_request", current, "document.state does not accept params");
      }
      return success(Object.freeze({ ...currentState, revisions: current }), current);
    }

    if (method === "editor.context") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      const selection = selectionApi.state();
      if (!selection.ok) {
        return failed(selection.error.code, current, selection.error.message);
      }
      const playback = playbackApi.state();
      if (!playback.ok) {
        return failed(playback.error.code, current, playback.error.message);
      }
      const history = transactionApi.history();
      const session = options.session?.() ?? null;
      const historyEntries = session?.history.entries();
      /** Keep only the small fields an AI caller needs for recent-edit context. */
      const recentEntries = (
        entries: readonly import("../session/history.ts").HistoryEntrySummary[] | undefined,
      ) =>
        Object.freeze(
          (entries ?? [])
            .slice(-5)
            .reverse()
            .map((entry) =>
              Object.freeze({
                id: entry.id,
                label: entry.label,
                at: entry.at,
                affectedCount: entry.affectedCount,
                ...(entry.beatRange ? { beatRange: Object.freeze({ ...entry.beatRange }) } : {}),
                ...(entry.origin ? { origin: Object.freeze({ ...entry.origin }) } : {}),
              }),
            ),
        );
      return success(
        Object.freeze({
          selection: selection.value,
          playback: playback.value,
          history: history.ok
            ? Object.freeze({
                ...history.value,
                undoEntries: recentEntries(historyEntries?.undo),
                redoEntries: recentEntries(historyEntries?.redo),
                lastEditBeatRange: session?.lastEditBeatRange
                  ? Object.freeze({ ...session.lastEditBeatRange })
                  : null,
              })
            : null,
          viewport: options.viewport?.() ? Object.freeze({ ...options.viewport() }) : null,
        }),
        current,
      );
    }

    if (method === "chart.summary") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      const chart = options.chart?.();
      if (!chart) {
        return failed("unavailable", current, "No editor chart runtime connected");
      }
      return success(
        Object.freeze({
          metadata: chart.metadata(),
          range: chart.range(),
          lineGroups: chart.lineGroups(),
          lineSummaries: chart.lineSummaries(),
          resources: chart.resources(),
          revisions: current,
        }),
        current,
      );
    }

    if (method === "chart.read") {
      const params = readOptions(request.params);
      if (!params) {
        return failed("invalid_request", current, "chart.read requires a collection");
      }
      const chart = options.chart?.();
      if (!chart) {
        return failed("unavailable", current, "No editor chart runtime connected");
      }
      let page: ChartReadPage<unknown>;
      try {
        page = chart.read(
          params.collection,
          params as ChartReadPageOptions,
        ) as ChartReadPage<unknown>;
      } catch (error) {
        return failed("failed", current, errorMessage(error));
      }
      const observed = pageRevisions(current, page);
      if (page.status === "invalid_request") {
        return failed("invalid_request", observed, "Invalid chart read cursor", page);
      }
      if (page.status === "stale_read") {
        return failed("stale_read", observed, "Chart read cursor is stale", page);
      }
      return success(page, observed);
    }

    if (method === "chart.validate") {
      const params = validateOptions(request.params);
      if (!params) {
        return failed("invalid_request", current, "chart.validate requires a request");
      }
      const conflicts = revisionConflicts(params.expected, current);
      if (conflicts.length) {
        return failed("stale_read", current, "Validation base revision is stale", {
          conflicts,
          expected: params.expected,
          current,
        });
      }
      if (!options.chart?.()) {
        return failed("unavailable", current, "No editor chart runtime connected");
      }
      const restricted = options.aiPolicy?.(params.request) ?? [];
      if (restricted.length) {
        return success(
          Object.freeze({
            status: "rejected",
            affectedObjectIds: Object.freeze([]),
            issues: restricted,
          }),
          current,
        );
      }
      try {
        const result = await options.validate(params.request, current);
        const after = readRevisions();
        if (!sameRevisions(current, after)) {
          return failed("stale_read", after, "Document changed during validation", {
            requested: current,
            current: after,
          });
        }
        return success(
          Object.freeze({
            status: result.status,
            affectedObjectIds: result.affectedObjectIds,
            issues: result.issues,
          }),
          current,
        );
      } catch (error) {
        return failed("failed", current, errorMessage(error));
      }
    }

    if (method === "chart.apply") {
      const params = applyOptions(request.params);
      if (!params) {
        return failed(
          "invalid_request",
          current,
          "chart.apply requires request and expectedChartFingerprint",
        );
      }
      if (options.writeAllowed && !options.writeAllowed()) {
        return failed("rejected", current, "The active room role is read-only");
      }
      const restricted = options.aiPolicy?.(params.request) ?? [];
      if (restricted.length) {
        return failed(
          "rejected",
          current,
          "The request is restricted by the user's AI access settings",
          { issues: restricted },
        );
      }
      const origin = mcpOrigin(params.origin);
      const pending = options.transaction.coordinator.trackPending({
        kind: "mcp",
        origin: { ...origin },
        base: {
          chartFingerprint: params.expectedChartFingerprint,
          diskSnapshot: current.diskSnapshot,
          generation: current.generation,
        },
        payload: params.request,
      });
      try {
        const queued = await options.transaction.coordinator.submit<ChartTransactionResult>({
          kind: "mcp",
          pendingId: pending.change.id,
          origin: { ...origin },
          payload: params.request,
          expected: {
            chartFingerprint: params.expectedChartFingerprint,
            diskSnapshot: current.diskSnapshot,
            generation: current.generation,
          },
          run: async () => {
            const value = await options.transaction.apply(params.request, {
              expectedChartFingerprint: params.expectedChartFingerprint,
              origin,
            });
            return {
              status: "accepted",
              value,
              revisions:
                value.status === "committed"
                  ? { chartFingerprint: value.afterFingerprint }
                  : undefined,
            };
          },
        });
        const response = transactionResponse(
          queued,
          options.state,
          params.expectedChartFingerprint,
        );
        if (response.ok) {
          activeProposal = null;
          clearActiveMcpProposal();
          supersedePendingAiProposalRequests();
        }
        return response;
      } finally {
        pending.release();
      }
    }

    if (method === "chart.transform") {
      if (!isRecord(request.params) || typeof request.params.action !== "string") {
        return failed("invalid_request", current, "chart.transform requires action and beat range");
      }
      const params = request.params;
      const actions: readonly ChartTransformAction[] = ["mirror", "quantize", "shift", "repeat"];
      if (!actions.includes(params.action as ChartTransformAction)) {
        return failed("invalid_request", current, "Unsupported chart.transform action");
      }
      if (typeof params.expectedChartFingerprint !== "string") {
        return failed(
          "invalid_request",
          current,
          "chart.transform requires expectedChartFingerprint",
        );
      }
      const chart = options.chart?.();
      if (!chart) {
        return failed("unavailable", current, "No editor chart runtime connected");
      }
      const lineIndices =
        params.lineIndices === undefined
          ? undefined
          : Array.isArray(params.lineIndices) &&
              params.lineIndices.every(
                (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
              )
            ? (params.lineIndices as number[])
            : null;
      if (lineIndices === null) {
        return failed("invalid_request", current, "lineIndices must be non-negative integers");
      }
      if (
        params.grid !== undefined &&
        typeof params.grid !== "number" &&
        !Array.isArray(params.grid)
      ) {
        return failed("invalid_request", current, "grid must be a beat number or triple");
      }
      if (
        params.deltaBeat !== undefined &&
        typeof params.deltaBeat !== "number" &&
        !Array.isArray(params.deltaBeat)
      ) {
        return failed("invalid_request", current, "deltaBeat must be a beat number or triple");
      }
      if (params.count !== undefined && typeof params.count !== "number") {
        return failed("invalid_request", current, "count must be an integer");
      }
      const built = buildChartTransformRequest(chart, {
        action: params.action as ChartTransformAction,
        fromBeat: params.fromBeat as number | readonly number[],
        toBeat: params.toBeat as number | readonly number[],
        ...(params.grid === undefined ? {} : { grid: params.grid as number | readonly number[] }),
        ...(params.deltaBeat === undefined
          ? {}
          : { deltaBeat: params.deltaBeat as number | readonly number[] }),
        ...(params.count === undefined ? {} : { count: params.count as number }),
        ...(lineIndices === undefined ? {} : { lineIndices }),
        ...(typeof params.label === "string" ? { label: params.label } : {}),
      });
      if (!built.ok) {
        return failed("invalid_request", current, built.message);
      }
      return handle({
        method: "proposal.create",
        params: {
          request: built.request,
          expectedChartFingerprint: params.expectedChartFingerprint,
          label: typeof params.label === "string" ? params.label : built.summary,
          ...(params.origin === undefined ? {} : { origin: params.origin }),
        },
      });
    }

    if (method === "proposal.create") {
      if (
        !isRecord(request.params) ||
        !("request" in request.params) ||
        !isRecord(request.params.request)
      ) {
        return failed("invalid_request", current, "proposal.create requires a transaction request");
      }
      const params = request.params;
      const proposalRequest = params.request as Record<string, unknown>;
      if (options.writeAllowed && !options.writeAllowed()) {
        return failed("rejected", current, "The active room role is read-only");
      }
      if (!options.transaction.preview) {
        return failed("unavailable", current, "Transaction proposals are unavailable");
      }
      if (
        typeof params.expectedChartFingerprint === "string" &&
        params.expectedChartFingerprint !== current.chartFingerprint
      ) {
        return failed("conflict", current, "Proposal base fingerprint is stale", {
          conflicts: ["chartFingerprint"],
          expectedFingerprint: params.expectedChartFingerprint,
          currentFingerprint: current.chartFingerprint,
        });
      }
      if (current.chartFingerprint === null) {
        return failed("unavailable", current, "The active chart has no fingerprint yet");
      }
      const origin = parseOrigin(params.origin);
      if (!origin.ok) {
        return failed("invalid_request", current, "proposal.create origin must contain string ids");
      }
      const restricted = options.aiPolicy?.(proposalRequest) ?? [];
      if (restricted.length) {
        return failed(
          "rejected",
          current,
          "The proposal is restricted by the user's AI access settings",
          { issues: restricted },
        );
      }
      let preview: ChartTransactionPreviewResult;
      try {
        preview = await options.transaction.preview(proposalRequest);
      } catch (error) {
        return failed("failed", current, errorMessage(error));
      }
      const after = readRevisions();
      if (!sameRevisions(current, after)) {
        return failed("stale_read", after, "Document changed during proposal validation", {
          requested: current,
          current: after,
        });
      }
      if (preview.status === "rejected" || preview.status === "unavailable" || !preview.previewId) {
        return failed("rejected", current, "Proposal was rejected by the editor", preview);
      }
      const label =
        typeof params.label === "string" && params.label.trim()
          ? params.label.trim()
          : "AI chart proposal";
      const requestSections = proposalSectionsFromRequest(proposalRequest);
      const sessionId = origin.value?.clientId?.trim() || "unassigned";
      activeProposal = Object.freeze({
        previewId: preview.previewId,
        expectedFingerprint: current.chartFingerprint,
        expectedDiskSnapshot: current.diskSnapshot,
        expectedGeneration: current.generation,
        label,
        ...(origin.value ? { origin: origin.value } : {}),
        request: Object.freeze({ ...proposalRequest }),
        sections: requestSections,
        sessionId,
      });
      setActiveMcpProposal({
        id: preview.previewId,
        label,
        createdAt: Date.now(),
        status: preview.status === "unchanged" ? "unchanged" : "previewed",
        affectedCount: preview.affectedObjectIds.length,
        diff: preview.diff ?? null,
        beatRange: preview.diff?.beatRange ? Object.freeze({ ...preview.diff.beatRange }) : null,
        affectedLineIndices: preview.diff?.affectedLineIndices ?? [],
        origin: "ai",
      });
      supersedePendingAiProposalRequests();
      const recordedAt = Date.now();
      recordAiProposalRequest({
        id: preview.previewId,
        sessionId,
        label,
        createdAt: recordedAt,
        updatedAt: recordedAt,
        status: "pending",
        affectedCount: preview.affectedObjectIds.length,
        beatRange: preview.diff?.beatRange ? Object.freeze({ ...preview.diff.beatRange }) : null,
        affectedLineIndices: preview.diff?.affectedLineIndices ?? [],
        diff: preview.diff ?? null,
        sections: requestSections,
      });
      return success(
        Object.freeze({
          proposalId: preview.previewId,
          label,
          status: preview.status,
          affectedObjectIds: preview.affectedObjectIds,
          issues: preview.issues,
          diff: preview.diff,
          revisions: current,
        }),
        current,
      );
    }

    if (method === "proposal.accept") {
      if (!isRecord(request.params) || typeof request.params.proposalId !== "string") {
        return failed("invalid_request", current, "proposal.accept requires proposalId");
      }
      const proposalId = request.params.proposalId;
      if (options.writeAllowed && !options.writeAllowed()) {
        return failed("rejected", current, "The active room role is read-only");
      }
      if (!activeProposal || activeProposal.previewId !== proposalId) {
        return failed("not_found", current, "No matching pending proposal");
      }
      if (!options.transaction.applyPreview) {
        return failed("unavailable", current, "Proposal commit is unavailable");
      }
      if (
        typeof request.params.expectedChartFingerprint === "string" &&
        request.params.expectedChartFingerprint !== activeProposal.expectedFingerprint
      ) {
        return failed("conflict", current, "Proposal base fingerprint is stale", {
          conflicts: ["chartFingerprint"],
          expectedFingerprint: request.params.expectedChartFingerprint,
          currentFingerprint: activeProposal.expectedFingerprint,
        });
      }
      const originResult = parseOrigin(request.params.origin);
      if (!originResult.ok) {
        return failed("invalid_request", current, "proposal.accept origin must contain string ids");
      }
      const acceptedOrigin = mcpOrigin({
        ...(activeProposal.origin ?? {}),
        ...(originResult.value ?? {}),
      });
      const proposal = activeProposal;
      let selectedSections: ProposalSectionId[] | undefined;
      if ("sections" in request.params && request.params.sections !== undefined) {
        const rawSections = request.params.sections;
        if (!Array.isArray(rawSections) || rawSections.length === 0) {
          return failed(
            "invalid_request",
            current,
            "proposal.accept sections must be a non-empty array of section names",
          );
        }
        const selected = new Set<ProposalSectionId>();
        for (const raw of rawSections) {
          if (
            typeof raw !== "string" ||
            !(PROPOSAL_SECTION_IDS as readonly string[]).includes(raw) ||
            !proposal.sections.includes(raw as ProposalSectionId)
          ) {
            return failed(
              "invalid_request",
              current,
              "proposal.accept sections contains a section not present in the proposal",
            );
          }
          selected.add(raw as ProposalSectionId);
        }
        selectedSections = proposal.sections.filter((section) => selected.has(section));
        if (selectedSections.length === 0) {
          return failed(
            "invalid_request",
            current,
            "proposal.accept must keep at least one change section",
          );
        }
      }
      const partial =
        selectedSections !== undefined && selectedSections.length < proposal.sections.length;
      let partialRequest: Record<string, unknown> | null = null;
      if (partial) {
        const next: Record<string, unknown> = {};
        for (const section of selectedSections ?? []) {
          next[section] = proposal.request[section];
        }
        if (typeof proposal.request.expectedGeneration === "number") {
          next.expectedGeneration = proposal.request.expectedGeneration;
        }
        next.label =
          typeof proposal.request.label === "string"
            ? `${proposal.request.label} (partial)`
            : `${proposal.label} (partial)`;
        partialRequest = next;
      }
      const pending = options.transaction.coordinator.trackPending({
        kind: "mcp",
        origin: { ...acceptedOrigin },
        base: {
          chartFingerprint: proposal.expectedFingerprint,
          diskSnapshot: proposal.expectedDiskSnapshot,
          generation: proposal.expectedGeneration,
        },
        payload: { proposalId },
      });
      try {
        const queued = await options.transaction.coordinator.submit<ChartTransactionResult>({
          kind: "mcp",
          pendingId: pending.change.id,
          origin: { ...acceptedOrigin },
          payload: { proposalId },
          expected: {
            chartFingerprint: proposal.expectedFingerprint,
            diskSnapshot: proposal.expectedDiskSnapshot,
            generation: proposal.expectedGeneration,
          },
          run: async () => {
            const value = partialRequest
              ? await options.transaction.apply(partialRequest, {
                  expectedChartFingerprint: proposal.expectedFingerprint,
                  origin: acceptedOrigin,
                })
              : await options.transaction.applyPreview!(proposal.previewId, {
                  expectedChartFingerprint: proposal.expectedFingerprint,
                  origin: acceptedOrigin,
                });
            return {
              status: "accepted",
              value,
              revisions:
                value.status === "committed"
                  ? { chartFingerprint: value.afterFingerprint }
                  : undefined,
            };
          },
        });
        const response = transactionResponse(queued, options.state, proposal.expectedFingerprint);
        if (response.ok) {
          activeProposal = null;
          clearActiveMcpProposal(proposalId);
          updateAiProposalRequest(proposalId, {
            status: partial ? "partial" : "accepted",
            ...(selectedSections ? { acceptedSections: selectedSections } : {}),
          });
        }
        return response;
      } finally {
        pending.release();
      }
    }

    if (method === "proposal.reject") {
      if (!isRecord(request.params) || typeof request.params.proposalId !== "string") {
        return failed("invalid_request", current, "proposal.reject requires proposalId");
      }
      const proposalId = request.params.proposalId;
      if (!activeProposal || activeProposal.previewId !== proposalId) {
        return failed("not_found", current, "No matching pending proposal");
      }
      options.transaction.cancelPreview?.(proposalId);
      activeProposal = null;
      clearActiveMcpProposal(proposalId);
      updateAiProposalRequest(proposalId, { status: "rejected" });
      return success(Object.freeze({ proposalId, rejected: true, revisions: current }), current);
    }

    if (method === "chart.inspect") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      const params = isRecord(request.params) ? request.params : {};
      const result = await chartApi.inspect(params);
      return result.ok
        ? success(result.value, current)
        : failed(result.error.code, current, result.error.message);
    }

    if (method === "scripts.extensions") {
      return success(Object.freeze({ scripts: scriptsApi.listExtensions() }), current);
    }

    if (method === "scripts.previewExtension") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      const params = isRecord(request.params) ? request.params : {};
      const key = typeof params.key === "string" ? params.key.trim() : "";
      if (!key) {
        return failed("invalid_request", current, "An Extension script key is required");
      }
      const values = isRecord(params.values) ? params.values : {};
      const preview = await scriptsApi.previewExtension(key, values);
      return success(preview, current);
    }

    if (method === "media.render") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (
        !isRecord(request.params) ||
        (request.params.kind !== "frame" &&
          request.params.kind !== "data" &&
          request.params.kind !== "clip" &&
          request.params.kind !== "audio") ||
        !isRecord(request.params.request)
      ) {
        return failed("invalid_request", current, "media.render parameters are invalid");
      }
      const result = media.render(request.params as unknown as MediaRenderRequest);
      return result.ok
        ? success(result.value, current)
        : failed(result.error.code, current, result.error.message);
    }

    if (method === "media.job" || method === "media.cancel") {
      const params = isRecord(request.params) ? request.params : {};
      const jobId = typeof params.jobId === "string" ? params.jobId : "";
      if (!jobId) {
        return failed("invalid_request", current, "A media job id is required");
      }
      const result = method === "media.job" ? media.job(jobId) : media.cancel(jobId);
      return result.ok
        ? success(result.value, current)
        : failed(result.error.code, current, result.error.message);
    }

    if (method === "media.artifact") {
      const params = isRecord(request.params) ? request.params : {};
      const artifactId = typeof params.artifactId === "string" ? params.artifactId : "";
      if (!artifactId) {
        return failed("invalid_request", current, "A media artifact id is required");
      }
      const result = media.artifact(artifactId);
      return result.ok
        ? success(result.value, current)
        : failed(result.error.code, current, result.error.message);
    }

    if (method === "workbench.compile") {
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!isRecord(request.params)) {
        return failed("invalid_request", current, "workbench.compile requires an object payload");
      }
      const compiled = compileWorkbenchScript(request.params as WorkbenchScriptInteropInput);
      return success(Object.freeze(compiled), current);
    }

    if (method === "workbench.authorizeSave") {
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!isRecord(request.params)) {
        return failed(
          "invalid_request",
          current,
          "workbench.authorizeSave requires an object payload",
        );
      }
      const auth = authorizeWorkbenchScriptSave(request.params as WorkbenchScriptInteropInput, {
        mcpEnabled: requireEnabled,
        accessMode: options.accessMode,
        allowScriptWrite: options.allowScriptWrite,
      });
      if (!auth.ok) {
        return failed(auth.error.code, current, auth.error.message, auth.error.details);
      }
      return success(Object.freeze(auth), current);
    }

    if (method === "workbench.preview") {
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (!isRecord(request.params)) {
        return failed("invalid_request", current, "workbench.preview requires an object payload");
      }
      const preview = await previewWorkbenchScript(request.params as WorkbenchScriptInteropInput, {
        session: options.session ? options.session() : undefined,
        ...(options.frameForChart ? { captureFrameForChart: options.frameForChart } : {}),
        ...(options.frame ? { captureFrame: options.frame } : {}),
        signal,
      });
      return success(Object.freeze(preview), current);
    }

    if (method === "preview.frame" || method === "cell.frame") {
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (!options.frame) {
        return failed("unavailable", current, "Frame rendering is unavailable");
      }
      let spec: PreviewFrameSpec;
      try {
        spec = normalizePreviewFrameRequest(request.params);
      } catch (error) {
        return failed("invalid_request", current, errorMessage(error));
      }
      try {
        const frame = await options.frame(spec, signal);
        return success(Object.freeze(frame), readRevisions());
      } catch (error) {
        const after = readRevisions();
        if (signal?.aborted || isAbortError(error)) {
          return failed("cancelled", after, errorMessage(error, "Frame capture was cancelled"));
        }
        return failed("runtime", after, errorMessage(error));
      }
    }

    if (method === "preview.frameData" || method === "cell.frameData") {
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (!options.frameData) {
        return failed("unavailable", current, "Frame data sampling is unavailable");
      }
      let spec: PreviewFrameDataSpec;
      try {
        spec = normalizePreviewFrameDataRequest(request.params);
      } catch (error) {
        return failed("invalid_request", current, errorMessage(error));
      }
      if (signal?.aborted) {
        return failed("cancelled", current, "Frame data request was cancelled");
      }
      try {
        const data = await options.frameData(spec, signal);
        const after = readRevisions();
        if (signal?.aborted) {
          return failed("cancelled", after, "Frame data request was cancelled");
        }
        if (!hasDocument()) {
          return failed("unavailable", after, "No chart document is open");
        }
        if (!isRecord(data)) {
          return failed("runtime", after, "Frame data sampler returned an invalid payload");
        }
        return success(frozenPreviewFrameDataResult(data), after);
      } catch (error) {
        const after = readRevisions();
        if (signal?.aborted || isAbortError(error)) {
          return failed(
            "cancelled",
            after,
            errorMessage(error, "Frame data request was cancelled"),
          );
        }
        const details = isRecord(error) && "details" in error ? error.details : undefined;
        return failed(frameDataErrorCode(error), after, errorMessage(error), details);
      }
    }

    return failed("method_not_allowed", current, `MCP method is not available: ${method}`);
  };

  return Object.freeze({ handle });
}
