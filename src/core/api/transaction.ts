/** Owns the frozen facade for atomic multi-object chart edits and history. */
import { getTransactionApi } from "../edit/transaction/service.ts";
import { apiCall, unavailableResult } from "./support.ts";
import type { ApiResult } from "./contract.ts";
import type {
  ChartPatch,
  ChartTransactionPreviewResult,
  ChartTransactionRequest,
  ChartTransactionResult,
  JudgeLinePatch,
  TransactionBlockAreaInsert,
  TransactionBlockAreaOperations,
  TransactionBlockAreaUpdate,
  TransactionCollectionCounts,
  TransactionConflict,
  TransactionCurveNotesInsert,
  TransactionDiffSummary,
  TransactionEffectInsert,
  TransactionEffectOperations,
  TransactionFieldChange,
  TransactionHistoryResult,
  TransactionHistoryState,
  TransactionLineInsert,
  TransactionLineTarget,
  TransactionJudgeLineUpdate,
  TransactionEventInsert,
  TransactionEventMove,
  TransactionEventOperations,
  TransactionHistorySummary,
  TransactionIssue,
  TransactionLineOperations,
  TransactionLineGroupOperations,
  TransactionMarkerInsert,
  TransactionMarkerOperations,
  TransactionMarkerUpdate,
  TransactionNoteInsert,
  TransactionNoteMove,
  TransactionNoteOperations,
  TransactionObjectUpdate,
  TransactionPreviewStatus,
  TransactionShaderEventInsert,
  TransactionShaderEventOperations,
  TransactionStatus,
  TransactionApplyInput,
  TransactionTimingOperations,
  TransactionUndoOptions,
} from "../edit/transaction/contract.ts";

type TransactionRuntime = NonNullable<ReturnType<typeof getTransactionApi>>;

/** Run one transaction call against the connected editor. */
function withTransaction<T>(run: (api: TransactionRuntime) => T): ApiResult<T> {
  const api = getTransactionApi();
  return api
    ? apiCall(() => run(api))
    : unavailableResult<T>("No editor transaction runtime connected");
}

/** Read-only transaction state exposed without granting chart writes. */
const transactionRead = Object.freeze({
  /** Undo and redo availability with their labels. */
  history(): ApiResult<TransactionHistoryState> {
    return withTransaction((api) => api.history());
  },
});

/** Transaction mutations and preview lifecycle exposed to plugins. */
const transactionWrite = Object.freeze({
  /** Validate and preview a transaction; returns a preview id when applicable. */
  preview(request: ChartTransactionRequest): ApiResult<ChartTransactionPreviewResult> {
    return withTransaction((api) => api.preview(request));
  },
  /** Apply either a new request or one explicitly selected preview. */
  apply(input: TransactionApplyInput): ApiResult<ChartTransactionResult> {
    return withTransaction((api) => api.apply(input));
  },
  /** Discard a preview; true when the id was known. */
  cancel(previewId: string): ApiResult<boolean> {
    return withTransaction((api) => api.cancel(previewId));
  },
  /** Undo a user transaction, or an explicitly selected AI transaction. */
  undo(options?: TransactionUndoOptions): ApiResult<TransactionHistoryResult> {
    return withTransaction((api) => api.undo(options));
  },
  /** Redo one undone transaction. */
  redo(): ApiResult<TransactionHistoryResult> {
    return withTransaction((api) => api.redo());
  },
});

/** Atomic chart edits and history grouped by read/write authority. */
export const transaction = Object.freeze({
  read: transactionRead,
  write: transactionWrite,
});

export type TransactionHandle = typeof transaction;

export type {
  ChartPatch,
  ChartTransactionPreviewResult,
  ChartTransactionRequest,
  ChartTransactionResult,
  TransactionApplyInput,
  JudgeLinePatch,
  TransactionBlockAreaInsert,
  TransactionBlockAreaOperations,
  TransactionBlockAreaUpdate,
  TransactionCollectionCounts,
  TransactionConflict,
  TransactionCurveNotesInsert,
  TransactionDiffSummary,
  TransactionEffectInsert,
  TransactionEffectOperations,
  TransactionFieldChange,
  TransactionHistoryResult,
  TransactionHistoryState,
  TransactionLineInsert,
  TransactionLineTarget,
  TransactionJudgeLineUpdate,
  TransactionEventInsert,
  TransactionEventMove,
  TransactionEventOperations,
  TransactionHistorySummary,
  TransactionIssue,
  TransactionLineOperations,
  TransactionLineGroupOperations,
  TransactionMarkerInsert,
  TransactionMarkerOperations,
  TransactionMarkerUpdate,
  TransactionNoteInsert,
  TransactionNoteMove,
  TransactionNoteOperations,
  TransactionObjectUpdate,
  TransactionPreviewStatus,
  TransactionShaderEventInsert,
  TransactionShaderEventOperations,
  TransactionStatus,
  TransactionTimingOperations,
  TransactionUndoOptions,
};

export { JUDGE_LINE_STRUCTURAL_FIELDS } from "../edit/transaction/contract.ts";
