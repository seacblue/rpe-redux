/* eslint-disable max-lines -- this adapter owns the complete transport-neutral MCP method table. */
/**
 * Transport-neutral MCP request adapter for the mounted editor.
 *
 * The loopback WebSocket bridge forwards one JSON-RPC request to `handle`.
 * Chart reads come from the detached read model; writes go through the
 * document coordinator with optimistic revisions and the AI write policy.
 * Preview, media, inspection, and extension methods reuse the same
 * mounted editor services without executing arbitrary code.
 */
import type { ChartApi, ChartReadCollection, ChartReadFilterOptions } from "../chart/api.ts";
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
import { clearActiveMcpProposal, setActiveMcpProposal } from "./proposal.ts";
import {
  PROPOSAL_SECTION_IDS,
  getAiProposalRequests,
  proposalSectionsFromRequest,
  recordAiProposalRequest,
  supersedePendingAiProposalRequests,
  updateAiProposalRequest,
  type ProposalSectionId,
} from "./aiSessions.ts";
import { AI_ROOM_BLOCKED_MESSAGE, aiRoomBlocked } from "../../mcp/roomGate.ts";
import {
  mcpAcceptanceState,
  mcpShouldAutoAcceptProposal,
  type McpAccessMode,
} from "../../mcp/enabled.ts";
import { previewWithMedia as media, type MediaRenderRequest } from "../../api/preview.ts";
import { schema as schemaApi } from "../../api/schema.ts";
import { chart as chartApi } from "../../api/chart.ts";
import { scripts as scriptsApi } from "../../api/scripts.ts";
import {
  clearTemporaryScripts,
  registerTemporaryScript,
  scriptRegistry,
  type TemporaryScriptDefinition,
} from "../../scripts/scriptRegistry.ts";
import { playback as playbackApi } from "../../api/playback.ts";
import { selection as selectionApi } from "../../api/selection.ts";
import { transaction as transactionApi } from "../../api/transaction.ts";
import {
  createDestructiveApprovalGate,
  type DestructiveApprovalRequirement,
} from "./destructiveApproval.ts";

export type McpRevisions = DocumentRevisions;

export type McpDocumentState = Pick<
  DocumentCoordinationState,
  "lifecycle" | "operation" | "source" | "dirty"
> & {
  /** Document/file name shown by the host's document lifecycle. */
  readonly name: string;
  /** Chart `META.name`, which is what the editor window title shows. */
  readonly title: string;
  /** Local path for a file-backed document; null for a new or documentStore document. */
  readonly path: string | null;
  readonly format: "memory" | "json" | "pez";
  readonly revisions: McpRevisions;
};

export interface McpReadParams extends ChartReadFilterOptions {
  readonly collection: ChartReadCollection;
  readonly chartFingerprint?: string | null;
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
  | "human_confirmation_required"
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
  /**
   * Live access-mode ceiling (`off` | `read` | `write`); takes precedence over
   * `enabled` and is the consent/write boundary for every tool.
   */
  readonly accessMode?: () => McpAccessMode;
  /** Legacy boolean consent probe, used only when `accessMode` is not supplied. */
  readonly enabled?: boolean | (() => boolean);
  /** Room authorization: false refuses every AI write without touching the session. */
  readonly writeAllowed?: () => boolean;
  /** Supplies the active editor session for ordered history context reads. */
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
  return {
    collection: value.collection,
    chartFingerprint: value.chartFingerprint as string | null | undefined,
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

/**
 * Validates the optional undo selectors so a malformed field never falls back
 * to the "undo the newest AI edit" default.
 */
function undoSelfSelectors(
  value: Record<string, unknown>,
): Parsed<{ readonly entryId?: number; readonly requestId?: string; readonly clientId?: string }> {
  const selectors: { entryId?: number; requestId?: string; clientId?: string } = {};
  if (value.entryId !== undefined) {
    if (
      typeof value.entryId !== "number" ||
      !Number.isSafeInteger(value.entryId) ||
      value.entryId < 1
    ) {
      return { ok: false };
    }
    selectors.entryId = value.entryId;
  }
  for (const key of ["requestId", "clientId"] as const) {
    const raw = value[key];
    if (raw === undefined) {
      continue;
    }
    if (typeof raw !== "string" || raw.trim() === "") {
      return { ok: false };
    }
    selectors[key] = raw;
  }
  return { ok: true, value: selectors };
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
  readonly humanApprovalId?: string;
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
  if (
    value.humanApprovalId !== undefined &&
    (typeof value.humanApprovalId !== "string" || value.humanApprovalId.trim() === "")
  ) {
    return null;
  }
  return {
    request: value.request,
    expectedChartFingerprint: value.expectedChartFingerprint,
    ...(origin.value ? { origin: origin.value } : {}),
    ...(typeof value.humanApprovalId === "string"
      ? { humanApprovalId: value.humanApprovalId }
      : {}),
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

/** Build the stable MCP error returned before a destructive request is approved. */
function destructiveApprovalFailure(
  revisions: McpRevisions,
  requirement: DestructiveApprovalRequirement,
) {
  return failed(
    "human_confirmation_required",
    revisions,
    requirement.message,
    Object.freeze({
      approvalId: requirement.approvalId,
      expiresAt: requirement.expiresAt,
      intent: requirement.intent,
    }),
  );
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
  /** One-shot approval leases for destructive AI writes in this editor mount. */
  const destructiveApproval = createDestructiveApprovalGate();
  /** Resolves the live access-mode ceiling, failing closed when a probe throws. */
  const accessMode = (): McpAccessMode => {
    try {
      if (options.accessMode) {
        const mode = options.accessMode();
        return mode === "read" || mode === "write" ? mode : "off";
      }
      const enabled =
        typeof options.enabled === "function" ? options.enabled() : options.enabled !== false;
      return enabled ? "write" : "off";
    } catch {
      return "off";
    }
  };
  const hasDocument = () => (options.hasDocument ? options.hasDocument() : true);
  const readRevisions = (): McpRevisions => revisionsFrom(options.state());
  const guide = () => Object.freeze({ text: getMcpGuide() });
  /** Refuses a read-capable method while MCP consent is off. */
  const requireEnabled = (revisions: McpRevisions): McpResponse<never> | null =>
    accessMode() === "off"
      ? failed("disabled", revisions, "MCP access is disabled in Settings")
      : null;
  /**
   * Gates every chart mutation and edit workflow: consent must be on, the
   * access mode must be `write`, no collaboration room may be open, and the
   * active room role must permit writes.
   */
  const requireWrite = (revisions: McpRevisions): McpResponse<never> | null => {
    const mode = accessMode();
    if (mode === "off") {
      return failed("disabled", revisions, "MCP access is disabled in Settings");
    }
    if (aiRoomBlocked()) {
      return failed("disabled", revisions, AI_ROOM_BLOCKED_MESSAGE);
    }
    let roleAllowed: boolean;
    try {
      roleAllowed = !options.writeAllowed || options.writeAllowed();
    } catch {
      roleAllowed = false;
    }
    if (!roleAllowed) {
      return failed("rejected", revisions, "The active room role is read-only");
    }
    if (mode !== "write") {
      return failed("disabled", revisions, "MCP access is read-only in Settings");
    }
    return null;
  };
  /**
   * Proposals queue a reviewable preview without mutating the chart, so they
   * stay available in read-only access mode. Off, room, and read-only room
   * role gates still apply; acceptance remains behind requireWrite.
   */
  const requireProposal = (revisions: McpRevisions): McpResponse<never> | null => {
    const mode = accessMode();
    if (mode === "off") {
      return failed("disabled", revisions, "MCP access is disabled in Settings");
    }
    if (aiRoomBlocked()) {
      return failed("disabled", revisions, AI_ROOM_BLOCKED_MESSAGE);
    }
    let roleAllowed: boolean;
    try {
      roleAllowed = !options.writeAllowed || options.writeAllowed();
    } catch {
      roleAllowed = false;
    }
    if (!roleAllowed) {
      return failed("rejected", revisions, "The active room role is read-only");
    }
    return null;
  };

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

    if (method === "schema.get") {
      const kind =
        isRecord(request.params) && typeof request.params.kind === "string"
          ? request.params.kind
          : "chart";
      if (kind !== "chart" && kind !== "transaction" && kind !== "script") {
        return failed("invalid_request", current, "Unknown chart schema kind");
      }
      const result = schemaApi.get(kind as "chart" | "transaction" | "script");
      return result.ok
        ? success(result.value, current)
        : failed("invalid_request", current, result.error.message);
    }

    // Rejecting a proposal only discards a retained preview. Keep this cleanup
    // available while consent is off, the access mode is read-only, or a room is open.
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

    const disabled = requireEnabled(current);
    if (disabled) {
      return disabled;
    }

    if (method === "history.undoSelf") {
      if (!isRecord(request.params)) {
        return failed("invalid_request", current, "history.undoSelf requires an object payload");
      }
      const writeGate = requireWrite(current);
      if (writeGate) {
        return writeGate;
      }
      const selectors = undoSelfSelectors(request.params);
      if (!selectors.ok) {
        return failed(
          "invalid_request",
          current,
          "history.undoSelf accepts only a positive integer entryId and non-empty string clientId/requestId",
        );
      }
      const result = transactionApi.write.undo(selectors.value);
      if (!result.ok) {
        return failed(result.error.code, current, result.error.message);
      }
      return success(result.value, current);
    }

    if (method === "document.state") {
      if (request.params !== undefined) {
        return failed("invalid_request", current, "document.state does not accept params");
      }
      const chartKey =
        currentState.path?.trim() ||
        currentState.name?.trim() ||
        currentState.title?.trim() ||
        "untitled";
      const review = Object.freeze({
        acceptance: mcpAcceptanceState(),
        pendingProposals: Object.freeze(
          getAiProposalRequests()
            .filter((entry) => entry.status === "pending")
            .map((entry) =>
              Object.freeze({
                id: entry.id,
                label: entry.label,
                sessionId: entry.sessionId,
                createdAt: entry.createdAt,
                affectedLineIndices: entry.affectedLineIndices,
                willAutoAccept: mcpShouldAutoAcceptProposal({
                  sessionId: entry.sessionId,
                  chartKey,
                }),
              }),
            ),
        ),
      });
      return success(Object.freeze({ ...currentState, revisions: current, review }), current);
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
      const history = transactionApi.read.history();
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
      const [metadata, lines, notes, events, timing, range, lineGroups, resources] =
        await Promise.all([
          chartApi.read("metadata"),
          chartApi.read("lines", { projection: "summary" }),
          chartApi.read("notes"),
          chartApi.read("events"),
          chartApi.read("timing"),
          chartApi.range(),
          chartApi.lineGroups(),
          chartApi.resources(),
        ]);
      const failedRead = [
        metadata,
        lines,
        notes,
        events,
        timing,
        range,
        lineGroups,
        resources,
      ].find((result) => !result.ok);
      if (failedRead && !failedRead.ok) {
        return failed("unavailable", current, "Unable to read chart data", failedRead.error);
      }
      return success(
        Object.freeze({
          metadata: metadata.ok ? (metadata.value[0] ?? null) : null,
          range: range.ok ? range.value : null,
          lineGroups: lineGroups.ok ? lineGroups.value : [],
          lines: lines.ok ? lines.value : [],
          resources: resources.ok ? resources.value : [],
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
      const result = await chartApi.read(params.collection, params);
      if (!result.ok) {
        const code = result.error.code === "stale_read" ? "stale_read" : "invalid_request";
        return failed(code, current, "Chart read failed", result.error);
      }
      return success(result.value, current);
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
      const writeGate = requireWrite(current);
      if (writeGate) {
        return writeGate;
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
      const approval = destructiveApproval.check({
        request: params.request,
        chartFingerprint: params.expectedChartFingerprint,
        clientId: params.origin?.clientId,
        approvalId: params.humanApprovalId,
      });
      if (!approval.allowed) {
        return destructiveApprovalFailure(current, approval.requirement);
      }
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
      const proposalGate = requireProposal(current);
      if (proposalGate) {
        return proposalGate;
      }
      if (!options.transaction.preview) {
        return failed("unavailable", current, "Transaction proposals are unavailable");
      }
      if (
        typeof params.expectedChartFingerprint !== "string" ||
        params.expectedChartFingerprint.trim() === ""
      ) {
        return failed(
          "invalid_request",
          current,
          "proposal.create requires expectedChartFingerprint",
        );
      }
      if (current.chartFingerprint === null) {
        return failed("unavailable", current, "The active chart has no fingerprint yet");
      }
      if (params.expectedChartFingerprint !== current.chartFingerprint) {
        return failed("conflict", current, "Proposal base fingerprint is stale", {
          conflicts: ["chartFingerprint"],
          expectedFingerprint: params.expectedChartFingerprint,
          currentFingerprint: current.chartFingerprint,
        });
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
      const chartKey =
        currentState.path?.trim() ||
        currentState.name?.trim() ||
        currentState.title?.trim() ||
        "untitled";
      const review = Object.freeze({
        acceptance: mcpAcceptanceState(),
        willAutoAccept: mcpShouldAutoAcceptProposal({ sessionId, chartKey }),
      });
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
        chartKey,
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
          review,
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
      const writeGate = requireWrite(current);
      if (writeGate) {
        return writeGate;
      }
      if (!activeProposal || activeProposal.previewId !== proposalId) {
        return failed("not_found", current, "No matching pending proposal");
      }
      if (!options.transaction.applyPreview) {
        return failed("unavailable", current, "Proposal commit is unavailable");
      }
      if (request.params.expectedChartFingerprint !== undefined) {
        const expected = request.params.expectedChartFingerprint;
        if (typeof expected !== "string" || expected.trim() === "") {
          return failed(
            "invalid_request",
            current,
            "proposal.accept expectedChartFingerprint must be a non-empty string",
          );
        }
        if (expected !== activeProposal.expectedFingerprint) {
          return failed("conflict", current, "Proposal base fingerprint is stale", {
            conflicts: ["chartFingerprint"],
            expectedFingerprint: expected,
            currentFingerprint: activeProposal.expectedFingerprint,
          });
        }
      }
      const originResult = parseOrigin(request.params.origin);
      if (!originResult.ok) {
        return failed("invalid_request", current, "proposal.accept origin must contain string ids");
      }
      const acceptedOrigin = mcpOrigin({
        ...(activeProposal.origin ?? {}),
        ...(originResult.value ?? {}),
      });
      const humanApprovalId = request.params.humanApprovalId;
      if (
        humanApprovalId !== undefined &&
        (typeof humanApprovalId !== "string" || humanApprovalId.trim() === "")
      ) {
        return failed(
          "invalid_request",
          current,
          "proposal.accept humanApprovalId must be a non-empty string",
        );
      }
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
      const commitRequest = partialRequest ?? proposal.request;
      const restricted = options.aiPolicy?.(commitRequest) ?? [];
      if (restricted.length) {
        return failed(
          "rejected",
          current,
          "The proposal is restricted by the user's AI access settings",
          { issues: restricted },
        );
      }
      const approval = destructiveApproval.check({
        request: commitRequest,
        chartFingerprint: proposal.expectedFingerprint,
        clientId: acceptedOrigin.clientId,
        approvalId: typeof humanApprovalId === "string" ? humanApprovalId : undefined,
      });
      if (!approval.allowed) {
        return destructiveApprovalFailure(current, approval.requirement);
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

    if (method === "chart.inspect") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      // The MCP expose only a fixed structural diagnostic; density is an
      // analysis task for read-only scripts over paged notes, not a scan knob.
      const result = await chartApi.inspect({ checks: { density: false } });
      if (!result.ok) {
        return failed(result.error.code, current, result.error.message);
      }
      const counts = Object.fromEntries(
        Object.entries(result.value.counts).filter(([kind]) => kind !== "density"),
      );
      return success(
        Object.freeze({
          chartFingerprint: result.value.chartFingerprint,
          issues: result.value.issues,
          counts: Object.freeze(counts),
        }),
        current,
      );
    }

    if (method === "scripts.list") {
      return success(Object.freeze({ scripts: scriptsApi.list() }), current);
    }

    if (method === "scripts.preview") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      const params = isRecord(request.params) ? request.params : {};
      const key = typeof params.key === "string" ? params.key.trim() : "";
      if (!key) {
        return failed("invalid_request", current, "A script key is required");
      }
      const values = isRecord(params.values) ? params.values : {};
      const preview = await scriptsApi.preview(key, values);
      return success(preview, current);
    }

    if (method === "scripts.run") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      const writeGate = requireWrite(current);
      if (writeGate) {
        return writeGate;
      }
      const params = isRecord(request.params) ? request.params : {};
      const key = typeof params.key === "string" ? params.key.trim() : "";
      if (!key) {
        return failed("invalid_request", current, "A script key is required");
      }
      const values = isRecord(params.values) ? params.values : {};
      const snapshot = scriptRegistry.list().find((script) => script.id === key);
      if (!snapshot) {
        return failed("not_found", current, "Script is not registered");
      }
      let summary:
        | {
            readonly status: string;
            readonly affectedCount: number;
            readonly counts?: {
              readonly lines: number;
              readonly notes: number;
              readonly events: number;
            };
          }
        | undefined;
      const result = await scriptRegistry.run(snapshot.id, values, {
        interactive: false,
        notifyOnError: false,
        onComplete: (value) => {
          summary = value;
        },
      });
      const after = readRevisions();
      if (!result.ok) {
        return failed(result.cancelled ? "cancelled" : "runtime", after, result.reason);
      }
      return success(
        Object.freeze({
          key,
          executed: true,
          ...(summary
            ? {
                status: summary.status,
                affectedCount: summary.affectedCount,
                ...(summary.counts ? { counts: summary.counts } : {}),
              }
            : {}),
        }),
        after,
      );
    }

    if (method === "scripts.registerTemporary") {
      if (!hasDocument()) {
        return failed("unavailable", current, "No chart document is open");
      }
      if (aiRoomBlocked()) {
        return failed("disabled", current, AI_ROOM_BLOCKED_MESSAGE);
      }
      const params = isRecord(request.params) ? request.params : {};
      const definition = isRecord(params.definition) ? params.definition : null;
      if (
        !definition ||
        "program" in definition ||
        "run" in definition ||
        typeof definition.label !== "string" ||
        !Array.isArray(definition.steps)
      ) {
        return failed(
          "invalid_request",
          current,
          "Temporary scripts require label and declarative steps; program and run are not accepted",
        );
      }
      try {
        const script = registerTemporaryScript(definition as unknown as TemporaryScriptDefinition);
        return success(
          Object.freeze({
            script,
            temporary: true,
            message:
              "Temporary script registered in memory; preview it, then run it if appropriate.",
          }),
          current,
        );
      } catch (error) {
        return failed("invalid_request", current, errorMessage(error));
      }
    }

    if (method === "scripts.clearTemporary") {
      const params = isRecord(request.params) ? request.params : {};
      const selector = typeof params.key === "string" ? params.key : undefined;
      return success(
        Object.freeze({ cleared: clearTemporaryScripts(selector), revisions: current }),
        current,
      );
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
