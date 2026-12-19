/* eslint-disable max-lines -- preview planning, validation, ownership, and lifecycle share one kernel. */
/** Plans, caches, and consumes script transaction previews without touching history. */
import { assertChart, normalizeChartObjectIds, type Chart } from "../../global/chart/chart.ts";
import {
  assertChartHeaderStructure,
  assertEventStructure,
  assertJudgeLineFields,
  assertJudgeLineStructure,
  assertNoteStructure,
} from "../../global/chart/chartValidation.ts";
import { containsCycle } from "../../global/chart/cycles.ts";
import { extensionRegistry } from "../../extensions/runtime.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { fingerprintJsonText } from "../../utils/fingerprint.ts";
import { chartFingerprintWithLineChanges } from "../document/chartRevision.ts";
import { checkSessionCollaborationLocks } from "../session/collaborationLockSeam.ts";
import type { EditorSession } from "../session/session.ts";
import type { NoteChangeHint } from "../../global/chart/runtime/noteChangeHints.ts";
import type {
  ChartTransactionPreviewResult,
  ChartTransactionRequest,
  ChartTransactionResult,
  TransactionCommitOptions,
  TransactionDiffSummary,
  TransactionIssue,
  TransactionWorkspaceShaderOperations,
} from "./contract.ts";
import { isChartTransactionRequest } from "./contract.ts";
import { computeTransactionDiff } from "./diff.ts";
import { hasWorkspaceShaderOperations } from "./advancedOps.ts";
import {
  NOISE_LINE_FIELD,
  noiseLineSettings,
  validNoiseLineSettings,
} from "../../global/chart/noise/noiseLine.ts";
import { lineNoiseConflicts } from "../../global/chart/noise/lineNoiseConflicts.ts";
import {
  applyRequest,
  commitTransaction,
  fingerprint,
  freezeIds,
  freezeIssues,
  getTransactionOwner,
  issue,
  result,
  transactionChart,
  transactionLabel,
  type MutableTransactionState,
} from "./apply.ts";
import { errorMessage } from "../../utils/errors.ts";

interface PlannedTransaction {
  readonly session: EditorSession;
  readonly previewId: string;
  readonly owner?: string;
  readonly requestFingerprint: string;
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly expectedGeneration?: number;
  readonly chart: Chart;
  readonly label: string;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly changedLineIndexes: readonly number[];
  readonly noteChangeHints: readonly NoteChangeHint[];
  readonly workspaceShaders?: TransactionWorkspaceShaderOperations;
  readonly diff: TransactionDiffSummary;
  readonly estimatedBytes: number;
  readonly status: "previewed" | "unchanged";
  readonly dispose: () => void;
}

/** Validate one line's noise constraints without rescanning unrelated lines. */
function validateNoiseLine(state: MutableTransactionState, index: number): void {
  const line = state.chart.judgeLineList?.[index];
  if (!line) {
    return;
  }
  if (Object.hasOwn(line, NOISE_LINE_FIELD) && !validNoiseLineSettings(line)) {
    state.issues.push(issue("noise.line.invalid", `judgeLineList[${index}]`, line.id));
    return;
  }
  if (!noiseLineSettings(line)) {
    return;
  }
  const conflicts = lineNoiseConflicts(line);
  if (conflicts.notes || conflicts.alphaEvents || conflicts.speedEvents) {
    state.issues.push(issue("noise.line.incompatible", `judgeLineList[${index}]`, line.id));
  }
}

/** Validate touched lines after the source chart has passed one complete scan. */
function validateTouchedNoiseLines(state: MutableTransactionState): void {
  for (const index of state.clonedLines) {
    validateNoiseLine(state, index);
  }
}

/** Keep the first transaction safe while making later line-local plans cheap. */
function validateTransactionNoise(session: EditorSession, state: MutableTransactionState): void {
  if (!validatedNoiseCharts.has(session.chart)) {
    for (const [index] of (state.chart.judgeLineList ?? []).entries()) {
      validateNoiseLine(state, index);
    }
    if (!state.issues.some((entry) => entry.code.startsWith("noise.line."))) {
      validatedNoiseCharts.add(session.chart);
      validatedNoiseCharts.add(state.chart);
    }
    return;
  }
  validateTouchedNoiseLines(state);
  validatedNoiseCharts.add(state.chart);
}

type PlannedTransactionDraft = Omit<PlannedTransaction, "dispose">;

type TransactionPlanOutcome =
  { readonly plan: PlannedTransactionDraft } | { readonly result: ChartTransactionResult };

const previewPlans = new WeakMap<EditorSession, Map<string, PlannedTransaction>>();
const previewPlansById = new Map<string, PlannedTransaction>();
const previewSubscriptions = new WeakMap<EditorSession, () => void>();
/** Charts whose complete noise-line state has already passed transaction validation. */
const validatedNoiseCharts = new WeakSet<object>();
let nextPreviewId = 1;

/** Ownership constraints when resolving an uncommitted preview chart by id. */
export interface PreviewTransactionLookupOptions {
  /** Require the preview to belong to this mounted editor session. */
  readonly session?: EditorSession | null;
  /** Require the preview to belong to this Extension/MCP owner (or host when undefined). */
  readonly owner?: string;
}

/**
 * Look up the detached chart of an active, non-stale preview plan by id.
 *
 * Returns null when the preview id is unknown, expired, belongs to a different
 * session or owner, or its session has moved past the fingerprint the preview
 * was planned against.
 */
export function getPreviewTransactionChart(
  previewId: string,
  options?: PreviewTransactionLookupOptions,
): Chart | null {
  const plan = previewPlansById.get(previewId);
  if (!plan) {
    return null;
  }
  if (previewPlans.get(plan.session)?.get(previewId) !== plan) {
    previewPlansById.delete(previewId);
    return null;
  }
  if (options && Object.hasOwn(options, "session") && plan.session !== options.session) {
    return null;
  }
  if (plan.owner !== options?.owner) {
    return null;
  }
  if (fingerprint(plan.session.chart) !== plan.beforeFingerprint) {
    clearPlan(plan.session, plan);
    return null;
  }
  return plan.chart;
}

/** Report optional browser-only transaction timings without coupling the kernel to the UI. */
function reportTransactionTiming(sample: {
  stage: string;
  durationMs: number;
  status?: ChartTransactionResult["status"];
}): void {
  const probe = (
    globalThis as typeof globalThis & {
      __reduxTransactionTimingProbe?: (value: typeof sample) => void;
    }
  ).__reduxTransactionTimingProbe;
  probe?.(sample);
}

/** Freeze mutable planner note deltas before they cross the transaction boundary. */
function freezeNoteChangeHints(
  hints: MutableTransactionState["noteChangeHints"],
): readonly NoteChangeHint[] {
  if (!hints?.size) {
    return Object.freeze([]);
  }
  return Object.freeze(
    [...hints.entries()].map(([lineIndex, value]) =>
      Object.freeze({
        lineIndex,
        noteIndexes: Object.freeze([...value.noteIndexes].sort((left, right) => left - right)),
        kind: value.kind,
        overlapChanged: value.overlapChanged,
      }),
    ),
  );
}

/** Drops one cached preview, or every preview for a session when no id is given. */
function clearPlan(session: EditorSession, plan?: PlannedTransaction): void {
  const plans = previewPlans.get(session);
  if (!plans) {
    return;
  }
  if (plan !== undefined) {
    if (plans.get(plan.previewId) !== plan) {
      return;
    }
    plans.delete(plan.previewId);
    if (previewPlansById.get(plan.previewId) === plan) {
      previewPlansById.delete(plan.previewId);
    }
    plan.dispose();
  } else {
    for (const cached of plans.values()) {
      if (previewPlansById.get(cached.previewId) === cached) {
        previewPlansById.delete(cached.previewId);
      }
      cached.dispose();
    }
    plans.clear();
  }
  if (plans.size === 0) {
    previewPlans.delete(session);
    const disposeSubscription = previewSubscriptions.get(session);
    previewSubscriptions.delete(session);
    disposeSubscription?.();
  }
}

/** Caches a preview and clears all previews when the session history changes. */
function storePlan(plan: PlannedTransactionDraft): PlannedTransaction {
  let plans = previewPlans.get(plan.session);
  if (!plans) {
    plans = new Map();
    previewPlans.set(plan.session, plans);
    previewSubscriptions.set(
      plan.session,
      plan.session.history.subscribe(() => clearPlan(plan.session)),
    );
  }
  const stored: PlannedTransaction = { ...plan, dispose: () => undefined };
  plans.set(stored.previewId, stored);
  previewPlansById.set(stored.previewId, stored);
  return stored;
}

/** Builds a frozen preview result envelope. */
function previewResult(
  status: ChartTransactionPreviewResult["status"],
  affectedObjectIds: readonly ChartObjectId[],
  issues: readonly TransactionIssue[],
  previewId: string | null,
  diff?: TransactionDiffSummary,
): ChartTransactionPreviewResult {
  return Object.freeze({
    status,
    affectedObjectIds: freezeIds(affectedObjectIds),
    issues: freezeIssues(issues),
    previewId,
    ...(diff ? { diff } : {}),
  });
}

/** Fingerprints the serialized request; null when it cannot be serialized. */
function requestFingerprint(request: ChartTransactionRequest): string | null {
  try {
    const serialized = JSON.stringify(request);
    return serialized === undefined ? null : fingerprintJsonText(serialized);
  } catch {
    return null;
  }
}

/** Validate only transaction-owned structures when the chart has no validator hook. */
function validateTransactionChart(chart: Chart, state: MutableTransactionState): void {
  // Extension validators own the complete chart contract when installed.
  if (extensionRegistry.hasHook("chart:validate")) {
    assertChart(chart);
    return;
  }
  assertChartHeaderStructure(chart);
  for (const lineIndex of state.clonedLines) {
    const line = chart.judgeLineList?.[lineIndex];
    if (line) {
      if (state.fullLineValidation?.has(lineIndex)) {
        assertJudgeLineStructure(line, lineIndex);
      } else {
        assertJudgeLineFields(line, lineIndex);
      }
    }
  }
  for (const changed of state.changedNotes ?? []) {
    if (containsCycle(changed.note)) {
      throw new Error("Chart contains a cyclic note value");
    }
    assertNoteStructure(changed.note, `judgeLineList[${changed.lineIndex}]`, changed.noteIndex);
  }
  for (const changed of state.changedEvents ?? []) {
    if (containsCycle(changed.event)) {
      throw new Error("Chart contains a cyclic event value");
    }
    assertEventStructure(
      changed.event,
      changed.track,
      `judgeLineList[${changed.lineIndex}].events`,
      changed.eventIndex,
    );
  }
}

/** Applies a request to a working chart and returns either a plan or a failure. */
function planChartTransaction(
  session: EditorSession | null,
  request: unknown,
  expectedFingerprint?: string,
  currentGeneration?: number,
): TransactionPlanOutcome {
  if (!session) {
    return { result: result("unavailable", null, null, [], [issue("editor.unavailable")], null) };
  }
  if (!session.fingerprintReady) {
    return {
      result: result("rejected", null, null, [], [issue("editor.fingerprintPending")], null),
    };
  }
  const beforeFingerprintStarted = performance.now();
  const beforeFingerprint = fingerprint(session.chart);
  reportTransactionTiming({
    stage: "plan.beforeFingerprint",
    durationMs: performance.now() - beforeFingerprintStarted,
  });
  if (expectedFingerprint !== undefined && beforeFingerprint !== expectedFingerprint) {
    return {
      result: result("conflict", beforeFingerprint, beforeFingerprint, [], [], null, {
        code: "chartFingerprint",
        expectedFingerprint,
        currentFingerprint: beforeFingerprint,
      }),
    };
  }
  if (!session.editable) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [issue("editor.readOnly")],
        null,
      ),
    };
  }
  if (!isChartTransactionRequest(request)) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [issue("request.object.required")],
        null,
      ),
    };
  }
  if (
    request.expectedGeneration !== undefined &&
    (!Number.isSafeInteger(request.expectedGeneration) || request.expectedGeneration < 0)
  ) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [issue("request.expectedGeneration.invalid")],
        null,
      ),
    };
  }
  if (
    request.expectedGeneration !== undefined &&
    currentGeneration !== undefined &&
    request.expectedGeneration !== currentGeneration
  ) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [
          issue(
            "stale_read",
            undefined,
            undefined,
            `Expected chart generation ${request.expectedGeneration}, current generation is ${currentGeneration}`,
          ),
        ],
        null,
      ),
    };
  }
  const owner = getTransactionOwner(request);
  const cloneStarted = performance.now();
  const chart = transactionChart(session.chart);
  reportTransactionTiming({ stage: "plan.clone", durationMs: performance.now() - cloneStarted });
  const state: MutableTransactionState = {
    chart,
    issues: [],
    affected: [],
    usedIds: new Set(),
    usedIdsReady: false,
    relationTouched: new Set(),
    clonedLines: new Set(),
    fullLineValidation: new Set(),
    retainedBytes: 64,
  };
  const applyStarted = performance.now();
  applyRequest(state, request);
  reportTransactionTiming({ stage: "plan.apply", durationMs: performance.now() - applyStarted });
  if (session.collaborationActive && hasWorkspaceShaderOperations(state.workspaceShaders)) {
    state.issues.push(
      issue(
        "workspaceShaders.collaboration.unsupported",
        "workspaceShaders",
        undefined,
        "Workspace shader passes cannot be mutated during an active collaboration session",
      ),
    );
  }
  const noiseStarted = performance.now();
  validateTransactionNoise(session, state);
  reportTransactionTiming({ stage: "plan.noise", durationMs: performance.now() - noiseStarted });
  if (state.issues.length) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        freezeIssues(state.issues),
        null,
      ),
    };
  }
  try {
    const validationStarted = performance.now();
    const sameLineCount = chart.judgeLineList?.length === session.chart.judgeLineList?.length;
    // Copy-on-write transactions already know exactly which line slots they
    // replaced. Keep structural edits on the full safe path, but avoid walking
    // all 741 untouched lines for an update to one note or event.
    normalizeChartObjectIds(
      chart,
      undefined,
      session.chart,
      sameLineCount ? [...state.clonedLines] : undefined,
    );
    validateTransactionChart(chart, state);
    reportTransactionTiming({
      stage: "plan.validate",
      durationMs: performance.now() - validationStarted,
    });
    const afterFingerprintStarted = performance.now();
    const afterFingerprint =
      session.chartDocument && chart.judgeLineList?.length === session.chartDocument.lineCount
        ? session.chartDocument.previewFingerprint(chart, state.clonedLines)
        : chartFingerprintWithLineChanges(session.chart, chart, state.clonedLines);
    reportTransactionTiming({
      stage: "plan.afterFingerprint",
      durationMs: performance.now() - afterFingerprintStarted,
    });
    const changed =
      beforeFingerprint !== afterFingerprint ||
      hasWorkspaceShaderOperations(state.workspaceShaders);
    const affectedIds = freezeIds(changed ? state.affected : []);
    if (changed) {
      const lockConflicts = checkSessionCollaborationLocks(
        session,
        session.chart,
        chart,
        affectedIds,
      );
      if (lockConflicts.length > 0) {
        return {
          result: result(
            "rejected",
            beforeFingerprint,
            beforeFingerprint,
            [],
            lockConflicts.map((conflict) =>
              issue(
                "collaboration.locked",
                undefined,
                conflict.scope === "object" || conflict.scope === "line"
                  ? (conflict.id as ChartObjectId)
                  : undefined,
                `Target ${conflict.id} is locked by collaborator ${conflict.ownerId}`,
              ),
            ),
            null,
          ),
        };
      }
    }
    const diff = computeTransactionDiff(session.chart, chart);
    const requestFingerprintStarted = performance.now();
    const requestKey = requestFingerprint(request);
    reportTransactionTiming({
      stage: "plan.requestFingerprint",
      durationMs: performance.now() - requestFingerprintStarted,
    });
    if (!requestKey) {
      return {
        result: result(
          "rejected",
          beforeFingerprint,
          beforeFingerprint,
          [],
          [issue("request.unserializable")],
          null,
        ),
      };
    }
    return {
      plan: {
        session,
        previewId: `transaction-preview-${nextPreviewId++}`,
        ...(owner !== undefined ? { owner } : {}),
        requestFingerprint: requestKey,
        beforeFingerprint,
        afterFingerprint,
        expectedGeneration: request.expectedGeneration,
        chart,
        label: transactionLabel(request),
        affectedObjectIds: affectedIds,
        changedLineIndexes: Object.freeze([...state.clonedLines]),
        noteChangeHints: freezeNoteChangeHints(state.noteChangeHints),
        ...(state.workspaceShaders ? { workspaceShaders: state.workspaceShaders } : {}),
        diff,
        estimatedBytes: state.retainedBytes ?? 64,
        status: changed ? "previewed" : "unchanged",
      },
    };
  } catch (error) {
    return {
      result: result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [issue("chart.validation.failed", undefined, undefined, errorMessage(error))],
        null,
      ),
    };
  }
}

/** Converts a cached plan into its public preview result. */
function previewResultFor(plan: PlannedTransaction): ChartTransactionPreviewResult {
  return previewResult(plan.status, plan.affectedObjectIds, [], plan.previewId, plan.diff);
}

/** Document replacement creates a new session; a changed chart also invalidates its old plan. */
export function previewChartTransaction(
  session: EditorSession | null,
  request: unknown,
  options: Pick<TransactionCommitOptions, "currentGeneration"> = {},
): ChartTransactionPreviewResult {
  if (session && isChartTransactionRequest(request)) {
    const plans = previewPlans.get(session);
    const active = plans
      ? [...plans.values()].find((candidate) => {
          const requestKey = requestFingerprint(request);
          return (
            candidate.beforeFingerprint === fingerprint(session.chart) &&
            candidate.owner === getTransactionOwner(request) &&
            requestKey !== null &&
            candidate.requestFingerprint === requestKey
          );
        })
      : undefined;
    const currentFingerprint = fingerprint(session.chart);
    if (active) {
      return previewResultFor(active);
    }
    if (
      plans &&
      [...plans.values()].some((candidate) => candidate.beforeFingerprint !== currentFingerprint)
    ) {
      clearPlan(session);
    }
  }

  const outcome = planChartTransaction(session, request, undefined, options.currentGeneration);
  if ("result" in outcome) {
    return previewResult(
      outcome.result.status === "committed"
        ? "previewed"
        : outcome.result.status === "conflict"
          ? "rejected"
          : outcome.result.status,
      outcome.result.affectedObjectIds,
      outcome.result.issues,
      null,
    );
  }
  return previewResultFor(storePlan(outcome.plan));
}

/** Validate a transaction without retaining a preview that another caller can consume. */
export function validateChartTransaction(
  session: EditorSession | null,
  request: unknown,
  options: Pick<TransactionCommitOptions, "currentGeneration"> = {},
): ChartTransactionPreviewResult {
  const outcome = planChartTransaction(session, request, undefined, options.currentGeneration);
  if ("result" in outcome) {
    return previewResult(
      outcome.result.status === "committed"
        ? "previewed"
        : outcome.result.status === "conflict"
          ? "rejected"
          : outcome.result.status,
      outcome.result.affectedObjectIds,
      outcome.result.issues,
      null,
    );
  }
  return previewResult(
    outcome.plan.status,
    outcome.plan.affectedObjectIds,
    [],
    null,
    outcome.plan.diff,
  );
}

/** Consumes one cached preview after checking that its base chart is current. */
function applyPreviewTransaction(
  session: EditorSession | null,
  previewId: string,
  options: TransactionCommitOptions = {},
): ChartTransactionResult {
  if (!session) {
    return result("unavailable", null, null, [], [issue("editor.unavailable")], null);
  }
  const plan = previewPlans.get(session)?.get(previewId);
  if (!plan) {
    const currentFingerprint = fingerprint(session.chart);
    return result(
      "rejected",
      currentFingerprint,
      currentFingerprint,
      [],
      [issue("preview.notFound", undefined, undefined, previewId)],
      null,
    );
  }
  clearPlan(session, plan);
  const currentFingerprint = fingerprint(session.chart);
  if (
    plan.expectedGeneration !== undefined &&
    options.currentGeneration !== undefined &&
    plan.expectedGeneration !== options.currentGeneration
  ) {
    return result(
      "rejected",
      currentFingerprint,
      currentFingerprint,
      [],
      [
        issue(
          "stale_read",
          undefined,
          undefined,
          `Expected chart generation ${plan.expectedGeneration}, current generation is ${options.currentGeneration}`,
        ),
      ],
      null,
    );
  }
  if (currentFingerprint !== plan.beforeFingerprint) {
    return result(
      "rejected",
      currentFingerprint,
      currentFingerprint,
      [],
      [issue("preview.stale", undefined, undefined, previewId)],
      null,
    );
  }
  const lockConflicts = checkSessionCollaborationLocks(
    session,
    session.chart,
    plan.chart,
    plan.affectedObjectIds,
  );
  if (lockConflicts.length > 0) {
    return result(
      "rejected",
      currentFingerprint,
      currentFingerprint,
      [],
      lockConflicts.map((conflict) =>
        issue(
          "collaboration.locked",
          undefined,
          conflict.scope === "object" || conflict.scope === "line"
            ? (conflict.id as ChartObjectId)
            : undefined,
          `Target ${conflict.id} is locked by collaborator ${conflict.ownerId}`,
        ),
      ),
      null,
    );
  }
  return commitTransaction(
    session,
    plan.chart,
    plan.label,
    plan.beforeFingerprint,
    plan.affectedObjectIds,
    {
      ...options,
      validatedNoise: true,
      afterFingerprint: plan.afterFingerprint,
      estimatedBytes: plan.estimatedBytes,
      changedLineIndexes: plan.changedLineIndexes,
      noteChangeHints: plan.noteChangeHints,
      ...(plan.workspaceShaders ? { workspaceShaders: plan.workspaceShaders } : {}),
      ...(plan.owner !== undefined ? { workspaceShaderOwner: plan.owner } : {}),
      diff: plan.diff,
    },
  );
}

/** Discards one cached preview; false when the id does not match. */
export function cancelPreviewTransaction(
  session: EditorSession | null,
  previewId: string,
): boolean {
  if (!session) {
    return false;
  }
  const plan = previewPlans.get(session)?.get(previewId);
  if (!plan) {
    return false;
  }
  clearPlan(session, plan);
  return true;
}

/** Applies a new request or consumes one existing preview exactly once. */
export function applyChartTransaction(
  session: EditorSession | null,
  requestOrPreviewId?: unknown,
  previewId?: string,
  options: TransactionCommitOptions = {},
): ChartTransactionResult {
  if (previewId !== undefined) {
    return applyPreviewTransaction(session, previewId, options);
  }
  if (typeof requestOrPreviewId === "string") {
    return applyPreviewTransaction(session, requestOrPreviewId, options);
  }
  if (requestOrPreviewId === undefined && session) {
    const active = [...(previewPlans.get(session)?.values() ?? [])].at(-1);
    if (active) {
      return applyPreviewTransaction(session, active.previewId, options);
    }
  }
  const planStarted = performance.now();
  const outcome = planChartTransaction(
    session,
    requestOrPreviewId,
    options.expectedFingerprint,
    options.currentGeneration,
  );
  reportTransactionTiming({
    stage: "plan",
    durationMs: performance.now() - planStarted,
    status:
      "result" in outcome
        ? outcome.result.status
        : outcome.plan.status === "previewed"
          ? "committed"
          : "unchanged",
  });
  if ("result" in outcome) {
    return outcome.result;
  }
  clearPlan(outcome.plan.session);
  const commitStarted = performance.now();
  const committed = commitTransaction(
    outcome.plan.session,
    outcome.plan.chart,
    outcome.plan.label,
    outcome.plan.beforeFingerprint,
    outcome.plan.affectedObjectIds,
    {
      ...options,
      validatedNoise: true,
      afterFingerprint: outcome.plan.afterFingerprint,
      estimatedBytes: outcome.plan.estimatedBytes,
      changedLineIndexes: outcome.plan.changedLineIndexes,
      noteChangeHints: outcome.plan.noteChangeHints,
      ...(outcome.plan.workspaceShaders ? { workspaceShaders: outcome.plan.workspaceShaders } : {}),
      ...(outcome.plan.owner !== undefined ? { workspaceShaderOwner: outcome.plan.owner } : {}),
      diff: outcome.plan.diff,
    },
  );
  reportTransactionTiming({
    stage: "commit",
    durationMs: performance.now() - commitStarted,
    status: committed.status,
  });
  return committed;
}
