/**
 * Leases empty judge lines for script parameters and commits deferred scratch
 * lines only when a parameter dialog is actually submitted.
 *
 * The deferred planning helpers (`planScriptJudgeLineAllocation` and
 * `commitPendingScriptJudgeLines`) keep cancelled or abandoned allocations off
 * the editor's undo/redo stacks. The immediate helpers (`allocateScriptJudgeLine`
 * and `releaseScriptJudgeLines`) remain exported for backward compatibility.
 */
import { createLine } from "../../../../../core/global/chart/chart.ts";
import { deleteLine } from "../../../../../core/global/chart/line/lineEdits.ts";
import { findFreeJudgeLine, isFreeJudgeLine } from "../../../../../core/edit/line/freeLine.ts";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import { t } from "../../../../../i18n/index.ts";

export interface ScriptJudgeLineAllocation {
  readonly id: string;
  readonly index: number;
  readonly created: boolean;
  /** Undo entry for an appended line, so a cancel can roll it back cleanly. */
  readonly historyEntryId?: number;
}

/** A staged judge-line lease that does not mutate chart history until submit. */
export interface PendingJudgeLineAllocation {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly created: boolean;
}

/**
 * Pick an empty existing line or stage a deferred scratch line without writing
 * to the editor's undo stack. Call `commitPendingScriptJudgeLines` on submit to
 * materialize only the staged lines that remain referenced.
 */
export function planScriptJudgeLineAllocation(options: {
  readonly exclude?: readonly number[];
  readonly pending?: readonly PendingJudgeLineAllocation[];
  readonly name: string;
}): PendingJudgeLineAllocation | null {
  const session = getSelectionSession();
  if (!session || !session.editable) {
    return null;
  }
  const lines = session.chart.judgeLineList ?? [];
  const excluded = new Set<number>([...(options.exclude ?? []), session.lineIndex]);
  const free = findFreeJudgeLine(session.chart, {
    exclude: [...excluded],
    preferredName: options.name,
  });
  if (free !== null) {
    return {
      index: free,
      id: lines[free].id ?? "",
      name: lines[free].Name ?? "",
      created: false,
    };
  }
  const pending = options.pending ?? [];
  const reusable = pending.find((entry) => entry.created && !excluded.has(entry.index));
  if (reusable) {
    return reusable;
  }
  const highestPending = pending.reduce(
    (max, entry) => Math.max(max, entry.index),
    lines.length - 1,
  );
  const nextIndex = Math.max(lines.length, highestPending + 1);
  return {
    id: `pending-line:${crypto.randomUUID()}`,
    index: nextIndex,
    name: options.name,
    created: true,
  };
}

/**
 * Materialize only the deferred scratch lines still referenced at submit time
 * in one chart transaction and return a map from staged index to committed index.
 */
export function commitPendingScriptJudgeLines(
  pending: readonly PendingJudgeLineAllocation[],
  referencedIndices: ReadonlySet<number>,
): ReadonlyMap<number, number> {
  const needed = pending
    .filter((entry) => entry.created && referencedIndices.has(entry.index))
    .sort((left, right) => left.index - right.index);
  if (needed.length === 0) {
    return new Map();
  }
  const session = getSelectionSession();
  if (!session || !session.editable) {
    return new Map();
  }
  const lines = session.chart.judgeLineList ?? [];
  const newLines = needed.map((entry) => createLine(entry.name));
  const committed = session.commitChart(
    t("editor.session.addLine"),
    { ...session.chart, judgeLineList: [...lines, ...newLines] },
    session.selectionState(),
  );
  if (!committed) {
    return new Map();
  }
  const remapped = new Map<number, number>();
  needed.forEach((entry, offset) => {
    remapped.set(entry.index, lines.length + offset);
  });
  return remapped;
}

/**
 * Pick an empty line, appending a scratch line only when every candidate is
 * occupied. `exclude` carries the current line and other fields' targets so two
 * parameters do not silently share one line.
 */
export function allocateScriptJudgeLine(options: {
  readonly exclude?: readonly number[];
  readonly name: string;
}): ScriptJudgeLineAllocation | null {
  const session = getSelectionSession();
  if (!session || !session.editable) {
    return null;
  }
  const lines = session.chart.judgeLineList ?? [];
  const free = findFreeJudgeLine(session.chart, {
    exclude: [...(options.exclude ?? []), session.lineIndex],
    preferredName: options.name,
  });
  if (free !== null) {
    return { index: free, id: lines[free].id ?? "", created: false };
  }
  const line = createLine(options.name);
  const committed = session.commitChart(
    t("editor.session.addLine"),
    { ...session.chart, judgeLineList: [...lines, line] },
    session.selectionState(),
  );
  if (!committed) {
    return null;
  }
  return {
    index: lines.length,
    id: line.id ?? "",
    created: true,
    historyEntryId: session.history.undoStack.at(-1)?.id,
  };
}

/** Delete scratch lines that are still empty, highest index first. */
export function releaseScriptJudgeLines(allocations: readonly ScriptJudgeLineAllocation[]): void {
  const session = getSelectionSession();
  if (!session || !session.editable) {
    return;
  }
  const unique = new Map<string, ScriptJudgeLineAllocation>();
  for (const allocation of allocations) {
    if (allocation.created) {
      unique.set(allocation.id, allocation);
    }
  }
  const entries = [...unique.values()]
    .map((allocation) => ({
      allocation,
      index: (session.chart.judgeLineList ?? []).findIndex((line) => line.id === allocation.id),
    }))
    .filter(({ index }) => index >= 0 && isFreeJudgeLine(session.chart, index))
    .sort((left, right) => right.index - left.index);
  for (const { allocation } of entries) {
    const latest = session.history.undoStack.at(-1);
    if (allocation.historyEntryId !== undefined && latest?.id === allocation.historyEntryId) {
      session.travel("undo");
      continue;
    }
    const currentIndex = (session.chart.judgeLineList ?? []).findIndex(
      (line) => line.id === allocation.id,
    );
    if (currentIndex < 0 || !isFreeJudgeLine(session.chart, currentIndex)) {
      continue;
    }
    session.commitLineChart(
      t("workspace.scripts.parameters.judgeLine.remove"),
      deleteLine(session.chart, currentIndex),
      session.lineIndex,
    );
  }
}
