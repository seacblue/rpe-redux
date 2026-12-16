/**
 * In-memory request log for the AI sessions inspector pane.
 *
 * Each proposal request is grouped by its MCP client/session id so the UI can
 * show folders of pending, accepted, rejected, or partially accepted work
 * beside the live AI-authored history entries of that session.
 */
import type { TransactionDiffSummary } from "../transaction/contract.ts";

/** Request sections a proposal can contain and partially accept. */
export const PROPOSAL_SECTION_IDS = [
  "metadata",
  "timing",
  "lines",
  "lineGroups",
  "notes",
  "events",
  "shaderEvents",
  "effects",
  "blockAreas",
  "markers",
  "curveNotes",
  "workspaceShaders",
] as const;

/** One top-level transaction section that can be accepted independently. */
export type ProposalSectionId = (typeof PROPOSAL_SECTION_IDS)[number];

/** Lifecycle of one AI proposal/review request. */
export type AiProposalRequestStatus =
  "pending" | "accepted" | "partial" | "rejected" | "superseded";

/** One recorded AI request shown inside its session folder. */
export interface AiProposalRequestRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly label: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly status: AiProposalRequestStatus;
  readonly affectedCount: number;
  readonly beatRange: { readonly start: number; readonly end: number } | null;
  readonly affectedLineIndices: readonly number[];
  readonly diff: TransactionDiffSummary | null;
  /** Top-level sections present in the original request. */
  readonly sections: readonly ProposalSectionId[];
  /** Sections chosen for a partial acceptance, when one happened. */
  readonly acceptedSections?: readonly ProposalSectionId[];
}

/** Return the known top-level sections present in one transaction request. */
export function proposalSectionsFromRequest(request: Record<string, unknown>): ProposalSectionId[] {
  return PROPOSAL_SECTION_IDS.filter((section) => request[section] !== undefined);
}

let records: readonly AiProposalRequestRecord[] = Object.freeze([]);
const listeners = new Set<() => void>();

/** Publish a new request snapshot to all inspector subscribers. */
function publish(next: readonly AiProposalRequestRecord[]): void {
  records = Object.freeze(next);
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Add one AI request to the newest-first log. */
export function recordAiProposalRequest(record: AiProposalRequestRecord): void {
  publish([record, ...records.filter((entry) => entry.id !== record.id)]);
}

/** Update one recorded request and notify the inspector. */
export function updateAiProposalRequest(
  id: string,
  patch: Partial<Omit<AiProposalRequestRecord, "id" | "createdAt">>,
): void {
  let changed = false;
  const next = records.map((record) => {
    if (record.id !== id) {
      return record;
    }
    changed = true;
    return Object.freeze({ ...record, ...patch, updatedAt: Date.now() });
  });
  if (changed) {
    publish(next);
  }
}

/** Read the current request records, newest first. */
export function getAiProposalRequests(): readonly AiProposalRequestRecord[] {
  return records;
}

/** Subscribe to request log updates. */
export function subscribeAiProposalRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Clear the request log when the mounted document or editor is disposed. */
export function clearAiProposalRequests(): void {
  if (records.length === 0) {
    return;
  }
  publish(Object.freeze([]));
}

/** Retire pending requests when a newer proposal or direct apply replaces them. */
export function supersedePendingAiProposalRequests(): void {
  let changed = false;
  const next = records.map((record) => {
    if (record.status !== "pending") {
      return record;
    }
    changed = true;
    return Object.freeze({ ...record, status: "superseded" as const, updatedAt: Date.now() });
  });
  if (changed) {
    publish(next);
  }
}
