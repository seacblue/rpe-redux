/**
 * Public transaction API binding. The apply kernel lives in `apply.ts`; this
 * module only connects the mounted session to the plugin facade and re-exports
 * the kernel for internal callers.
 */
import type {
  ChartTransactionPreviewResult,
  ChartTransactionResult,
  TransactionApplyInput,
  TransactionHistoryResult,
  TransactionHistoryState,
  TransactionUndoOptions,
} from "./contract.ts";
import { MCP_HISTORY_ORIGIN } from "../../mcp/constants.ts";
import { createLateBound } from "../../utils/lateBound.ts";
import type { EditorSession } from "../session/session.ts";
import { selectiveUndo } from "../session/selectiveUndo.ts";
import { chartFingerprint } from "../document/chartRevision.ts";
import {
  applyChartTransaction,
  cancelPreviewTransaction,
  previewChartTransaction,
} from "./preview.ts";

export {
  applyRequest,
  commitTransaction,
  fingerprint,
  freezeIds,
  freezeIssues,
  issue,
  result,
  transactionChart,
  transactionLabel,
  type MutableTransactionState,
} from "./apply.ts";

interface TransactionApiHost {
  session(): EditorSession | null;
  revision?(): { readonly generation: number };
}

/** Connect the mounted editor to the public transaction facade. */
function createTransactionApi(host: TransactionApiHost) {
  /** Reads the undo/redo state exposed by the facade. */
  const historyOf = (session: EditorSession | null): TransactionHistoryState => ({
    canUndo: Boolean(session?.history.undoStack.length),
    canRedo: Boolean(session?.history.redoStack.length),
    undoLabel: session?.history.undoStack.at(-1)?.label,
    redoLabel: session?.history.redoStack.at(-1)?.label,
  });
  /** Travels one history step and reports fingerprints around the move. */
  const travel = (direction: "undo" | "redo"): TransactionHistoryResult => {
    const session = host.session();
    if (!session) {
      return {
        changed: false,
        beforeFingerprint: "",
        afterFingerprint: "",
        history: historyOf(null),
      };
    }
    const beforeFingerprint = chartFingerprint(session.chart);
    const changed = session.travel(direction);
    return {
      changed,
      beforeFingerprint,
      afterFingerprint: chartFingerprint(session.chart),
      history: historyOf(session),
    };
  };
  return {
    version: 1,
    apply(input: TransactionApplyInput): ChartTransactionResult {
      const isObject = typeof input === "object" && input !== null;
      const requestOrPreviewId =
        isObject && "previewId" in input
          ? input.previewId
          : isObject && "request" in input
            ? input.request
            : null;
      return applyChartTransaction(host.session(), requestOrPreviewId, undefined, {
        currentGeneration: host.revision?.().generation ?? 0,
      });
    },
    preview(request: unknown): ChartTransactionPreviewResult {
      return previewChartTransaction(host.session(), request, {
        currentGeneration: host.revision?.().generation ?? 0,
      });
    },
    cancel(previewId: string): boolean {
      return cancelPreviewTransaction(host.session(), previewId);
    },
    history(): TransactionHistoryState {
      return historyOf(host.session());
    },
    undo(options: TransactionUndoOptions = {}): TransactionHistoryResult {
      const hasSelector =
        options.entryId !== undefined ||
        options.requestId !== undefined ||
        options.clientId !== undefined;
      return hasSelector ? this.undoSelected(options) : travel("undo");
    },
    redo(): TransactionHistoryResult {
      return travel("redo");
    },
    undoSelected(options: TransactionUndoOptions = {}): TransactionHistoryResult {
      const session = host.session();
      if (!session || !session.editable) {
        return {
          changed: false,
          beforeFingerprint: session ? chartFingerprint(session.chart) : "",
          afterFingerprint: session ? chartFingerprint(session.chart) : "",
          history: historyOf(session),
          status: "unavailable",
        };
      }
      const beforeFingerprint = chartFingerprint(session.chart);
      const stack = session.history.undoStack;
      const entryId = options.entryId;
      const requestId = options.requestId;
      const clientId = options.clientId;
      let targetIndex = -1;

      const matchesRequestId = (
        origin: { readonly requestId?: string; readonly cellId?: string } | undefined,
      ): boolean =>
        requestId === undefined || origin?.requestId === requestId || origin?.cellId === requestId;

      const matchesClientId = (origin: { readonly clientId?: string } | undefined): boolean =>
        clientId === undefined || origin?.clientId === clientId;

      const isOwnCollaborativeEntry = (
        origin: { readonly clientId?: string } | undefined,
      ): boolean =>
        !session.collaborationActive || origin?.clientId === session.collaborationActorId;

      if (entryId !== undefined) {
        if (!Number.isSafeInteger(entryId) || entryId <= 0) {
          return {
            changed: false,
            beforeFingerprint,
            afterFingerprint: beforeFingerprint,
            history: historyOf(session),
            status: "rejected",
          };
        }
        const index = stack.findIndex((entry) => entry.id === entryId);
        const entry = index >= 0 ? stack[index] : undefined;
        if (
          !entry ||
          entry.origin?.kind !== MCP_HISTORY_ORIGIN ||
          entry.origin?.remote === true ||
          entry.origin?.compensated ||
          !isOwnCollaborativeEntry(entry.origin) ||
          !matchesRequestId(entry.origin) ||
          !matchesClientId(entry.origin)
        ) {
          return {
            changed: false,
            beforeFingerprint,
            afterFingerprint: beforeFingerprint,
            history: historyOf(session),
            status: "rejected",
          };
        }
        targetIndex = index;
      } else {
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          const entry = stack[index];
          if (
            entry.origin?.kind !== MCP_HISTORY_ORIGIN ||
            entry.origin?.remote === true ||
            entry.origin?.compensated ||
            !isOwnCollaborativeEntry(entry.origin)
          ) {
            continue;
          }
          if (!matchesRequestId(entry.origin) || !matchesClientId(entry.origin)) {
            continue;
          }
          targetIndex = index;
          break;
        }
      }

      if (targetIndex < 0) {
        return {
          changed: false,
          beforeFingerprint,
          afterFingerprint: beforeFingerprint,
          history: historyOf(session),
          status: "unavailable",
        };
      }

      const target = stack[targetIndex];
      const isTopEntry = targetIndex === stack.length - 1;
      const outcome = selectiveUndo(session, target.id, `Undo AI: ${target.label}`);
      if (outcome.status === "committed") {
        return {
          changed: true,
          beforeFingerprint,
          afterFingerprint: chartFingerprint(session.chart),
          history: historyOf(session),
          status: "committed",
          entryId: outcome.entryId,
        };
      }
      // Structural line changes at the top of the solo stack cannot 3-way merge
      // in selectiveUndo; fall back to a normal undo only when no human edits
      // sit above the AI transaction.
      if (outcome.status === "conflict" && isTopEntry && !session.collaborationActive) {
        const undone = session.travel("undo");
        return {
          changed: undone,
          beforeFingerprint,
          afterFingerprint: chartFingerprint(session.chart),
          history: historyOf(session),
          status: undone ? "committed" : "rejected",
          ...(undone ? { entryId: target.id } : {}),
        };
      }
      return {
        changed: false,
        beforeFingerprint,
        afterFingerprint: chartFingerprint(session.chart),
        history: historyOf(session),
        status: outcome.status,
        ...(outcome.status === "conflict"
          ? { conflictPaths: Object.freeze([...outcome.paths]) }
          : {}),
      };
    },
  };
}

const transactionApiBinding = createLateBound<ReturnType<typeof createTransactionApi>>();

/** Bind the transaction facade to one mounted editor session. */
export function connectTransactionApi(host: TransactionApiHost): () => void {
  return transactionApiBinding.bind(createTransactionApi(host));
}

/** Read the currently mounted transaction facade, if any. */
export function getTransactionApi(): ReturnType<typeof createTransactionApi> | null {
  return transactionApiBinding.value();
}
