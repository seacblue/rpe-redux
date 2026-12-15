/**
 * Structured runtime audit events published by `CodeCellRuntime`.
 *
 * The AI activity log and live status controls subscribe here so they observe
 * streaming logs, transaction diffs, rejected writes, asset mutations, and
 * non-bridge runs without coupling `core/codecell` to the bridge or React UI.
 */
import type { TransactionDiffSummary, TransactionIssue } from "../edit/transaction/contract.ts";
import type { CodeCellLog, CodeCellProfile, CodeCellResult } from "./contract.ts";

/** One transaction or recipe write attempt observed during a code-cell run. */
export interface CodeCellTransactionRecord {
  readonly source: "transaction" | "recipe";
  readonly status: "committed" | "unchanged" | "rejected" | "conflict" | "unavailable";
  readonly label?: string;
  readonly historyEntryId?: number;
  /** Session identity that recorded `historyEntryId`, preventing cross-chart rollbacks. */
  readonly sessionId?: string;
  readonly affectedObjectIds: readonly string[];
  readonly diff?: TransactionDiffSummary;
  readonly issues: readonly TransactionIssue[];
}

/** One library asset mutation attempt observed during a code-cell run. */
export interface CodeCellAssetChange {
  readonly action: "add" | "remove";
  readonly projectId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly error?: string;
}

/** Live metadata for the currently executing code cell. */
export interface CodeCellActiveRun {
  readonly id: string;
  readonly profile: CodeCellProfile;
  readonly startedAt: number;
}

/** Lifecycle events emitted while a code cell executes. */
export type CodeCellRuntimeEvent =
  | {
      readonly type: "start";
      readonly run: CodeCellActiveRun;
      readonly source: string;
    }
  | {
      readonly type: "log";
      readonly runId: string;
      readonly log: CodeCellLog;
    }
  | {
      readonly type: "transaction";
      readonly runId: string;
      readonly record: CodeCellTransactionRecord;
    }
  | {
      readonly type: "asset";
      readonly runId: string;
      readonly change: CodeCellAssetChange;
    }
  | {
      readonly type: "roomBlocked";
      /** The refused bridge or runtime action, such as `cell.run`. */
      readonly action: string;
      readonly at: number;
    }
  | {
      readonly type: "finish";
      readonly runId: string;
      readonly result: CodeCellResult;
      readonly transactions: readonly CodeCellTransactionRecord[];
      readonly assetChanges: readonly CodeCellAssetChange[];
    };

type CodeCellRuntimeEventListener = (event: CodeCellRuntimeEvent) => void;

const listeners = new Set<CodeCellRuntimeEventListener>();

/** Subscribe to live Code Cell runtime audit events; returns a disposer. */
export function subscribeCodeCellRuntimeEvents(listener: CodeCellRuntimeEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Emit one runtime audit event, isolating subscriber errors from execution. */
export function emitCodeCellRuntimeEvent(event: CodeCellRuntimeEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error("[redux.codecell] runtime event listener failed", error);
    }
  }
}
