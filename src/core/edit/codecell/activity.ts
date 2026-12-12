/**
 * The in-memory request and runtime audit log behind the AI activity pane.
 *
 * Records both desktop-bridge requests and direct `CodeCellRuntime` runs so
 * the user can inspect streaming logs, transaction diffs, policy rejections,
 * asset mutations, and raw request/response payloads. Entries are newest
 * first, frozen, and bounded by count and an incrementally tracked character
 * budget; the log stays in session memory and is never persisted.
 */
import type { CodeCellLog, CodeCellProfile, CodeCellResult } from "../../codecell/contract.ts";
import {
  subscribeCodeCellRuntimeEvents,
  type CodeCellAssetChange,
  type CodeCellRuntimeEvent,
  type CodeCellTransactionRecord,
} from "../../codecell/runtimeEvents.ts";
import { getSelectionSession } from "../selection/api.ts";
import { isRecord } from "../../utils/guards.ts";

const DEFAULT_LIMIT = 200;
const DEFAULT_BUDGET = 4 * 1024 * 1024;
const MAX_STREAMING_LOGS = 200;

/** Whether a recorded request is running, succeeded, or failed. */
export type CodeCellActivityStatus = "pending" | "ok" | "error";

/** Finer classification distinguishing policy/conflict rejections from crashes. */
export type CodeCellActivityOutcome = "pending" | "ok" | "rejected" | "error";

/** One bridge request or direct runtime cell execution and its audit data. */
export interface CodeCellActivityEntry {
  /** Stable per-log id so the view can key rows and locate pending work. */
  readonly id: string;
  /** Epoch milliseconds when the bridge accepted the frame or the run began. */
  readonly at: number;
  /** The JSON-RPC method, or `(unknown)` for a malformed frame. */
  readonly method: string;
  /** The complete request object as the client sent it. */
  readonly request: unknown;
  readonly status: CodeCellActivityStatus;
  /** Refined outcome separating rejected transactions from general errors. */
  readonly outcome?: CodeCellActivityOutcome;
  /** Runtime cell id when linked to live `CodeCellRuntime` audit events. */
  readonly runId?: string;
  /** Session identity active when this request or run started, preventing cross-chart rollbacks. */
  readonly sessionId?: string;
  /** Execution profile (`read` or `write`) when known. */
  readonly profile?: CodeCellProfile;
  /** Console logs streamed during execution or settled on completion. */
  readonly logs?: readonly CodeCellLog[];
  /** Chart transactions and recipes attempted during this run. */
  readonly transactions?: readonly CodeCellTransactionRecord[];
  /** Library asset mutations attempted during this run. */
  readonly assetChanges?: readonly CodeCellAssetChange[];
  /** Present once the request settles. */
  readonly response?: unknown;
  readonly durationMs?: number;
}

/** Settles one started entry with the response the bridge produced. */
export interface CodeCellActivityHandle {
  finish(response: unknown): void;
}

/** Retention, clock, and event-subscription options accepted by one log. */
export interface CodeCellActivityLogOptions {
  /** Maximum retained entries; defaults to 200. */
  limit?: number;
  /** Approximate retained JSON characters; defaults to 4 MiB. */
  budget?: number;
  /** Clock seam for tests; defaults to `Date.now`. */
  now?: () => number;
}

/** Reads the method from a request frame without trusting its shape. */
function methodOf(request: unknown): string {
  return isRecord(request) && typeof request.method === "string" && request.method.trim()
    ? request.method
    : "(unknown)";
}

/** Extracts the requested cell profile from a bridge request, when present. */
function profileOf(request: unknown): CodeCellProfile | undefined {
  if (!isRecord(request) || !isRecord(request.params)) {
    return undefined;
  }
  const profile = request.params.profile;
  if (profile === "read" || profile === "write") {
    return profile;
  }
  return undefined;
}

/** Extracts the submitted cell source text from a bridge request, when present. */
function requestSourceOf(request: unknown): string | null {
  if (!isRecord(request) || !isRecord(request.params)) {
    return null;
  }
  return typeof request.params.source === "string" ? request.params.source : null;
}

/** Whether a transaction status represents a refusal or conflict rather than success. */
function isRejectedTransactionStatus(status: unknown): boolean {
  return status === "rejected" || status === "conflict" || status === "unavailable";
}

/** Detects a rejected transaction/recipe payload inside a cell's return value. */
function responseHasRejectedTransaction(response: unknown): boolean {
  if (!isRecord(response) || !isRecord(response.value)) {
    return false;
  }
  const cellReturn = response.value.value;
  if (!isRecord(cellReturn)) {
    return false;
  }
  if (isRejectedTransactionStatus(cellReturn.status)) {
    return true;
  }
  if (isRecord(cellReturn.value) && isRejectedTransactionStatus(cellReturn.value.status)) {
    return true;
  }
  return false;
}

/** Maps a settled response plus observed transactions/assets onto status and outcome. */
function resolveSettlement(
  method: string,
  response: unknown,
  transactions: readonly CodeCellTransactionRecord[] = [],
  assetChanges: readonly CodeCellAssetChange[] = [],
): { readonly status: CodeCellActivityStatus; readonly outcome: CodeCellActivityOutcome } {
  if (!isRecord(response) || response.ok !== true) {
    return { status: "error", outcome: "error" };
  }
  const isCellMethod = method === "cell.run" || method === "code.run";
  if (isCellMethod && isRecord(response.value) && response.value.ok === false) {
    return { status: "error", outcome: "error" };
  }
  if (
    transactions.some((record) => isRejectedTransactionStatus(record.status)) ||
    assetChanges.some((change) => change.ok === false) ||
    (isCellMethod && responseHasRejectedTransaction(response))
  ) {
    return { status: "error", outcome: "rejected" };
  }
  return { status: "ok", outcome: "ok" };
}

/** Serialized size used only for incremental retention accounting. */
function sizeOf(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** Wraps a direct runtime result in the same envelope the bridge emits. */
function directRuntimeResponse(result: CodeCellResult): unknown {
  if (result.error) {
    return Object.freeze({
      ok: false,
      error: result.error,
      value: result,
      revisions: result.endRevisions,
    });
  }
  return Object.freeze({
    ok: true,
    value: result,
    revisions: result.endRevisions,
  });
}

interface ActiveRunBinding {
  readonly entryId: string;
  readonly fromBridge: boolean;
}

/** Observable, bounded log of AI bridge requests and direct cell runs. */
export class CodeCellActivityLog {
  private readonly limit: number;
  private readonly budget: number;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly entrySizes = new WeakMap<CodeCellActivityEntry, number>();
  private readonly activeRuns = new Map<string, ActiveRunBinding>();
  private entries: readonly CodeCellActivityEntry[] = Object.freeze([]);
  private totalSize = 0;
  private discarded = 0;
  private sequence = 0;

  /** Build a log with the given retention bounds and clock. */
  constructor(options: CodeCellActivityLogOptions = {}) {
    this.limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
    this.budget = Math.max(1, options.budget ?? DEFAULT_BUDGET);
    this.now = options.now ?? Date.now;
  }

  /** Observe new, updated, settled, or cleared entries. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The current list, newest first. */
  get(): readonly CodeCellActivityEntry[] {
    return this.entries;
  }

  /** Number of older entries evicted by the count or character retention budget. */
  get discardedCount(): number {
    return this.discarded;
  }

  /** Drop every retained entry and reset the discarded counter. */
  clear(): void {
    if (!this.entries.length && this.discarded === 0) {
      return;
    }
    this.entries = Object.freeze([]);
    this.totalSize = 0;
    this.discarded = 0;
    this.activeRuns.clear();
    this.publish();
  }

  /** Subscribe this log to live `CodeCellRuntime` audit events; returns a disposer. */
  attachRuntimeEvents(
    subscribe: (
      listener: (event: CodeCellRuntimeEvent) => void,
    ) => () => void = subscribeCodeCellRuntimeEvents,
  ): () => void {
    return subscribe((event) => this.handleRuntimeEvent(event));
  }

  /** Start one bridge entry; the returned handle records the response and duration. */
  begin(request: unknown): CodeCellActivityHandle {
    const id = `activity-${++this.sequence}`;
    const at = this.now();
    const method = methodOf(request);
    const profile = profileOf(request);
    const sessionId = getSelectionSession()?.sessionId;
    const entry: CodeCellActivityEntry = Object.freeze({
      id,
      at,
      method,
      request,
      status: "pending",
      outcome: "pending",
      ...(sessionId ? { sessionId } : {}),
      ...(profile ? { profile } : {}),
    });
    const initialSize = sizeOf(request) + method.length + 32;
    this.insertEntry(entry, initialSize);
    let settled = false;
    return Object.freeze({
      finish: (response: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        const responseSize = sizeOf(response);
        this.updateEntry(
          id,
          (current) => {
            const settledState = resolveSettlement(
              current.method,
              response,
              current.transactions,
              current.assetChanges,
            );
            const runtimeLogs =
              !current.logs?.length &&
              isRecord(response) &&
              isRecord(response.value) &&
              Array.isArray(response.value.logs)
                ? Object.freeze([...(response.value.logs as CodeCellLog[])])
                : current.logs;
            return Object.freeze({
              ...current,
              status: settledState.status,
              outcome: settledState.outcome,
              ...(runtimeLogs ? { logs: runtimeLogs } : {}),
              response,
              durationMs: Math.max(0, this.now() - at),
            });
          },
          responseSize,
        );
      },
    });
  }

  /** Fold one live runtime event into its linked bridge row or a direct row. */
  private handleRuntimeEvent(event: CodeCellRuntimeEvent): void {
    switch (event.type) {
      case "start": {
        const sessionId = getSelectionSession()?.sessionId;
        const pendingBridge = this.findPendingBridgeEntry(event.source);
        if (pendingBridge) {
          this.activeRuns.set(event.run.id, { entryId: pendingBridge.id, fromBridge: true });
          this.updateEntry(
            pendingBridge.id,
            (current) =>
              Object.freeze({
                ...current,
                runId: event.run.id,
                ...(!current.sessionId && sessionId ? { sessionId } : {}),
                profile: event.run.profile,
                logs: current.logs ?? Object.freeze([]),
                transactions: current.transactions ?? Object.freeze([]),
                assetChanges: current.assetChanges ?? Object.freeze([]),
              }),
            event.run.id.length,
          );
          return;
        }
        const id = `activity-${++this.sequence}`;
        const request = Object.freeze({
          method: "cell.run",
          params: Object.freeze({
            source: event.source,
            profile: event.run.profile,
          }),
        });
        const entry: CodeCellActivityEntry = Object.freeze({
          id,
          at: Number.isFinite(event.run.startedAt) ? event.run.startedAt : this.now(),
          method: "cell.run",
          request,
          status: "pending",
          outcome: "pending",
          runId: event.run.id,
          ...(sessionId ? { sessionId } : {}),
          profile: event.run.profile,
          logs: Object.freeze([]),
          transactions: Object.freeze([]),
          assetChanges: Object.freeze([]),
        });
        this.activeRuns.set(event.run.id, { entryId: id, fromBridge: false });
        this.insertEntry(entry, sizeOf(request) + "cell.run".length + event.run.id.length + 32);
        return;
      }
      case "log": {
        const binding = this.activeRuns.get(event.runId);
        if (!binding) {
          return;
        }
        const logSize = sizeOf(event.log);
        this.updateEntry(
          binding.entryId,
          (current) => {
            const previous = current.logs ?? [];
            if (previous.length >= MAX_STREAMING_LOGS) {
              return current;
            }
            return Object.freeze({
              ...current,
              logs: Object.freeze([...previous, Object.freeze({ ...event.log })]),
            });
          },
          logSize,
        );
        return;
      }
      case "transaction": {
        const binding = this.activeRuns.get(event.runId);
        if (!binding) {
          return;
        }
        const recordSize = sizeOf(event.record);
        this.updateEntry(
          binding.entryId,
          (current) => {
            const nextTransactions = Object.freeze([
              ...(current.transactions ?? []),
              Object.freeze({ ...event.record }),
            ]);
            const settledState =
              current.status === "pending"
                ? null
                : resolveSettlement(
                    current.method,
                    current.response,
                    nextTransactions,
                    current.assetChanges,
                  );
            return Object.freeze({
              ...current,
              transactions: nextTransactions,
              ...(settledState
                ? { status: settledState.status, outcome: settledState.outcome }
                : {}),
            });
          },
          recordSize,
        );
        return;
      }
      case "asset": {
        const binding = this.activeRuns.get(event.runId);
        if (!binding) {
          return;
        }
        const changeSize = sizeOf(event.change);
        this.updateEntry(
          binding.entryId,
          (current) => {
            const nextAssets = Object.freeze([
              ...(current.assetChanges ?? []),
              Object.freeze({ ...event.change }),
            ]);
            const settledState =
              current.status === "pending"
                ? null
                : resolveSettlement(
                    current.method,
                    current.response,
                    current.transactions,
                    nextAssets,
                  );
            return Object.freeze({
              ...current,
              assetChanges: nextAssets,
              ...(settledState
                ? { status: settledState.status, outcome: settledState.outcome }
                : {}),
            });
          },
          changeSize,
        );
        return;
      }
      case "finish": {
        const binding = this.activeRuns.get(event.runId);
        this.activeRuns.delete(event.runId);
        if (!binding) {
          return;
        }
        const finalTransactions = Object.freeze(
          event.transactions.map((record) => Object.freeze({ ...record })),
        );
        const finalAssets = Object.freeze(
          event.assetChanges.map((change) => Object.freeze({ ...change })),
        );
        const finalLogs = Object.freeze(event.result.logs.map((log) => Object.freeze({ ...log })));
        if (binding.fromBridge) {
          const existing = this.entries.find((item) => item.id === binding.entryId);
          const extraTx =
            existing && (existing.transactions?.length ?? 0) >= finalTransactions.length
              ? 0
              : sizeOf(finalTransactions.slice(existing?.transactions?.length ?? 0));
          const extraAssets =
            existing && (existing.assetChanges?.length ?? 0) >= finalAssets.length
              ? 0
              : sizeOf(finalAssets.slice(existing?.assetChanges?.length ?? 0));
          this.updateEntry(
            binding.entryId,
            (current) => {
              const transactions = finalTransactions.length
                ? finalTransactions
                : (current.transactions ?? finalTransactions);
              const assetChanges = finalAssets.length
                ? finalAssets
                : (current.assetChanges ?? finalAssets);
              const logs = finalLogs.length ? finalLogs : (current.logs ?? finalLogs);
              const settledState =
                current.status === "pending"
                  ? null
                  : resolveSettlement(current.method, current.response, transactions, assetChanges);
              return Object.freeze({
                ...current,
                logs,
                transactions,
                assetChanges,
                ...(settledState
                  ? { status: settledState.status, outcome: settledState.outcome }
                  : {}),
              });
            },
            extraTx + extraAssets,
          );
          return;
        }
        const response = directRuntimeResponse(event.result);
        this.updateEntry(
          binding.entryId,
          (current) => {
            const transactions = finalTransactions.length
              ? finalTransactions
              : (current.transactions ?? finalTransactions);
            const assetChanges = finalAssets.length
              ? finalAssets
              : (current.assetChanges ?? finalAssets);
            const logs = finalLogs.length ? finalLogs : (current.logs ?? finalLogs);
            const settledState = resolveSettlement(
              current.method,
              response,
              transactions,
              assetChanges,
            );
            return Object.freeze({
              ...current,
              status: settledState.status,
              outcome: settledState.outcome,
              logs,
              transactions,
              assetChanges,
              response,
              durationMs: Math.max(0, Math.round(event.result.durationMs)),
            });
          },
          sizeOf(response),
        );
        return;
      }
    }
  }

  /** Locate the pending bridge cell row that triggered a runtime start event. */
  private findPendingBridgeEntry(source: string): CodeCellActivityEntry | null {
    let fallback: CodeCellActivityEntry | null = null;
    for (const entry of this.entries) {
      if (
        entry.status !== "pending" ||
        entry.runId !== undefined ||
        (entry.method !== "cell.run" && entry.method !== "code.run")
      ) {
        continue;
      }
      if (requestSourceOf(entry.request) === source) {
        return entry;
      }
      fallback ??= entry;
    }
    return fallback;
  }

  /** Prepend one entry with its cached size and trim overflow from the tail. */
  private insertEntry(entry: CodeCellActivityEntry, estimatedSize: number): void {
    const size = Math.max(1, estimatedSize);
    this.entrySizes.set(entry, size);
    this.totalSize += size;
    const next = [entry, ...this.entries];
    this.entries = this.evictOverflow(next);
    this.publish();
  }

  /** Replace one retained entry in place and adjust the incremental byte total. */
  private updateEntry(
    id: string,
    updater: (current: CodeCellActivityEntry) => CodeCellActivityEntry,
    deltaSize: number,
  ): void {
    const index = this.entries.findIndex((current) => current.id === id);
    if (index === -1) {
      return;
    }
    const previous = this.entries[index];
    const updated = updater(previous);
    if (updated === previous) {
      return;
    }
    const previousSize = this.entrySizes.get(previous) ?? 0;
    const nextSize = Math.max(1, previousSize + Math.max(0, deltaSize));
    this.entrySizes.set(updated, nextSize);
    this.totalSize = Math.max(0, this.totalSize + (nextSize - previousSize));
    const next = [...this.entries];
    next[index] = updated;
    this.entries = this.evictOverflow(next);
    this.publish();
  }

  /** Evict oldest entries from the tail in O(evicted) using cached entry sizes. */
  private evictOverflow(list: CodeCellActivityEntry[]): readonly CodeCellActivityEntry[] {
    while (list.length > this.limit || (list.length > 1 && this.totalSize > this.budget)) {
      const removed = list.pop();
      if (!removed) {
        break;
      }
      const removedSize = this.entrySizes.get(removed) ?? 0;
      this.totalSize = Math.max(0, this.totalSize - removedSize);
      this.discarded += 1;
      if (removed.runId && this.activeRuns.get(removed.runId)?.entryId === removed.id) {
        this.activeRuns.delete(removed.runId);
      }
    }
    return Object.freeze(list);
  }

  /** Notify subscribers over a copy so unsubscribing during a pass is safe. */
  private publish(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

/** The application-wide log; bridge requests and runtime events both record here. */
export const codeCellActivity = new CodeCellActivityLog();
codeCellActivity.attachRuntimeEvents();
