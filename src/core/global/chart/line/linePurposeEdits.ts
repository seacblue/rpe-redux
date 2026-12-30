/**
 * Pure bulk edits that give a whole folder one judge-line purpose.
 *
 * A folder selection has no single line to inspect, so callers may apply the
 * standard-line cleanup to every eligible line. Noise authoring lives in the
 * chart-level `blockAreaList`, never on a judge line's purpose.
 */
import type { Chart, JudgeLine } from "../chart.ts";

/** The only purpose a judge-line batch may write after native noise areas shipped. */
export type LinePurposeTarget = "standard";

/** Why one line kept its current purpose. */
export type LinePurposeSkipReason = "text";

/** One line the batch left untouched. */
export interface LinePurposeSkip {
  index: number;
  reason: LinePurposeSkipReason;
}

/** Aggregated content that a confirmed batch will clear. */
export interface LinePurposeConflicts {
  /** Distinct lines that carry any of the content below. */
  lines: number;
  notes: number;
  alphaEvents: number;
  speedEvents: number;
  /** Custom textures, one per line. */
  textures: number;
  /** Lines whose standard purpose carries a UI binding. */
  uiBindings: number;
}

/** The result of one folder purpose edit. */
export interface LinePurposeEdit {
  /** The new chart, or the input chart when nothing changed. */
  chart: Chart;
  /** Line indices whose purpose changed. */
  changed: readonly number[];
  /** Lines that kept their old purpose, with the reason. */
  skipped: readonly LinePurposeSkip[];
  /** Content the confirmed edit removes. */
  conflicts: LinePurposeConflicts;
}

const DEFAULT_TEXTURE = "line.png";

/** A line with text events is a label, not a judge line with a switchable purpose. */
function isTextLine(line: JudgeLine): boolean {
  return Boolean(line.extended?.textEvents?.length);
}

/** True when the line draws a custom image instead of the default line texture. */
function hasCustomTexture(line: JudgeLine): boolean {
  const texture = String(line.Texture ?? "").trim();
  return Boolean(texture && texture !== DEFAULT_TEXTURE);
}

/** Explicit standard intent: default texture and no UI binding. */
function asStandardLine(line: JudgeLine): JudgeLine {
  const texture = hasCustomTexture(line);
  const uiBinding = Boolean(line.attachUI);
  if (!texture && !uiBinding) {
    return line;
  }
  let next = line;
  if (texture) {
    next = { ...next, Texture: DEFAULT_TEXTURE };
  }
  if (uiBinding) {
    const copy = { ...next };
    delete copy.attachUI;
    next = copy;
  }
  return next;
}

/** Empty counters for a batch that clears nothing. */
function emptyConflicts(): LinePurposeConflicts {
  return {
    lines: 0,
    notes: 0,
    alphaEvents: 0,
    speedEvents: 0,
    textures: 0,
    uiBindings: 0,
  };
}

/**
 * Apply the standard-line cleanup to the lines at `indices`.
 *
 * Text lines are never converted. Noise authoring belongs to
 * `chart.blockAreaList`. Invalid and duplicate indices are ignored. The input
 * chart is not modified.
 */
export function applyLinePurpose(
  chart: Chart,
  indices: readonly number[],
  target: LinePurposeTarget,
): LinePurposeEdit {
  if (target !== "standard") {
    throw new Error("Only the standard line purpose can be written");
  }
  const sourceLines = chart.judgeLineList ?? [];
  const targets = [...new Set(indices)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < sourceLines.length)
    .sort((left, right) => left - right);
  if (!targets.length) {
    return { chart, changed: [], skipped: [], conflicts: emptyConflicts() };
  }
  const nextLines = [...sourceLines];
  const changed: number[] = [];
  const skipped: LinePurposeSkip[] = [];
  const affected = new Set<number>();
  let totals = emptyConflicts();

  for (const index of targets) {
    const line = sourceLines[index];
    if (isTextLine(line)) {
      skipped.push({ index, reason: "text" });
      continue;
    }
    if (hasCustomTexture(line)) {
      affected.add(index);
      totals = { ...totals, textures: totals.textures + 1 };
    }
    if (line.attachUI) {
      affected.add(index);
      totals = { ...totals, uiBindings: totals.uiBindings + 1 };
    }
    const next = asStandardLine(line);
    if (next !== line) {
      nextLines[index] = next;
      changed.push(index);
    }
  }

  totals = {
    ...totals,
    lines: affected.size,
  };
  return {
    chart: changed.length ? { ...chart, judgeLineList: nextLines } : chart,
    changed,
    skipped,
    conflicts: totals,
  };
}
