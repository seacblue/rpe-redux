/**
 * Guarded `recipe` and `library` handle wrappers for one code cell.
 *
 * Split from `restrictedApi.ts` so recipe policy enforcement (parameter
 * resolution, revision locks, audit origins) and library asset mutation gates
 * (`allowAssetMutation`, consent, read-only session checks) stay modular while
 * sharing the parent cell's revision state and audit observers.
 */
import type { ReduxApi } from "../api/index.ts";
import type { ApiResult } from "../api/contract.ts";
import type { LibraryProjectHandle } from "../api/library.ts";
import type { PreviewFrameImage, PreviewFrameRequest } from "../api/preview.ts";
import type { RecipeApplyResult, RecipePlanRequest, RecipePlanSummary } from "../api/recipe.ts";
import { withTransactionOrigin } from "../edit/transaction/apply.ts";
import type { HistoryEntryOrigin } from "../edit/session/history.ts";
import type { TransactionDiffSummary, TransactionIssue } from "../edit/transaction/contract.ts";
import { resolveValue } from "../extensions/compiler/transactionPlan.ts";
import { ExtensionCapabilityError } from "../extensions/capabilities.ts";
import { isRecord } from "../utils/guards.ts";
import { recordAiPresenceFrame, recordAiPresencePreview } from "../edit/codecell/presence.ts";
import type { CodeCellRevisions } from "./contract.ts";
import type { CodeCellAssetChange, CodeCellTransactionRecord } from "./runtimeEvents.ts";

/** One recipe plan owned by this cell and the resolved request it must re-verify on apply. */
export interface CellRecipePlan {
  readonly resolvedRequest: unknown;
  readonly revisions: CodeCellRevisions | null;
  readonly label?: string;
  readonly diff?: TransactionDiffSummary;
}

/** Shared policy callbacks injected by `restrictCodeCellApi` into the recipe wrapper. */
export interface RestrictedRecipeDeps {
  readonly base: ReduxApi["recipe"];
  /** Derive a unique transaction origin for each planned recipe commit. */
  readonly nextOrigin: () => HistoryEntryOrigin;
  readonly recipePlans: Map<string, CellRecipePlan>;
  readonly getExpectedRevisions: () => CodeCellRevisions | null;
  readonly revisionIssues: (snapshot: CodeCellRevisions | null) => readonly TransactionIssue[];
  readonly consentIssues: () => readonly TransactionIssue[];
  readonly issuesFor: (request: unknown) => readonly TransactionIssue[];
  readonly advanceRevisions: (chartMutated: boolean) => void;
  readonly emitTransaction: (record: CodeCellTransactionRecord) => void;
  readonly requestLabel: (request: unknown) => string | undefined;
}

/** Shared policy callbacks injected by `restrictCodeCellApi` into the library wrapper. */
export interface RestrictedLibraryDeps {
  readonly base: ReduxApi["library"];
  readonly consentIssues: () => readonly TransactionIssue[];
  readonly isAssetMutationAllowed: () => boolean;
  readonly isSessionReadOnly: () => boolean;
  readonly emitAssetChange: (change: CodeCellAssetChange) => void;
}

/** Stable issue for a recipe plan created outside the current cell. */
function unknownRecipePlan(): TransactionIssue {
  return Object.freeze({
    code: "ai.recipe.unknown",
    message: "Code cells may only apply a recipe plan created in the same cell",
  });
}

/** Build one rejected recipe plan result without retaining a plan. */
function rejectedRecipePlan(issues: readonly TransactionIssue[]): ApiResult<RecipePlanSummary> {
  return {
    ok: true,
    value: Object.freeze({
      planId: null,
      status: "rejected",
      affectedObjectIds: Object.freeze([]),
      changedObjectIds: Object.freeze([]),
      issues: Object.freeze([...issues]),
      counts: Object.freeze({ lines: 0, notes: 0, events: 0 }),
    }),
  };
}

/** Build the policy-enforced `recipe` handle for one code cell. */
export function createRestrictedRecipeView(deps: RestrictedRecipeDeps): ReduxApi["recipe"] {
  const {
    base,
    nextOrigin,
    recipePlans,
    getExpectedRevisions,
    revisionIssues,
    consentIssues,
    issuesFor,
    advanceRevisions,
    emitTransaction,
    requestLabel,
  } = deps;
  return Object.freeze({
    availability: () => base.availability(),
    plan(planRequest: RecipePlanRequest): ApiResult<RecipePlanSummary> {
      if (!isRecord(planRequest) || !isRecord(planRequest.request)) {
        return base.plan(planRequest);
      }
      const label =
        typeof planRequest.label === "string" && planRequest.label.trim()
          ? planRequest.label.trim()
          : requestLabel(planRequest.request);
      const snapshot = getExpectedRevisions();
      const stale = revisionIssues(snapshot);
      if (stale.length) {
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(label ? { label } : {}),
          affectedObjectIds: [],
          issues: stale,
        });
        return rejectedRecipePlan(stale);
      }
      const consent = consentIssues();
      if (consent.length) {
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(label ? { label } : {}),
          affectedObjectIds: [],
          issues: consent,
        });
        return rejectedRecipePlan(consent);
      }
      let resolvedRequest: unknown;
      try {
        resolvedRequest = resolveValue(planRequest.request, planRequest.params ?? {});
      } catch {
        return base.plan(planRequest);
      }
      const issues = issuesFor(resolvedRequest);
      if (issues.length) {
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(label ? { label } : {}),
          affectedObjectIds: [],
          issues,
        });
        return rejectedRecipePlan(issues);
      }
      const origin = nextOrigin();
      const taggedInner = withTransactionOrigin(planRequest.request, origin);
      const taggedPlan = withTransactionOrigin({ ...planRequest, request: taggedInner }, origin);
      const result = base.plan(taggedPlan);
      if (result.ok && result.value.planId) {
        recipePlans.set(result.value.planId, {
          resolvedRequest,
          revisions: snapshot,
          label,
          diff: result.value.diff,
        });
      } else if (result.ok && result.value.status === "rejected") {
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(label ? { label } : {}),
          affectedObjectIds: result.value.affectedObjectIds,
          issues: result.value.issues,
        });
      }
      if (result.ok && result.value.diff) {
        recordAiPresencePreview(result.value.diff, {
          ...(label ? { label } : {}),
          status: result.value.status,
          affectedObjectIds: result.value.affectedObjectIds,
        });
      }
      return result;
    },
    async previewFrame(
      planId: string,
      request: PreviewFrameRequest,
    ): Promise<ApiResult<PreviewFrameImage>> {
      const stored = recipePlans.get(planId);
      if (!stored) {
        const unknown = unknownRecipePlan();
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: unknown.message ?? "Unknown recipe plan",
          },
        };
      }
      const consent = consentIssues();
      if (consent.length) {
        return {
          ok: false,
          error: {
            code: "rejected",
            message: consent[0].message ?? "Code execution is disabled",
          },
        };
      }
      recordAiPresenceFrame(request);
      return base.previewFrame(planId, request);
    },
    apply(planId: string): ApiResult<RecipeApplyResult> {
      const stored = recipePlans.get(planId);
      if (!stored) {
        const unknown = unknownRecipePlan();
        emitTransaction({
          source: "recipe",
          status: "rejected",
          affectedObjectIds: [],
          issues: [unknown],
        });
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: unknown.message ?? "Unknown recipe plan",
          },
        };
      }
      recipePlans.delete(planId);
      const stale = revisionIssues(stored.revisions);
      if (stale.length) {
        base.cancel(planId);
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(stored.label ? { label: stored.label } : {}),
          affectedObjectIds: [],
          issues: stale,
        });
        return {
          ok: false,
          error: {
            code: "stale_read",
            message: stale[0].message ?? "Code cell base revision is stale",
          },
        };
      }
      const issues = issuesFor(stored.resolvedRequest);
      if (issues.length) {
        base.cancel(planId);
        emitTransaction({
          source: "recipe",
          status: "rejected",
          ...(stored.label ? { label: stored.label } : {}),
          affectedObjectIds: [],
          issues,
        });
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: issues[0].message ?? "Recipe write was rejected by AI editing policy",
          },
        };
      }
      const applied = base.apply(planId);
      if (applied.ok) {
        if (applied.value.status === "committed") {
          advanceRevisions(true);
        }
        emitTransaction({
          source: "recipe",
          status: applied.value.status,
          ...(stored.label ? { label: stored.label } : {}),
          ...(applied.value.historyEntryId !== undefined
            ? { historyEntryId: applied.value.historyEntryId }
            : {}),
          affectedObjectIds: applied.value.affectedObjectIds,
          ...((applied.value.diff ?? stored.diff)
            ? { diff: applied.value.diff ?? stored.diff }
            : {}),
          issues: [],
        });
      } else {
        emitTransaction({
          source: "recipe",
          status: applied.error.code === "unavailable" ? "unavailable" : "rejected",
          ...(stored.label ? { label: stored.label } : {}),
          affectedObjectIds: [],
          issues: [Object.freeze({ code: applied.error.code, message: applied.error.message })],
        });
      }
      return applied;
    },
    cancel(planId: string): ApiResult<boolean> {
      if (!recipePlans.delete(planId)) {
        return { ok: true, value: false };
      }
      return base.cancel(planId);
    },
  });
}

/** Build the policy-enforced `library` handle whose asset writes re-check dynamic AI gates. */
export function createRestrictedLibraryView(deps: RestrictedLibraryDeps): ReduxApi["library"] {
  const { base, consentIssues, isAssetMutationAllowed, isSessionReadOnly, emitAssetChange } = deps;

  /** Wrap one project-scoped library handle so asset writes re-check dynamic AI gates. */
  const wrapLibraryProject = (project: LibraryProjectHandle): LibraryProjectHandle => {
    const guardAssetMutation = (action: "add" | "remove", name: string): void => {
      const capabilityAction = action === "add" ? "assets.add" : "assets.remove";
      const consent = consentIssues();
      if (consent.length) {
        const message = consent[0].message ?? "Code execution is disabled";
        emitAssetChange({ action, projectId: project.id, name, ok: false, error: message });
        throw new ExtensionCapabilityError("assets.write", capabilityAction);
      }
      if (!isAssetMutationAllowed()) {
        emitAssetChange({
          action,
          projectId: project.id,
          name,
          ok: false,
          error: "Library asset mutation is disabled for AI",
        });
        throw new ExtensionCapabilityError("assets.write", capabilityAction);
      }
      if (isSessionReadOnly()) {
        emitAssetChange({
          action,
          projectId: project.id,
          name,
          ok: false,
          error: "Editor session is read-only",
        });
        throw new Error("Editor session is read-only");
      }
    };
    const wrapped: LibraryProjectHandle = {
      ...project,
      addAsset: async (name, bytes, requestOptions) => {
        guardAssetMutation("add", name);
        try {
          const result = await project.addAsset(name, bytes, requestOptions);
          emitAssetChange({
            action: "add",
            projectId: project.id,
            name,
            ok: result.ok,
            ...(!result.ok ? { error: result.error.message } : {}),
          });
          return result;
        } catch (error) {
          emitAssetChange({
            action: "add",
            projectId: project.id,
            name,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      },
      removeAsset: async (name, requestOptions) => {
        guardAssetMutation("remove", name);
        try {
          const result = await project.removeAsset(name, requestOptions);
          emitAssetChange({
            action: "remove",
            projectId: project.id,
            name,
            ok: result.ok,
            ...(!result.ok ? { error: result.error.message } : {}),
          });
          return result;
        } catch (error) {
          emitAssetChange({
            action: "remove",
            projectId: project.id,
            name,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      },
    };
    return Object.freeze(wrapped);
  };

  return Object.freeze({
    availability: (...args: Parameters<ReduxApi["library"]["availability"]>) =>
      base.availability(...args),
    list: (...args: Parameters<ReduxApi["library"]["list"]>) => base.list(...args),
    create: (...args: Parameters<ReduxApi["library"]["create"]>) => base.create(...args),
    createRaw: (...args: Parameters<ReduxApi["library"]["createRaw"]>) => base.createRaw(...args),
    get current(): LibraryProjectHandle {
      return wrapLibraryProject(base.current);
    },
    scope(id: string): LibraryProjectHandle {
      return wrapLibraryProject(base.scope(id));
    },
  }) as ReduxApi["library"];
}
