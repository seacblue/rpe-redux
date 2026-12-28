/**
 * In-memory store for the active MCP chart proposal.
 *
 * A proposal is a validated transaction preview waiting for a human decision.
 * The store holds only a small display summary; the actual preview chart stays
 * in the transaction preview layer. UI overlays subscribe here while the MCP
 * adapter owns creation, acceptance, and rejection.
 */
import type { TransactionDiffSummary } from "../transaction/contract.ts";

/** Display summary of one pending AI proposal. */
export interface ActiveMcpProposal {
  readonly id: string;
  readonly label: string;
  /** Document identity used by chart-scoped automatic acceptance. */
  readonly chartKey: string;
  readonly createdAt: number;
  readonly status: "previewed" | "unchanged";
  readonly affectedCount: number;
  readonly diff: TransactionDiffSummary | null;
  /** Authored beat span of the AI proposal; human-authored chart state is untouched. */
  readonly beatRange: { readonly start: number; readonly end: number } | null;
  /** Judge lines touched by the proposal, for per-panel timeline highlighting. */
  readonly affectedLineIndices: readonly number[];
  /** Distinguishes the pending AI proposal from committed human edits. */
  readonly origin: "ai";
}

let active: ActiveMcpProposal | null = null;
const listeners = new Set<() => void>();

/** Publish a new active proposal and notify UI subscribers. */
export function setActiveMcpProposal(proposal: ActiveMcpProposal): void {
  active = Object.freeze(proposal);
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Clear the active proposal, optionally only when it still has this id. */
export function clearActiveMcpProposal(id?: string): void {
  if (id !== undefined && active?.id !== id) {
    return;
  }
  if (active === null) {
    return;
  }
  active = null;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Read the current proposal for UI rendering. */
export function getActiveMcpProposal(): ActiveMcpProposal | null {
  return active;
}

/** Subscribe to proposal changes; returns an unsubscribe function. */
export function subscribeActiveMcpProposal(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reset the module store for tests or a disposed editor mount. */
export function resetActiveMcpProposal(): void {
  active = null;
  listeners.clear();
}
