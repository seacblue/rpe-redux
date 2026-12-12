/**
 * Owner-scoped detached recipe plans.
 *
 * Plans never cross the sandbox bridge. Keeping the store here, rather than in
 * the API facade, lets the runtime clear one owner's plans during teardown and
 * prevents one package from consuming another package's plan by id.
 */
import type { HistoryEntryOrigin } from "../edit/session/history.ts";
import type { TransactionDiffSummary } from "../edit/transaction/contract.ts";
import type { ParamValue } from "./scriptUi.ts";
import type { RuntimePlan } from "./compiler/runtime.ts";

export interface StoredRecipePlan {
  readonly id: string;
  readonly owner: string;
  readonly label: string;
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly plan: RuntimePlan;
  readonly createdAt: number;
  readonly origin?: HistoryEntryOrigin;
  readonly diff?: TransactionDiffSummary;
}

const MAX_PLANS = 32;
const PLAN_TTL_MS = 15 * 60_000;
const plans = new Map<string, StoredRecipePlan>();
let sequence = 0;

/** Drop expired and excess plans; the map stays bounded for long sessions. */
function prunePlans(now = Date.now()): void {
  for (const [id, entry] of plans) {
    if (now - entry.createdAt > PLAN_TTL_MS) {
      plans.delete(id);
    }
  }
  while (plans.size > MAX_PLANS) {
    const oldest = plans.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    plans.delete(oldest);
  }
}

/** Store one plan under the owner that created it and return its plan id. */
export function storeRecipePlan(
  owner: string,
  plan: RuntimePlan,
  label: string,
  params: Readonly<Record<string, ParamValue>>,
  options: {
    readonly origin?: HistoryEntryOrigin;
    readonly diff?: TransactionDiffSummary;
  } = {},
): string {
  const now = Date.now();
  sequence += 1;
  const id = `recipe-plan-${now.toString(36)}-${sequence.toString(36)}`;
  plans.set(id, {
    id,
    owner,
    label,
    params: Object.freeze({ ...params }),
    plan,
    createdAt: now,
    ...(options.origin ? { origin: Object.freeze({ ...options.origin }) } : {}),
    ...(options.diff ? { diff: options.diff } : {}),
  });
  prunePlans(now);
  return id;
}

/**
 * Read one plan without removing it when its owner matches.
 *
 * Returns `undefined` when the plan is missing, belongs to another owner, or
 * has expired past the retention TTL (deleting the expired entry).
 */
export function peekRecipePlan(owner: string, id: string): StoredRecipePlan | undefined {
  const entry = plans.get(id);
  if (!entry || entry.owner !== owner) {
    return undefined;
  }
  if (Date.now() - entry.createdAt > PLAN_TTL_MS) {
    plans.delete(id);
    return undefined;
  }
  return entry;
}

/**
 * Remove and return one plan when its owner matches and it has not expired.
 *
 * Used to release a retained plan once a commit completes.
 */
export function consumeRecipePlan(owner: string, id: string): StoredRecipePlan | undefined {
  const entry = plans.get(id);
  if (!entry || entry.owner !== owner) {
    return undefined;
  }
  plans.delete(id);
  return Date.now() - entry.createdAt > PLAN_TTL_MS ? undefined : entry;
}

/** Remove and return one plan only when its owner matches. */
export function takeRecipePlan(owner: string, id: string): StoredRecipePlan | undefined {
  return consumeRecipePlan(owner, id);
}

/** Remove one plan only when its owner matches. */
export function cancelRecipePlan(owner: string, id: string): boolean {
  const entry = plans.get(id);
  if (!entry || entry.owner !== owner) {
    return false;
  }
  plans.delete(id);
  return true;
}

/** Drop every plan for one owner, or every plan when no owner is supplied. */
export function clearRecipePlans(owner?: string): void {
  if (owner === undefined) {
    plans.clear();
    return;
  }
  for (const [id, entry] of plans) {
    if (entry.owner === owner) {
      plans.delete(id);
    }
  }
}
