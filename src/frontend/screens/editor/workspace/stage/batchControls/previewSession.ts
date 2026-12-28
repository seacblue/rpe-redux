/**
 * The transient session batch controls draw while a drag is still a proposal.
 * The batch controller owns the proposal; this adapter only gives timeline
 * readers a real session shape instead of a parallel model.
 */
import { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { NoteChangeHint } from "../../../../../../core/global/chart/runtime/noteChangeHints.ts";
import { normalizeChartObjectIds } from "../../../../../../core/global/chart/chart.ts";
import type { SelectionEditResult } from "../../../../../../core/edit/selection/edits.ts";

/** Options that carry render-only information into a transient batch session. */
export interface PreviewSessionOptions {
  /** Note cache hints for the proposal's changed lines. */
  readonly noteChangeHints?: readonly NoteChangeHint[];
}

/** Return the line slots whose copy-on-write objects changed in the proposal. */
function changedPreviewLineIndexes(live: EditorSession, result: SelectionEditResult): number[] {
  const before = live.chart.judgeLineList ?? [];
  const after = result.chart.judgeLineList ?? [];
  const changed: number[] = [];
  const count = Math.max(before.length, after.length);
  for (let index = 0; index < count; index += 1) {
    if (before[index] !== after[index]) {
      changed.push(index);
    }
  }
  return changed;
}

/** Build visual-only hints for a horizontal note batch drag. */
export function visualNoteChangeHints(
  result: SelectionEditResult,
  kind: string,
  deltaBeatByLine: ReadonlyMap<number, number>,
): readonly NoteChangeHint[] {
  if (
    kind !== "note-scale" &&
    (kind !== "note-move" || [...deltaBeatByLine.values()].some((value) => value !== 0))
  ) {
    return [];
  }
  return [...(result.multiLineSelection ?? [])].map(([lineIndex, indices]) => ({
    lineIndex,
    noteIndexes: [...indices],
    kind: "visual",
    overlapChanged: false,
  }));
}

/**
 * Builds the transient session that batch controls draw while a drag is still a proposal.
 *
 * Batch controls own this adapter because it is presentation state for their drag preview,
 * not a timeline primitive. The returned session is real so timeline readers keep their
 * normal session contract without casts or a second lookalike model.
 */
export function previewSession(
  live: EditorSession,
  result: SelectionEditResult,
  options: PreviewSessionOptions = {},
): EditorSession {
  // `EditorSession` normally normalizes a whole chart on construction. A drag proposal is
  // already a copy-on-write chart, so prove its changed line slots against the live chart and
  // let the identity normalizer skip every untouched line/event track before the session wraps it.
  normalizeChartObjectIds(
    result.chart,
    undefined,
    live.chart,
    changedPreviewLineIndexes(live, result),
  );
  const preview = new EditorSession(result.chart);

  // What the proposal changes.
  // Keep the same current-line rule as commitSelectionEdit: a multi-line move
  // keeps the live line as the editing context, even though the proposal's
  // selected notes may now live on another line. This matters to line-relative
  // viewport geometry; using result.lineIndex here makes preview and commit use
  // different panel coordinates for the same chart.
  const hasMultiSelection =
    (result.multiLineSelection?.size ?? 0) > 0 || (result.multiEventSelection?.size ?? 0) > 0;
  preview.lineIndex = live.multiLineActive && hasMultiSelection ? live.lineIndex : result.lineIndex;
  preview.selection = result.selection;
  preview.eventSelection = result.eventSelection;
  // A single-line drag carries no multi-line maps; keep the live ones so a multi-line
  // selection stays visible instead of blanking out mid-drag. The edit result types those
  // maps as Iterable because it only ever walks them, while a session hands them to code
  // that calls Set methods, so they are copied into real sets.
  preview.multiLineSelection = result.multiLineSelection
    ? new Map([...result.multiLineSelection].map(([line, indices]) => [line, new Set(indices)]))
    : live.multiLineSelection;
  preview.multiEventSelection = result.multiEventSelection
    ? new Map([...result.multiEventSelection].map(([line, values]) => [line, new Set(values)]))
    : live.multiEventSelection;

  // What the drawing and hit tests read but the proposal does not change. These are the
  // batch controls' read surface: multi-line mode and merge policy decide which panels are
  // drawn, and focus/eventLayer decide which area is being edited.
  preview.multiLineEnabled = live.multiLineEnabled;
  preview.multiLineIndices = live.multiLineIndices;
  preview.multiLineTokens = [...live.multiLineTokens];
  preview.multiLineMode = live.multiLineMode;
  preview.multiLineMerge = live.multiLineMerge;
  preview.focus = live.focus;
  preview.selectionMode = live.selectionMode;
  preview.eventLayer = live.eventLayer;
  preview.multiSelectionIntent = live.multiSelectionIntent;
  preview.clipboard = live.clipboard;
  preview.clipboardNoteLines = live.clipboardNoteLines;
  preview.eventClipboard = live.eventClipboard;
  preview.eventClipboardLines = live.eventClipboardLines;
  preview.eventClipboardLayers = live.eventClipboardLayers;
  preview.eventClipboardPreserveLayers = live.eventClipboardPreserveLayers;
  preview.cutDensity = live.cutDensity;
  preview.division = live.division;
  preview.eventWheelSteps = live.eventWheelSteps;
  preview.shaderAutoAlign = live.shaderAutoAlign;
  preview.liveBeatEdit = live.liveBeatEdit;
  preview.liveEventEdit = live.liveEventEdit;
  preview.noteDraftActive = live.noteDraftActive;
  preview.visibleTimeUnit = live.visibleTimeUnit;
  preview.lastNoteChangeHints = options.noteChangeHints ?? [];

  return preview;
}
