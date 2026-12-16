/**
 * Planning a raw chart transaction as a script-shaped plan.
 *
 * A package that wants to create a folder, rename the chart, or move a group is
 * not writing a script: it is issuing one transaction request. That request is not
 * expressible in the script language, so it does not go through the compiler. What
 * it does share is the plan shape and the commit path, which is why it produces the
 * same `RuntimePlan` a script does: one detached chart, the ids it touched, and the
 * fingerprint it started from.
 *
 * Parameter references (`{ expression: "name" }`, `{ parameter: "name" }`) are
 * resolved here, at the leaves of the request, before the transaction kernel sees
 * it. A name the caller did not supply refuses the plan rather than writing a hole.
 */

import type { ChartTransactionRequest } from "../../edit/transaction/contract.ts";
import { isChartTransactionRequest } from "../../edit/transaction/contract.ts";
import {
  applyRequest,
  fingerprint,
  issue,
  transactionChart,
  type MutableTransactionState,
} from "../../edit/transaction/service.ts";
import { collectChartObjectIds } from "../../edit/transaction/locations.ts";
import { assertChart, normalizeChartObjectIds } from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { checkSessionCollaborationLocks } from "../../edit/session/collaborationLockSeam.ts";
import type { EditorSession } from "../../edit/session/session.ts";
import type { ParamValue } from "../scriptUi.ts";
import { isRecord } from "../../utils/guards.ts";
import { originalObjectIds } from "./commit.ts";
import type { RuntimePlan, RuntimePlanResult } from "./runtime.ts";
import { errorMessage } from "../../utils/errors.ts";

/** Options for planning one transaction request. */
export interface PlanTransactionOptions {
  readonly params?: Readonly<Record<string, ParamValue>>;
}

/**
 * Plan one transaction request against a session without touching the document.
 *
 * The request may carry parameter references at any leaf. The plan always starts
 * from the session's current selection, and a transaction never changes it, so the
 * ids a plan reports are exactly the records the request touched.
 */
export function planChartTransaction(
  session: EditorSession | null,
  request: ChartTransactionRequest,
  options: PlanTransactionOptions = {},
): RuntimePlanResult {
  if (!session) {
    return { ok: false, reason: "Editor runtime is unavailable" };
  }
  if (session.readOnly || session.collaborationReadOnly) {
    return { ok: false, reason: "Editor is read-only", issues: [issue("editor.readOnly")] };
  }
  const beforeFingerprint = fingerprint(session.chart);
  try {
    const resolved = resolveValue(request, options.params ?? {});
    if (!isChartTransactionRequest(resolved)) {
      return { ok: false, reason: "Recipe step is not a valid chart transaction" };
    }
    if (resolved.workspaceShaders !== undefined) {
      const unsupported = issue(
        "workspaceShaders.unsupportedInRecipe",
        "workspaceShaders",
        undefined,
        "Workspace shader passes cannot be modified inside a recipe plan",
      );
      return {
        ok: false,
        reason: unsupported.message ?? unsupported.code,
        issues: [unsupported],
      };
    }
    const chart = transactionChart(structuredClone(session.chart));
    const state: MutableTransactionState = {
      chart,
      issues: [],
      affected: [],
      usedIds: collectChartObjectIds(chart),
      relationTouched: new Set(),
      clonedLines: new Set(),
    };
    applyRequest(state, resolved);
    if (state.issues.length > 0) {
      const [first] = state.issues;
      return {
        ok: false,
        reason: [first.code, first.path, first.message].filter(Boolean).join(": "),
        issues: state.issues,
      };
    }
    normalizeChartObjectIds(chart);
    assertChart(chart);
    const affectedObjectIds = Object.freeze([...state.affected]);
    const afterFingerprint = fingerprint(chart);
    if (afterFingerprint !== beforeFingerprint) {
      const lockConflicts = checkSessionCollaborationLocks(
        session,
        session.chart,
        chart,
        affectedObjectIds,
      );
      if (lockConflicts.length > 0) {
        const lockIssues = Object.freeze(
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
        );
        return {
          ok: false,
          reason: lockIssues[0].message ?? "Target is locked by a collaborator",
          issues: lockIssues,
        };
      }
    }
    const plan: RuntimePlan = Object.freeze({
      beforeFingerprint,
      afterFingerprint,
      chart,
      affectedObjectIds,
      changedObjectIds: affectedObjectIds,
      currentObjectIds: Object.freeze([...originalObjectIds(session)]),
      focus: session.focus,
      lineIndex: session.lineIndex,
      eventLayer: session.eventLayer,
      notices: Object.freeze([]),
      intermediate: Object.freeze([]),
    });
    return { ok: true, plan };
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
}

/** Recursively replace single-key parameter references with the caller's values. */
export function resolveValue(
  value: unknown,
  params: Readonly<Record<string, ParamValue>>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => resolveValue(entry, params));
  }
  if (!isRecord(value)) {
    return value;
  }
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === "expression" && typeof value.expression === "string") {
    return requireParameter(value.expression, params);
  }
  if (keys.length === 1 && keys[0] === "parameter" && typeof value.parameter === "string") {
    return requireParameter(value.parameter, params);
  }
  return Object.fromEntries(keys.map((key) => [key, resolveValue(value[key], params)]));
}

/** Read one parameter, refusing a name the caller did not supply. */
function requireParameter(name: string, params: Readonly<Record<string, ParamValue>>): ParamValue {
  if (!name || !Object.hasOwn(params, name)) {
    throw new Error(`Unknown step parameter: ${name || "<empty>"}`);
  }
  return params[name];
}
