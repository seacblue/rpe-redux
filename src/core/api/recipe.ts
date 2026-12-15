/**
 * Owns the detached recipe-plan lifecycle exposed to packages.
 *
 * A recipe is one chart transaction request, optionally carrying parameter
 * references. Planning it runs the transaction kernel against a detached chart and
 * keeps the result host-side; the package receives counts, per-family deltas,
 * representative preview beats, and ids, never the raw chart. Plans are
 * owner-scoped, support offscreen frame preview before commit, and are released
 * only after a commit succeeds so transient rejections never destroy a plan.
 */
import { chartFingerprint } from "../edit/document/chartRevision.ts";
import type { PreviewFrameImage, PreviewFrameRequest } from "../edit/preview/frame.ts";
import { getSelectionSession } from "../edit/selection/api.ts";
import { checkSessionCollaborationLocks } from "../edit/session/collaborationLockSeam.ts";
import type { HistoryEntryOrigin } from "../edit/session/history.ts";
import { getTransactionOrigin } from "../edit/transaction/apply.ts";
import { computeTransactionDiff } from "../edit/transaction/diff.ts";
import { summarizeRuntimePlan, type EntityDeltaStats } from "../extensions/compiler/planPreview.ts";
import { planChartTransaction } from "../extensions/compiler/transactionPlan.ts";
import { applyProgram } from "../extensions/compiler/runtime.ts";
import {
  cancelRecipePlan,
  consumeRecipePlan,
  peekRecipePlan,
  storeRecipePlan,
} from "../extensions/recipePlans.ts";
import type { ParamValue } from "../extensions/scriptUi.ts";
import type {
  ChartTransactionRequest,
  TransactionDiffSummary,
  TransactionIssue,
} from "../edit/transaction/contract.ts";
import type { Chart } from "../global/chart/chart.ts";
import type { ChartObjectId } from "../global/chart/identity.ts";
import type { Beat } from "../global/chart/timing/beat.ts";
import type { ApiAvailability, ApiResult } from "./contract.ts";
import { preview as previewApi } from "./preview.ts";
import { availabilityFor, unavailableResult } from "./support.ts";

/** One parameter map accepted by a declarative recipe plan. */
export type RecipeParameterValues = Readonly<Record<string, ParamValue>>;

/** A request to plan, but not commit, one declarative recipe. */
export interface RecipePlanRequest {
  /** One chart transaction, whose leaves may be parameter references. */
  readonly request: ChartTransactionRequest;
  readonly params?: RecipeParameterValues;
  /** Reject when the chart no longer matches this revision. */
  readonly chartFingerprint?: string | null;
  readonly label?: string;
}

/** Per-family added/updated/deleted deltas computed for a detached recipe plan. */
export interface RecipePlanDelta {
  readonly lines: EntityDeltaStats;
  readonly notes: EntityDeltaStats;
  readonly events: EntityDeltaStats;
}

/** The bridge-safe summary of one detached recipe plan. */
export interface RecipePlanSummary {
  readonly planId: string | null;
  readonly status: "planned" | "unchanged" | "rejected";
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly changedObjectIds: readonly ChartObjectId[];
  readonly issues: readonly TransactionIssue[];
  readonly counts: { readonly lines: number; readonly notes: number; readonly events: number };
  /** Structured change summary when planning succeeded. */
  readonly diff?: TransactionDiffSummary;
  readonly delta?: RecipePlanDelta;
  readonly sampleBeats?: readonly Beat[];
}

/** The result of committing a previously planned recipe. */
export interface RecipeApplyResult {
  readonly status: "committed" | "unchanged";
  readonly affectedObjectIds: readonly ChartObjectId[];
  /** Committed history entry id when the recipe wrote a new history record. */
  readonly historyEntryId?: number;
  /** Structured change summary for the committed plan. */
  readonly diff?: TransactionDiffSummary;
}

/** Count objects without exposing the detached chart. */
function countChart(chart: Chart): RecipePlanSummary["counts"] {
  let notes = 0;
  let events = 0;
  for (const line of chart.judgeLineList ?? []) {
    notes += line.notes?.length ?? 0;
    for (const layer of [...(line.eventLayers ?? []), line.extended]) {
      if (!layer) {
        continue;
      }
      for (const value of Object.values(layer)) {
        if (Array.isArray(value)) {
          events += value.length;
        }
      }
    }
  }
  return {
    lines: chart.judgeLineList?.length ?? 0,
    notes,
    events,
  };
}

/** Validate the bridge-facing request shape without trusting caller data. */
function validRequest(value: unknown): value is RecipePlanRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const request = value as Record<string, unknown>;
  if (!request.request || typeof request.request !== "object" || Array.isArray(request.request)) {
    return false;
  }
  if (
    request.params !== undefined &&
    (!request.params || typeof request.params !== "object" || Array.isArray(request.params))
  ) {
    return false;
  }
  if (
    request.chartFingerprint !== undefined &&
    request.chartFingerprint !== null &&
    typeof request.chartFingerprint !== "string"
  ) {
    return false;
  }
  return request.label === undefined || typeof request.label === "string";
}

/** Plan one declarative recipe against the mounted session without committing. */
function planRecipe(owner: string, request: unknown): ApiResult<RecipePlanSummary> {
  if (!validRequest(request)) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "Invalid recipe plan request" },
    };
  }
  const session = getSelectionSession();
  if (!session) {
    return unavailableResult("No editor recipe runtime connected");
  }
  if (
    typeof request.chartFingerprint === "string" &&
    request.chartFingerprint !== chartFingerprint(session.chart)
  ) {
    return {
      ok: false,
      error: { code: "stale_read", message: "The chart changed before the recipe was planned" },
    };
  }
  const params = request.params ?? {};
  const planned = planChartTransaction(session, request.request, { params });
  if (!planned.ok) {
    return {
      ok: true,
      value: {
        planId: null,
        status: "rejected",
        affectedObjectIds: [],
        changedObjectIds: [],
        issues: planned.issues ?? [],
        counts: countChart(session.chart),
      },
    };
  }
  const label = request.label?.trim() || "Recipe";
  const origin = getTransactionOrigin(request) ?? getTransactionOrigin(request.request);
  const diff = computeTransactionDiff(session.chart, planned.plan.chart);
  const summary = summarizeRuntimePlan(session.chart, planned.plan);
  // Store the plan host-side so it can be previewed and committed without crossing the bridge.
  const planId = storeRecipePlan(owner, planned.plan, label, params, {
    ...(origin ? { origin } : {}),
    diff,
  });
  return {
    ok: true,
    value: {
      planId,
      status:
        planned.plan.afterFingerprint === planned.plan.beforeFingerprint ? "unchanged" : "planned",
      affectedObjectIds: planned.plan.affectedObjectIds,
      changedObjectIds: planned.plan.changedObjectIds,
      issues: [],
      counts: countChart(planned.plan.chart),
      diff,
      delta: Object.freeze({
        lines: summary.lines,
        notes: summary.notes,
        events: summary.events,
      }),
      sampleBeats: summary.sampleBeats,
    },
  };
}

/** Render one offscreen preview frame of a stored detached plan without mutating the live chart. */
async function previewRecipeFrame(
  owner: string,
  planId: string,
  request: PreviewFrameRequest,
): Promise<ApiResult<PreviewFrameImage>> {
  if (typeof planId !== "string" || !planId) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "A recipe plan id is required" },
    };
  }
  const entry = peekRecipePlan(owner, planId);
  if (!entry) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "Recipe plan is not available" },
    };
  }
  return previewApi.frameForChart(entry.plan.chart, request);
}

/** Commit one stored plan only for its owner, releasing the plan only after commit succeeds. */
function applyRecipe(
  owner: string,
  planId: string,
  options: { readonly origin?: HistoryEntryOrigin } = {},
): ApiResult<RecipeApplyResult> {
  if (typeof planId !== "string" || !planId) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "A recipe plan id is required" },
    };
  }
  const entry = peekRecipePlan(owner, planId);
  if (!entry) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "Recipe plan is not available" },
    };
  }
  const session = getSelectionSession();
  if (!session) {
    return unavailableResult("No editor recipe runtime connected");
  }
  if (session.readOnly || session.collaborationReadOnly) {
    return { ok: false, error: { code: "rejected", message: "Editor is read-only" } };
  }
  if (entry.plan.afterFingerprint !== entry.plan.beforeFingerprint) {
    const lockConflicts = checkSessionCollaborationLocks(
      session,
      session.chart,
      entry.plan.chart,
      entry.plan.affectedObjectIds,
    );
    if (lockConflicts.length > 0) {
      const [first] = lockConflicts;
      return {
        ok: false,
        error: {
          code: "rejected",
          message: `Target ${first.id} is locked by collaborator ${first.ownerId}`,
        },
      };
    }
  }
  const origin = options.origin ?? entry.origin;
  const applied = applyProgram(session, entry.plan, entry.label, {
    recipe: {
      id: `recipe:${owner}:${entry.label}`,
      name: entry.label,
      version: 1,
      params: entry.params,
    },
    ...(origin ? { origin } : {}),
  });
  if (applied.status === "rejected") {
    // A fingerprint-stale plan can never commit again; drop it immediately so
    // detached chart copies are not retained until TTL expiry.
    if (applied.code === "stale" || applied.reason === "Script plan is stale") {
      consumeRecipePlan(owner, planId);
    }
    return { ok: false, error: { code: "rejected", message: applied.reason } };
  }
  const historyEntryId =
    applied.status === "committed" ? session.history.undoStack.at(-1)?.id : undefined;
  consumeRecipePlan(owner, planId);
  return {
    ok: true,
    value: {
      status: applied.status,
      affectedObjectIds: entry.plan.affectedObjectIds,
      ...(historyEntryId !== undefined ? { historyEntryId } : {}),
      ...(entry.diff ? { diff: entry.diff } : {}),
    },
  };
}

/** Discard one stored plan without committing it. */
function cancelRecipe(owner: string, planId: string): ApiResult<boolean> {
  if (typeof planId !== "string" || !planId) {
    return {
      ok: false,
      error: { code: "invalid_request", message: "A recipe plan id is required" },
    };
  }
  return { ok: true, value: cancelRecipePlan(owner, planId) };
}

/**
 * Detached recipe planning exposed to packages.
 *
 * @deprecated Use transaction.preview + preview.frame({ previewId }) + transaction.apply(previewId)
 */
export interface RecipeHandle {
  availability(): ApiAvailability;
  plan(request: RecipePlanRequest): ApiResult<RecipePlanSummary>;
  previewFrame(planId: string, request: PreviewFrameRequest): Promise<ApiResult<PreviewFrameImage>>;
  apply(planId: string): ApiResult<RecipeApplyResult>;
  cancel(planId: string): ApiResult<boolean>;
}

/** Build a recipe handle whose plans belong to one owner. */
export function createRecipeHandle(
  owner: string,
  options: { readonly origin?: HistoryEntryOrigin } = {},
): RecipeHandle {
  return Object.freeze({
    /** Report whether an editor session can plan a recipe. */
    availability(): ApiAvailability {
      return availabilityFor(getSelectionSession(), "No editor recipe runtime connected");
    },
    /** Plan a recipe without writing history; the result carries a short-lived plan id. */
    plan: (request: RecipePlanRequest): ApiResult<RecipePlanSummary> => planRecipe(owner, request),
    /** Render an offscreen preview frame of one stored detached plan. */
    previewFrame: (
      planId: string,
      request: PreviewFrameRequest,
    ): Promise<ApiResult<PreviewFrameImage>> => previewRecipeFrame(owner, planId, request),
    /** Commit a planned recipe once; retains the plan if commit is rejected. */
    apply: (planId: string): ApiResult<RecipeApplyResult> => applyRecipe(owner, planId, options),
    /** Discard a planned recipe without committing it. */
    cancel: (planId: string): ApiResult<boolean> => cancelRecipe(owner, planId),
  });
}

/**
 * Host/Code Cell recipe handle. Package handles are created by the capability gate.
 *
 * @deprecated Use transaction.preview + preview.frame({ previewId }) + transaction.apply(previewId)
 */
export const recipe = createRecipeHandle("host");
