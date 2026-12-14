/**
 * Tracks the currently or most recently opened script in the workbench and
 * provides the quick-run command wired to `workspace.scripts.quickRunActive`.
 *
 * Host-independent: Toast delivery goes through a late-bound notifier attached
 * by the frontend shortcut bridge (with a fallback to the shared script UI
 * host), so `core/` stays free of React and design-layer imports.
 */
import { tRaw } from "../../i18n/index.ts";
import { createLateBound } from "../utils/lateBound.ts";
import type { ScriptProgram } from "./scriptProgram.ts";
import type { ScriptRunStatus } from "./scriptRunHistory.ts";
import { scriptRegistry, type ScriptRunSummary } from "./scripts.ts";
import { getScriptUiHost } from "./scriptUi.ts";

/** Stable global shortcut id for quick-running the active workbench script. */
export const QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID = "workspace.scripts.quickRunActive";

/** Stable toast key so repeated quick-runs update cleanly without flooding the stack. */
const QUICK_RUN_TOAST_KEY = "workspace.scripts.quickRunActive";

/** Notice payload emitted when a quick-run finishes, fails, or has no active target. */
export interface ActiveWorkbenchScriptNotice {
  readonly message: string;
  readonly level: "info" | "success" | "warning" | "error";
  readonly key?: string;
  readonly durationMs?: number;
}

/** Host sink that surfaces quick-run notices as Toasts. */
export type ActiveWorkbenchScriptNotifier = (notice: ActiveWorkbenchScriptNotice) => void;

/** Result returned by `runActiveWorkbenchScript()` and custom workbench runners. */
export interface ActiveWorkbenchScriptRunOutcome {
  readonly ok: boolean;
  readonly affectedCount?: number;
  readonly status?: ScriptRunStatus;
  readonly reason?: string;
  readonly cancelled?: true;
}

/** Descriptor for the currently or most recently opened workbench script. */
export interface ActiveWorkbenchScriptTarget {
  /** Stable selection or registry key identifying the script. */
  readonly key: string;
  /** Localized or user-authored label shown in quick-run Toasts. */
  readonly label: string;
  /** Registered shortcut id associated with this script, when available. */
  readonly shortcutId?: string;
  /** Built-in read-only scripts always run their registered body without draft overrides. */
  readonly readOnly?: boolean;
  /** Registered `scriptRegistry` key (`owner:id`), defaulting to `key`. */
  readonly registryKey?: string;
  /** Dynamic getter for the live unsaved/draft program currently edited in the workbench. */
  readonly getProgramOverride?: () => ScriptProgram | undefined;
  /** Static live draft program override when the caller updates target on each edit. */
  readonly programOverride?: ScriptProgram;
  /**
   * Optional runner callback (e.g. for local workbench scripts not registered
   * in `scriptRegistry`). Receives the resolved live draft `programOverride`.
   */
  readonly run?: (options: {
    readonly programOverride?: ScriptProgram;
  }) => ActiveWorkbenchScriptRunOutcome | Promise<ActiveWorkbenchScriptRunOutcome>;
}

const notifierBinding = createLateBound<ActiveWorkbenchScriptNotifier>();
const listeners = new Set<() => void>();
let activeTarget: ActiveWorkbenchScriptTarget | null = null;
let running = false;

/** Notify subscribers observing active workbench script changes. */
function notifyListeners(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Deliver a quick-run Toast through the attached host notifier or script UI host. */
function emitNotice(notice: ActiveWorkbenchScriptNotice): void {
  const notifier = notifierBinding.value();
  if (notifier) {
    notifier(notice);
    return;
  }
  try {
    getScriptUiHost()?.notice(
      {
        source: {
          id: QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID,
          name: tRaw("workspace.scripts.studio.title"),
        },
        signal: new AbortController().signal,
      },
      notice.message,
      { level: notice.level, timeoutMs: notice.durationMs ?? 4000 },
    );
  } catch {
    // Missing UI host in headless tests must not fail script execution.
  }
}

/** Attach the frontend Toast sink for quick-run summaries. */
export function connectActiveWorkbenchScriptNotifier(
  notifier: ActiveWorkbenchScriptNotifier,
): () => void {
  return notifierBinding.bind(notifier);
}

/** Shallow equality check so redundant target updates do not notify subscribers. */
function sameTarget(
  left: ActiveWorkbenchScriptTarget | null,
  right: ActiveWorkbenchScriptTarget | null,
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.key === right.key &&
    left.label === right.label &&
    left.shortcutId === right.shortcutId &&
    left.readOnly === right.readOnly &&
    left.registryKey === right.registryKey &&
    left.getProgramOverride === right.getProgramOverride &&
    left.programOverride === right.programOverride &&
    left.run === right.run
  );
}

/** Record the currently or most recently opened workbench script. */
export function setActiveWorkbenchScript(target: ActiveWorkbenchScriptTarget | null): void {
  if (sameTarget(activeTarget, target)) {
    return;
  }
  activeTarget = target === null ? null : Object.freeze({ ...target });
  notifyListeners();
}

/** Read the currently or most recently opened workbench script, or `null` if none. */
export function getActiveWorkbenchScript(): ActiveWorkbenchScriptTarget | null {
  return activeTarget;
}

/**
 * Clear the active workbench script.
 *
 * When `expectedKey` is provided, clears only if the stored script matches that
 * key so closing or deleting a different script never erases the active target.
 */
export function clearActiveWorkbenchScript(expectedKey?: string): void {
  if (!activeTarget) {
    return;
  }
  if (expectedKey !== undefined && activeTarget.key !== expectedKey) {
    return;
  }
  activeTarget = null;
  notifyListeners();
}

/** Observe changes to the active workbench script target. */
export function subscribeActiveWorkbenchScript(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether a quick-run invocation is currently in flight. */
export function isActiveWorkbenchScriptRunning(): boolean {
  return running;
}

/**
 * Execute the currently or most recently opened workbench script and display an
 * affected-count Toast summary.
 *
 * Editable scripts run their live draft (`programOverride`) when available;
 * built-in read-only scripts ignore draft overrides and run their registered
 * implementation directly.
 */
export async function runActiveWorkbenchScript(): Promise<ActiveWorkbenchScriptRunOutcome> {
  if (running) {
    return { ok: false, reason: "Active script is already running" };
  }
  const target = activeTarget;
  if (!target) {
    emitNotice({
      message: tRaw("workspace.scripts.quickRun.noneActive"),
      level: "info",
      key: QUICK_RUN_TOAST_KEY,
      durationMs: 3500,
    });
    return { ok: false, reason: "No active workbench script" };
  }

  const displayName = tRaw(target.label);

  running = true;
  try {
    let programOverride: ScriptProgram | undefined;
    if (!target.readOnly) {
      try {
        programOverride = target.getProgramOverride?.() ?? target.programOverride;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        emitNotice({
          message: tRaw("workspace.scripts.quickRun.failed", {
            name: displayName,
            reason,
          }),
          level: "error",
          key: QUICK_RUN_TOAST_KEY,
          durationMs: 6000,
        });
        return { ok: false, reason };
      }
    }

    let outcome: ActiveWorkbenchScriptRunOutcome;
    if (target.run) {
      try {
        const raw = await target.run(programOverride ? { programOverride } : {});
        const affectedCount =
          typeof raw.affectedCount === "number" && Number.isFinite(raw.affectedCount)
            ? Math.max(0, Math.floor(raw.affectedCount))
            : 0;
        outcome = raw.ok
          ? {
              ok: true,
              affectedCount,
              status: raw.status ?? (affectedCount > 0 ? "committed" : "unchanged"),
            }
          : {
              ok: false,
              reason: raw.reason ?? "Script execution failed",
              ...(raw.cancelled ? { cancelled: true } : {}),
            };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        outcome = { ok: false, reason };
      }
    } else {
      let summary: ScriptRunSummary | undefined;
      const result = await scriptRegistry.run(target.registryKey ?? target.key, undefined, {
        ...(programOverride ? { programOverride } : {}),
        notifyOnError: false,
        onComplete: (completed) => {
          summary = completed;
        },
      });
      if (result.ok) {
        const affectedCount = summary?.affectedCount ?? 0;
        outcome = {
          ok: true,
          affectedCount,
          status: summary?.status ?? (affectedCount > 0 ? "committed" : "unchanged"),
        };
      } else {
        outcome = {
          ok: false,
          reason: result.reason,
          ...(result.cancelled ? { cancelled: true } : {}),
        };
      }
    }

    if (outcome.ok) {
      const count = outcome.affectedCount ?? 0;
      emitNotice({
        message:
          count > 0
            ? tRaw("workspace.scripts.quickRun.applied", { name: displayName, count })
            : tRaw("workspace.scripts.quickRun.unchanged", { name: displayName }),
        level: count > 0 ? "success" : "info",
        key: QUICK_RUN_TOAST_KEY,
        durationMs: 4000,
      });
    } else if (!outcome.cancelled) {
      emitNotice({
        message: tRaw("workspace.scripts.quickRun.failed", {
          name: displayName,
          reason: outcome.reason ?? "Script execution failed",
        }),
        level: "error",
        key: QUICK_RUN_TOAST_KEY,
        durationMs: 6000,
      });
    }

    return outcome;
  } finally {
    running = false;
  }
}
