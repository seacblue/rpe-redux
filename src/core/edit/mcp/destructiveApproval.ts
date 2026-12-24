/**
 * One-shot human approval for AI transactions that delete existing chart data.
 *
 * The module owns the small stateful seam between a rejected destructive
 * request and its explicitly approved retry. It deliberately does not decide
 * whether a caller is a human: the Harness or a human-facing host must only
 * replay the returned approval id after receiving that approval.
 */
import { isRecord } from "../../utils/guards.ts";

const DEFAULT_LEASE_MS = 5 * 60 * 1000;

/** Transaction collections whose delete arrays mutate existing chart data. */
const DESTRUCTIVE_COLLECTIONS = Object.freeze([
  "lines",
  "notes",
  "events",
  "shaderEvents",
  "effects",
  "blockAreas",
  "markers",
] as const);

export type DestructiveCollection = (typeof DESTRUCTIVE_COLLECTIONS)[number];

/** One delete collection represented in a human-readable approval summary. */
export interface DestructiveOperationSummary {
  readonly collection: DestructiveCollection;
  readonly path: `${DestructiveCollection}.delete`;
  readonly count: number;
  readonly targets: readonly unknown[];
}

/** Stable description of all destructive operations in one transaction. */
export interface DestructiveIntent {
  readonly digest: string;
  readonly totalCount: number;
  readonly operations: readonly DestructiveOperationSummary[];
}

/** Context bound to an approval lease and the retry that consumes it. */
export interface DestructiveApprovalContext {
  readonly request: unknown;
  readonly chartFingerprint: string;
  readonly clientId?: string;
  readonly approvalId?: string;
}

/** Details returned when a request must wait for human approval. */
export interface DestructiveApprovalRequirement {
  readonly approvalId: string;
  readonly intent: DestructiveIntent;
  readonly expiresAt: number;
  readonly message: string;
}

export type DestructiveApprovalDecision =
  | { readonly allowed: true; readonly intent: DestructiveIntent | null }
  | {
      readonly allowed: false;
      readonly intent: DestructiveIntent;
      readonly requirement: DestructiveApprovalRequirement;
    };

interface ApprovalLease {
  readonly approvalId: string;
  readonly key: string;
  readonly canonicalRequest: string;
  readonly digest: string;
  readonly chartFingerprint: string;
  readonly clientId: string;
  readonly expiresAt: number;
  readonly intent: DestructiveIntent;
}

export interface DestructiveApprovalGateOptions {
  readonly now?: () => number;
  readonly leaseMs?: number;
  readonly idFactory?: () => string;
}

export interface DestructiveApprovalGate {
  readonly check: (context: DestructiveApprovalContext) => DestructiveApprovalDecision;
  readonly clear: () => void;
}

/** Return a deterministic JSON representation with object keys sorted. */
function stableJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return "null";
}

/** Small deterministic digest; the lease itself remains the authoritative state. */
function digest(value: unknown): string {
  const text = stableJson(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Extract all delete operations without validating the rest of the transaction. */
export function destructiveIntent(request: unknown): DestructiveIntent | null {
  if (!isRecord(request)) {
    return null;
  }
  const operations: DestructiveOperationSummary[] = [];
  for (const collection of DESTRUCTIVE_COLLECTIONS) {
    const section = request[collection];
    if (!isRecord(section) || !Array.isArray(section.delete) || section.delete.length === 0) {
      continue;
    }
    operations.push(
      Object.freeze({
        collection,
        path: `${collection}.delete` as `${DestructiveCollection}.delete`,
        count: section.delete.length,
        targets: Object.freeze([...section.delete]),
      }),
    );
  }
  if (operations.length === 0) {
    return null;
  }
  const frozenOperations = Object.freeze(operations);
  return Object.freeze({
    digest: digest(request),
    totalCount: operations.reduce((sum, operation) => sum + operation.count, 0),
    operations: frozenOperations,
  });
}

function defaultIdFactory(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `del-${crypto.randomUUID()}`;
  }
  return `del-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function clientKey(clientId: string | undefined): string {
  return clientId?.trim() || "unassigned";
}

/** Create the in-memory approval lease ledger for one mounted editor runtime. */
export function createDestructiveApprovalGate(
  options: DestructiveApprovalGateOptions = {},
): DestructiveApprovalGate {
  const now = options.now ?? Date.now;
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const idFactory = options.idFactory ?? defaultIdFactory;
  const leases = new Map<string, ApprovalLease>();

  const requirement = (lease: ApprovalLease): DestructiveApprovalRequirement =>
    Object.freeze({
      approvalId: lease.approvalId,
      intent: lease.intent,
      expiresAt: lease.expiresAt,
      message: "Deleting existing chart objects requires explicit human approval.",
    });

  const check = (context: DestructiveApprovalContext): DestructiveApprovalDecision => {
    const intent = destructiveIntent(context.request);
    if (!intent) {
      return Object.freeze({ allowed: true, intent: null });
    }
    const client = clientKey(context.clientId);
    const canonicalRequest = stableJson(context.request);
    const key = `${client}|${context.chartFingerprint}|${intent.digest}`;
    const currentTime = now();
    const supplied = context.approvalId ? leases.get(context.approvalId) : undefined;
    if (
      supplied &&
      supplied.key === key &&
      supplied.canonicalRequest === canonicalRequest &&
      supplied.digest === intent.digest &&
      supplied.chartFingerprint === context.chartFingerprint &&
      supplied.clientId === client &&
      supplied.expiresAt > currentTime
    ) {
      leases.delete(supplied.approvalId);
      return Object.freeze({ allowed: true, intent });
    }
    if (supplied) {
      leases.delete(supplied.approvalId);
    }
    for (const [approvalId, lease] of leases) {
      if (lease.expiresAt <= currentTime) {
        leases.delete(approvalId);
      }
    }
    const existing = [...leases.values()].find(
      (lease) => lease.key === key && lease.canonicalRequest === canonicalRequest,
    );
    if (existing) {
      return Object.freeze({ allowed: false, intent, requirement: requirement(existing) });
    }
    const lease: ApprovalLease = Object.freeze({
      approvalId: idFactory(),
      key,
      canonicalRequest,
      digest: intent.digest,
      chartFingerprint: context.chartFingerprint,
      clientId: client,
      expiresAt: currentTime + leaseMs,
      intent,
    });
    leases.set(lease.approvalId, lease);
    return Object.freeze({ allowed: false, intent, requirement: requirement(lease) });
  };

  return Object.freeze({
    check,
    clear: () => leases.clear(),
  });
}
