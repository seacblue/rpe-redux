/**
 * Wraps the public facade for one code cell so transaction, recipe, and
 * library asset writes obey AI permissions, revision locks, and audit origins.
 *
 * The wrapper is deliberately narrow: read handles stay on the gated facade.
 * `transaction.{preview,apply,cancel,undoSelf}` and `recipe.{plan,apply,cancel}`
 * enforce the field-level AI policy, line-deletion gate, execution consent,
 * revision pins, and per-cell audit origin. Successful self-commits advance
 * `expectedRevisions` so serial multi-transaction cells do not deadlock on
 * themselves while external concurrent edits still fail with `stale_read`.
 * `library.current` and `library.scope(id)` re-check `allowAssetMutation`,
 * consent, and read-only session state before every asset mutation.
 */
import type { ReduxApi } from "../api/index.ts";
import type { ApiResult } from "../api/contract.ts";
import { revisionConflicts, type RevisionPinField } from "../contracts/revisions.ts";
import type { HistoryEntryOrigin } from "../edit/session/history.ts";
import type {
  ChartTransactionPreviewResult,
  ChartTransactionResult,
  TransactionHistoryResult,
  TransactionIssue,
  TransactionUndoSelfOptions,
} from "../edit/transaction/contract.ts";
import { withTransactionOrigin } from "../edit/transaction/apply.ts";
import { aiTransactionIssues, type AiPolicyChart } from "../edit/aiEditingPolicy.ts";
import { getSelectionSession } from "../edit/selection/api.ts";
import { ExtensionCapabilityError, type ExtensionCapability } from "../extensions/capabilities.ts";
import { isRecord } from "../utils/guards.ts";
import { createMediaHandle } from "../api/media.ts";
import { createAiChartView } from "./aiChartProjection.ts";
import { CODE_CELL_HISTORY_ORIGIN, type CodeCellRevisions } from "./contract.ts";
import { codeCellAllowAssetMutation, codeCellAllowLineDeletion } from "./enabled.ts";
import { recordAiPresenceFrame, recordAiPresencePreview } from "../edit/codecell/presence.ts";
import {
  createRestrictedLibraryView,
  createRestrictedRecipeView,
  type CellRecipePlan,
} from "./restrictedHandles.ts";
import type { CodeCellAssetChange, CodeCellTransactionRecord } from "./runtimeEvents.ts";

/** The facade a cell sees: the public API plus its exact capability grant. */
export interface RestrictedCodeCellApi extends ReduxApi {
  /** The exact capabilities granted to this run; safe on every profile. */
  capabilities(): readonly ExtensionCapability[];
}

/** Host seams for one restricted cell facade. */
export interface RestrictedCodeCellApiOptions {
  /** The run id recorded as the history origin of a committed transaction. */
  readonly requestId?: string;
  /** The exact capabilities this run receives; exposed through `capabilities()`. */
  readonly capabilities?: readonly ExtensionCapability[];
  /** The revision snapshot captured when this cell started. */
  readonly baseRevisions?: CodeCellRevisions;
  /** Reads the mounted document's current revision snapshot for a write check. */
  readonly currentRevisions?: () => CodeCellRevisions;
  /** Rechecks the execution consent before every write. */
  readonly enabled?: () => boolean;
  /** Rechecks whether AI transactions may delete judge lines. */
  readonly allowLineDeletion?: () => boolean;
  /** Rechecks whether AI cells may add or remove library assets. */
  readonly allowAssetMutation?: () => boolean;
  /** Rechecks whether the open session is read-only before mutating assets. */
  readonly readOnly?: () => boolean;
  /** Observes every transaction or recipe write attempt and its outcome. */
  readonly onTransaction?: (record: CodeCellTransactionRecord) => void;
  /** Observes every library asset add/remove attempt and its outcome. */
  readonly onAssetChange?: (change: CodeCellAssetChange) => void;
  /** Receives cleanup failures that must not fail the cell. */
  readonly reportFailure?: (error: unknown, action: string) => void;
}

/** One preview owned by this cell and the revision snapshot it was planned against. */
interface CellPreview {
  readonly request: unknown;
  readonly revisions: CodeCellRevisions | null;
  readonly label?: string;
}

/** Cleanup handles for the facades this module created. */
const releases = new WeakMap<ReduxApi, () => void>();

/** A cell may not reach a write handle of its own outside an atomic transaction. */
function withheld(action: string): never {
  throw new ExtensionCapabilityError("chart.write", action);
}

/** Stable issue for a preview created outside the current cell. */
function unknownPreview(): TransactionIssue {
  return Object.freeze({
    code: "ai.preview.unknown",
    message: "Code cells may only apply a preview created in the same cell",
  });
}

/** Stable issue for a write planned against a document revision that has moved on. */
function staleRevision(conflicts: readonly RevisionPinField[]): TransactionIssue {
  return Object.freeze({
    code: "stale_read",
    message: `Code cell base revision is stale: ${conflicts.join(", ")}`,
  });
}

/** Stable issue for a revision provider that cannot answer before a write. */
function unavailableRevision(message: string): TransactionIssue {
  return Object.freeze({
    code: "stale_read",
    message: `Code cell base revision is unavailable: ${message}`,
  });
}

/** Build one rejected apply result without touching the editor session. */
function rejectedApply(
  api: ReduxApi,
  issues: readonly TransactionIssue[],
): ApiResult<ChartTransactionResult> {
  const fingerprint = api.document.state().fingerprint;
  return {
    ok: true,
    value: Object.freeze({
      status: "rejected",
      beforeFingerprint: fingerprint,
      afterFingerprint: fingerprint,
      affectedObjectIds: Object.freeze([]),
      issues,
      history: null,
      conflict: null,
    }),
  };
}

/** Build one rejected preview result without retaining a plan. */
function rejectedPreview(
  issues: readonly TransactionIssue[],
): ApiResult<ChartTransactionPreviewResult> {
  return {
    ok: true,
    value: Object.freeze({
      status: "rejected",
      affectedObjectIds: Object.freeze([]),
      issues,
      previewId: null,
    }),
  };
}

/** Stable issue for a write attempted after the user revoked execution consent. */
function executionDisabled(message = "Code execution is disabled"): TransactionIssue {
  return Object.freeze({
    code: "code.execution.disabled",
    message,
  });
}

/** Extract an optional human-readable label from an untrusted request value. */
function requestLabel(request: unknown): string | undefined {
  return isRecord(request) && typeof request.label === "string" && request.label.trim()
    ? request.label.trim()
    : undefined;
}

/** Default session read-only check for asset mutation guards. */
function defaultSessionReadOnly(): boolean {
  const session = getSelectionSession();
  return Boolean(session && (session.readOnly || session.collaborationReadOnly));
}

/**
 * Return the same facade with AI-aware transaction, recipe, and library guards.
 *
 * The caller must pass an already capability-gated API; this wrapper adds the
 * per-feature policy, high-risk gates, revision progression, audit origin, and
 * cell-specific exclusions on top. Pair every call with `releaseCodeCellApi` so
 * previews and recipe plans still open when the cell ends are cancelled.
 */
export function restrictCodeCellApi(
  api: ReduxApi,
  options: RestrictedCodeCellApiOptions = {},
): RestrictedCodeCellApi {
  const previews = new Map<string, CellPreview>();
  const recipePlans = new Map<string, CellRecipePlan>();
  const capabilities = Object.freeze([...(options.capabilities ?? [])]);
  const reportFailure = options.reportFailure ?? (() => {});
  let expectedRevisions: CodeCellRevisions | null = options.baseRevisions ?? null;
  const currentRevisions = options.currentRevisions ?? null;
  const enabled = options.enabled ?? null;
  const allowLineDeletionProvider = options.allowLineDeletion ?? codeCellAllowLineDeletion;
  const allowAssetMutationProvider = options.allowAssetMutation ?? codeCellAllowAssetMutation;
  const readOnlyProvider = options.readOnly ?? defaultSessionReadOnly;
  const cellId = options.requestId;
  let txSequence = 0;
  /**
   * Derive a unique transaction origin per write so serial commits inside one
   * code cell never reuse the same collaboration `transactionId` while keeping
   * `cellId` stable for activity grouping and `undoSelf({ requestId: cellId })`.
   */
  const nextOrigin = (): HistoryEntryOrigin =>
    Object.freeze({
      kind: CODE_CELL_HISTORY_ORIGIN,
      ...(cellId
        ? {
            cellId,
            requestId: `${cellId}#${++txSequence}`,
          }
        : {}),
    });
  let policyCache: { key: string; chart: AiPolicyChart | null | undefined } | null = null;

  /** Emit a transaction audit record without letting observer errors escape. */
  const emitTransaction = (record: CodeCellTransactionRecord): void => {
    if (!options.onTransaction) {
      return;
    }
    const sessionId = record.sessionId ?? getSelectionSession()?.sessionId;
    try {
      options.onTransaction(
        Object.freeze({
          ...record,
          ...(sessionId ? { sessionId } : {}),
          affectedObjectIds: Object.freeze([...record.affectedObjectIds]),
          issues: Object.freeze([...record.issues]),
        }),
      );
    } catch (error) {
      reportFailure(error, "cell.transactionAudit");
    }
  };

  /** Emit an asset mutation audit record without letting observer errors escape. */
  const emitAssetChange = (change: CodeCellAssetChange): void => {
    if (!options.onAssetChange) {
      return;
    }
    try {
      options.onAssetChange(Object.freeze({ ...change }));
    } catch (error) {
      reportFailure(error, "cell.assetAudit");
    }
  };

  /** Read the line-deletion gate safely, failing closed when unreadable. */
  const isLineDeletionAllowed = (): boolean => {
    try {
      return allowLineDeletionProvider() === true;
    } catch (error) {
      reportFailure(error, "cell.allowLineDeletion");
      return false;
    }
  };

  /** Read the asset-mutation gate safely, failing closed when unreadable. */
  const isAssetMutationAllowed = (): boolean => {
    try {
      return allowAssetMutationProvider() === true;
    } catch (error) {
      reportFailure(error, "cell.allowAssetMutation");
      return false;
    }
  };

  /** Read the session read-only flag safely, failing closed when unreadable. */
  const isSessionReadOnly = (): boolean => {
    try {
      return readOnlyProvider() === true;
    } catch (error) {
      reportFailure(error, "cell.readOnly");
      return true;
    }
  };

  /**
   * Advance the cell's expected revision baseline after one of its own writes
   * committed so serial multi-transaction cells do not self-lock on `stale_read`.
   * External edits between writes still diverge from `expectedRevisions` and reject.
   */
  const advanceRevisions = (chartMutated: boolean): void => {
    if (chartMutated) {
      policyCache = null;
    }
    if (!expectedRevisions || !currentRevisions) {
      return;
    }
    try {
      expectedRevisions = currentRevisions();
    } catch (error) {
      reportFailure(error, "cell.revisions");
    }
  };

  /** Identify the chart revision so repeated writes reuse one policy snapshot. */
  const policyKey = (): string | null => {
    let revisionKey: string | null = null;
    if (currentRevisions) {
      try {
        const current = currentRevisions();
        revisionKey = `revision:${current.chartFingerprint ?? ""}:${current.diskSnapshot ?? ""}:${current.generation}`;
      } catch (error) {
        reportFailure(error, "cell.revisions");
      }
    }
    try {
      const state = api.chart.state();
      if (state.ok) {
        const chartKey = `chart:${state.value.chartFingerprint ?? ""}:${state.value.generation}`;
        return revisionKey ? `${revisionKey}|${chartKey}` : chartKey;
      }
    } catch {
      // Fall back to the revision provider when the chart handle cannot report.
    }
    return revisionKey;
  };

  /**
   * Read the policy chart once per revision.
   *
   * A failed, thrown, or empty snapshot is `undefined`, which the policy treats
   * as an unavailable target and rejects event writes rather than as a chart
   * without events.
   */
  const policyChart = (): AiPolicyChart | null | undefined => {
    const key = policyKey();
    if (key !== null && policyCache?.key === key) {
      return policyCache.chart;
    }
    let chart: AiPolicyChart | null | undefined;
    try {
      const snapshot = api.chart.snapshot();
      if (snapshot.ok) {
        chart = snapshot.value ?? undefined;
      } else {
        reportFailure(snapshot.error, "cell.policySnapshot");
        chart = undefined;
      }
    } catch (error) {
      reportFailure(error, "cell.policySnapshot");
      chart = undefined;
    }
    if (key !== null) {
      policyCache = { key, chart };
    }
    return chart;
  };

  /** Recheck the user's execution consent; an unreadable consent fails closed. */
  const consentIssues = (): readonly TransactionIssue[] => {
    if (!enabled) {
      return [];
    }
    try {
      return enabled() ? [] : [executionDisabled()];
    } catch (error) {
      reportFailure(error, "cell.enabled");
      return [executionDisabled("Code execution consent is unavailable")];
    }
  };

  const issuesFor = (request: unknown): readonly TransactionIssue[] => {
    const consent = consentIssues();
    return consent.length
      ? consent
      : aiTransactionIssues(request, policyChart(), {
          allowLineDeletion: isLineDeletionAllowed(),
        });
  };

  /**
   * Check the expected revision snapshot immediately before a write.
   *
   * Any user edit, document switch, or external file change moves
   * `currentRevisions()` away from `expectedRevisions` and rejects the write.
   * An unreadable snapshot fails closed.
   */
  const revisionIssues = (expected: CodeCellRevisions | null): readonly TransactionIssue[] => {
    if (!expected || !currentRevisions) {
      return [];
    }
    let current: CodeCellRevisions;
    try {
      current = currentRevisions();
    } catch (error) {
      reportFailure(error, "cell.revisions");
      return [unavailableRevision(error instanceof Error ? error.message : String(error))];
    }
    const conflicts = revisionConflicts(expected, current);
    return conflicts.length ? [staleRevision(conflicts)] : [];
  };

  /** Record the result of one transaction apply call for live audit subscribers. */
  const auditTransactionResult = (
    res: ApiResult<ChartTransactionResult>,
    fallbackLabel?: string,
  ): ApiResult<ChartTransactionResult> => {
    if (res.ok) {
      const value = res.value;
      emitTransaction({
        source: "transaction",
        status: value.status,
        ...((value.history?.label ?? fallbackLabel)
          ? { label: value.history?.label ?? fallbackLabel }
          : {}),
        ...(value.history?.entryId !== undefined ? { historyEntryId: value.history.entryId } : {}),
        affectedObjectIds: value.affectedObjectIds,
        ...(value.diff ? { diff: value.diff } : {}),
        issues: value.issues,
      });
    } else {
      emitTransaction({
        source: "transaction",
        status: res.error.code === "unavailable" ? "unavailable" : "rejected",
        ...(fallbackLabel ? { label: fallbackLabel } : {}),
        affectedObjectIds: [],
        issues: [Object.freeze({ code: res.error.code, message: res.error.message })],
      });
    }
    return res;
  };

  let transactionView: ReduxApi["transaction"] | null = null;
  let baseTransaction: ReduxApi["transaction"] | null = null;

  /** Build the transaction handle only when the cell asks for it. */
  const transaction = (): ReduxApi["transaction"] => {
    if (transactionView) {
      return transactionView;
    }
    baseTransaction = api.transaction;
    const base = baseTransaction;
    transactionView = Object.freeze({
      ...base,
      preview(request) {
        const snapshot = expectedRevisions;
        const stale = revisionIssues(snapshot);
        if (stale.length) {
          return rejectedPreview(stale);
        }
        const tagged = withTransactionOrigin(request, nextOrigin());
        const issues = issuesFor(tagged);
        if (issues.length) {
          return rejectedPreview(issues);
        }
        const result = base.preview(tagged);
        if (result.ok && result.value.previewId) {
          previews.set(result.value.previewId, {
            request: tagged,
            revisions: snapshot,
            label: requestLabel(request),
          });
        }
        if (result.ok && result.value.diff) {
          const label = requestLabel(request);
          recordAiPresencePreview(result.value.diff, {
            ...(label ? { label } : {}),
            status: result.value.status,
            affectedObjectIds: result.value.affectedObjectIds,
          });
        }
        return result;
      },
      apply(requestOrPreviewId, previewId) {
        const id =
          typeof requestOrPreviewId === "string" ? requestOrPreviewId : (previewId ?? null);
        if (id) {
          const preview = previews.get(id);
          if (!preview) {
            return auditTransactionResult(rejectedApply(api, [unknownPreview()]));
          }
          previews.delete(id);
          const stale = revisionIssues(preview.revisions);
          if (stale.length) {
            base.cancel(id);
            return auditTransactionResult(rejectedApply(api, stale), preview.label);
          }
          const issues = issuesFor(preview.request);
          if (issues.length) {
            base.cancel(id);
            return auditTransactionResult(rejectedApply(api, issues), preview.label);
          }
          const applied = base.apply(id);
          if (applied.ok && applied.value.status === "committed") {
            advanceRevisions(applied.value.beforeFingerprint !== applied.value.afterFingerprint);
          }
          return auditTransactionResult(applied, preview.label);
        }
        if (requestOrPreviewId === undefined) {
          return auditTransactionResult(rejectedApply(api, [unknownPreview()]));
        }
        const label = requestLabel(requestOrPreviewId);
        const stale = revisionIssues(expectedRevisions);
        if (stale.length) {
          return auditTransactionResult(rejectedApply(api, stale), label);
        }
        const tagged = withTransactionOrigin(requestOrPreviewId, nextOrigin());
        const issues = issuesFor(tagged);
        if (issues.length) {
          return auditTransactionResult(rejectedApply(api, issues), label);
        }
        const applied = base.apply(tagged, previewId);
        if (applied.ok && applied.value.status === "committed") {
          advanceRevisions(applied.value.beforeFingerprint !== applied.value.afterFingerprint);
        }
        return auditTransactionResult(applied, label);
      },
      cancel(previewId) {
        if (!previews.delete(previewId)) {
          return { ok: true, value: false };
        }
        return base.cancel(previewId);
      },
      undoSelf(undoOptions?: TransactionUndoSelfOptions): ApiResult<TransactionHistoryResult> {
        const consent = consentIssues();
        if (consent.length) {
          return {
            ok: false,
            error: {
              code: "unavailable",
              message: consent[0].message ?? "Code execution is disabled",
            },
          };
        }
        const stale = revisionIssues(expectedRevisions);
        if (stale.length) {
          return {
            ok: false,
            error: {
              code: "stale_read",
              message: stale[0].message ?? "Code cell base revision is stale",
            },
          };
        }
        const undone = base.undoSelf(undoOptions);
        if (undone.ok && undone.value.changed) {
          advanceRevisions(undone.value.beforeFingerprint !== undone.value.afterFingerprint);
          emitTransaction({
            source: "transaction",
            status: "committed",
            label: "Undo AI edit",
            ...(undone.value.entryId !== undefined ? { historyEntryId: undone.value.entryId } : {}),
            affectedObjectIds: [],
            issues: [],
          });
        }
        return undone;
      },
      get undo(): never {
        return withheld("transaction.undo");
      },
      get redo(): never {
        return withheld("transaction.redo");
      },
    }) as ReduxApi["transaction"];
    return transactionView;
  };

  let recipeView: ReduxApi["recipe"] | null = null;
  let baseRecipe: ReduxApi["recipe"] | null = null;

  /** Build the recipe handle lazily so read-only cells never trigger write gates. */
  const recipe = (): ReduxApi["recipe"] => {
    if (recipeView) {
      return recipeView;
    }
    baseRecipe = api.recipe;
    recipeView = createRestrictedRecipeView({
      base: baseRecipe,
      nextOrigin,
      recipePlans,
      getExpectedRevisions: () => expectedRevisions,
      revisionIssues,
      consentIssues,
      issuesFor,
      advanceRevisions,
      emitTransaction,
      requestLabel,
    });
    return recipeView;
  };

  let previewView: ReduxApi["preview"] | null = null;

  /** Build the preview handle lazily so previewId lookups stay scoped to this cell's previews. */
  const preview = (): ReduxApi["preview"] => {
    if (previewView) {
      return previewView;
    }
    const base = api.preview;
    const unknownPreviewError = () =>
      Promise.resolve({
        ok: false as const,
        error: {
          code: "invalid_request" as const,
          message: "Unknown or expired previewId",
        },
      });
    const ownsPreviewId = (request: unknown): boolean => {
      if (!isRecord(request) || request.previewId === undefined || request.previewId === null) {
        return true;
      }
      if (typeof request.previewId !== "string" || !request.previewId.trim()) {
        return true;
      }
      return previews.has(request.previewId.trim());
    };
    const view: Omit<ReduxApi["preview"], "frameForChart"> = Object.freeze({
      availability: () => base.availability(),
      snapshot: () => base.snapshot(),
      frame(request) {
        if (!ownsPreviewId(request)) {
          return unknownPreviewError();
        }
        recordAiPresenceFrame(request);
        return base.frame(request);
      },
      frameData(request) {
        if (!ownsPreviewId(request)) {
          return unknownPreviewError();
        }
        recordAiPresenceFrame(request);
        return base.frameData(request);
      },
      subscribe: (listener, subscribeOptions) => base.subscribe(listener, subscribeOptions),
    });
    previewView = view as unknown as ReduxApi["preview"];
    return previewView;
  };

  let mediaView: ReduxApi["media"] | null = null;

  /** Build the media handle on the same restricted preview view. */
  const media = (): ReduxApi["media"] => {
    if (mediaView) {
      return mediaView;
    }
    const restrictedPreview = preview();
    mediaView = createMediaHandle({
      frame: (request) => restrictedPreview.frame(request),
      frameData: (request) => restrictedPreview.frameData(request),
    });
    return mediaView;
  };

  let chartView: ReduxApi["chart"] | null = null;

  /** Project optional chart fields through the AI advanced-editing switches. */
  const chart = (): ReduxApi["chart"] => {
    chartView ??= createAiChartView(api.chart);
    return chartView;
  };

  let libraryView: ReduxApi["library"] | null = null;

  /** Build the library handle lazily so read-only cells never trigger `library.read`. */
  const library = (): ReduxApi["library"] => {
    if (libraryView) {
      return libraryView;
    }
    libraryView = createRestrictedLibraryView({
      base: api.library,
      consentIssues,
      isAssetMutationAllowed,
      isSessionReadOnly,
      emitAssetChange,
    });
    return libraryView;
  };

  /** Cancel every preview and recipe plan the cell still owns without reviving denied handles. */
  const release = (): void => {
    if (baseTransaction) {
      const ids = [...previews.keys()];
      previews.clear();
      for (const id of ids) {
        try {
          baseTransaction.cancel(id);
        } catch (error) {
          reportFailure(error, `cell.preview.cancel.${id}`);
        }
      }
    } else {
      previews.clear();
    }
    if (baseRecipe) {
      const planIds = [...recipePlans.keys()];
      recipePlans.clear();
      for (const id of planIds) {
        try {
          baseRecipe.cancel(id);
        } catch (error) {
          reportFailure(error, `cell.recipe.cancel.${id}`);
        }
      }
    } else {
      recipePlans.clear();
    }
  };

  // The gated facade is a proxy: enumerating or spreading it would evaluate
  // every capability getter. Intercept only the cell-specific handles.
  const restricted = new Proxy(api, {
    get(target, property, receiver) {
      if (property === "capabilities") {
        return () => capabilities;
      }
      if (property === "transaction") {
        return transaction();
      }
      if (property === "recipe") {
        return recipe();
      }
      if (property === "preview") {
        return preview();
      }
      if (property === "media") {
        return media();
      }
      if (property === "chart") {
        return chart();
      }
      if (property === "library") {
        return library();
      }
      return Reflect.get(target, property, receiver);
    },
  }) as RestrictedCodeCellApi;
  releases.set(restricted, release);
  return restricted;
}

/** Cancel the previews and recipe plans still held by one facade returned from `restrictCodeCellApi`. */
export function releaseCodeCellApi(api: ReduxApi): void {
  const release = releases.get(api);
  if (!release) {
    return;
  }
  releases.delete(api);
  release();
}
