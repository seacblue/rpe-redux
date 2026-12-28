/**
 * Geometry for the batch control dock: where the three control balls sit on the
 * stage, and how they follow the timeline content.
 *
 * The dock is anchored to chart time and to the selection's panel bounds, so a
 * scroll, a multi-line pan, or a vertical zoom moves it together with the objects
 * it edits instead of leaving it at a stale screen position. This module owns
 * only the arithmetic; the controller owns the elements and the drag.
 */
import type { TimelineArea } from "../../../../../../core/edit/timeline/types.ts";

/** A canvas-space point. */
export interface DockPoint {
  readonly x: number;
  readonly y: number;
}

/** Horizontal panel bounds. */
export interface DockBounds {
  readonly left: number;
  readonly right: number;
  readonly width: number;
}

/** The viewport values that move timeline content under the dock. */
export interface DockViewport {
  readonly origin: number;
  readonly judgementOffset: number;
  readonly tempo: { seconds(beat: number): number };
  scaleForArea(area: TimelineArea): number;
}

/** Where the dock sits: a chart-time anchor plus its distance from the panel edge. */
export interface DockAnchor {
  /** Absolute time under the dock, in seconds on the chart's global BPM grid. */
  readonly seconds: number;
  /** Retained authoring factor; time never scales by it. */
  readonly factor: number;
  /** Horizontal distance from the selection's left panel edge. */
  readonly offsetX: number;
}

/** Docked state of one timeline area's control group. */
export interface DockGroup {
  /** Selection signature plus canvas size the dock was last placed for. */
  signature: string;
  /** Line indices of the docked selection; the panel bounds derive from them. */
  lines?: number[];
  /** Content-relative position, so scroll, pan, and zoom keep the dock attached. */
  anchor?: DockAnchor;
  /** Last dock position inside the canvas, in CSS pixels. */
  dockX?: number;
  dockY?: number;
  /** Stage-relative position last written to the element, to skip equal writes. */
  appliedX?: number;
  appliedY?: number;
  /** Canvas size and panel bounds measured at the last structural refresh. */
  width: number;
  height: number;
  bounds?: DockBounds;
  /** Canvas origin relative to the stage, measured at the last structural refresh. */
  originX: number;
  originY: number;
}

/** One dock computation: the viewport plus the canvas it is measured against. */
export interface DockInput {
  readonly viewport: DockViewport;
  readonly area: TimelineArea;
  readonly width: number;
  readonly height: number;
}

/** The placement inputs of a fresh dock, before it has an anchor. */
export interface DockPlacement {
  readonly bounds: DockBounds;
  readonly point: DockPoint | null;
  readonly factor: number;
}

/** How far inside the panel edge the dock may sit, in CSS pixels. */
const DOCK_EDGE_INSET = 20;
/** Horizontal clearance that keeps the balls off the selection's right edge. */
const DOCK_RIGHT_CLEARANCE = 26;
/** Distance from the pointer that keeps the balls off the pointer itself. */
const DOCK_POINTER_OFFSET = 50;
/** Minimum dock row; the header band must stay uncovered. */
const DOCK_TOP_MIN = 25;
/** Height of the three stacked balls plus their gaps, kept inside the canvas. */
const DOCK_STACK_HEIGHT = 97;
/** Upward bias from the pointer row, so the stack grows down past it. */
const DOCK_POINTER_LIFT = 30;
/** Judgement offset used when the viewport has not published one. */
const DEFAULT_JUDGEMENT_OFFSET = 42;

/** Clamp `value` into `[min, max]`, tolerating an inverted range. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Panel bounds covering `lines`; an empty list falls back to `fallbackLine`. */
export function dockBoundsForLines(
  lines: readonly number[],
  fallbackLine: number,
  boundsOf: (lineIndex: number) => DockBounds,
): DockBounds {
  if (!lines.length) {
    return boundsOf(fallbackLine);
  }
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  for (const lineIndex of lines) {
    const bounds = boundsOf(lineIndex);
    left = Math.min(left, bounds.left);
    right = Math.max(right, bounds.right);
  }
  return { left, right, width: right - left };
}

/** Absolute time at one canvas row, using the timeline's own projection. */
export function dockSecondsAtRow(input: DockInput, row: number): number {
  const { viewport } = input;
  const scale = viewport.scaleForArea(input.area);
  if (!(scale > 0) || !Number.isFinite(scale)) {
    return viewport.tempo.seconds(viewport.origin);
  }
  const offset = viewport.judgementOffset ?? DEFAULT_JUDGEMENT_OFFSET;
  return viewport.tempo.seconds(viewport.origin) + (input.height - offset - row) / scale;
}

/** Canvas row for one absolute time; the inverse of `dockSecondsAtRow`. */
export function dockRowAtSeconds(input: DockInput, seconds: number): number {
  const { viewport } = input;
  const scale = viewport.scaleForArea(input.area);
  const offset = viewport.judgementOffset ?? DEFAULT_JUDGEMENT_OFFSET;
  return input.height - offset - (seconds - viewport.tempo.seconds(viewport.origin)) * scale;
}

/**
 * Place a fresh dock near the pointer, inside the selection's panel bounds.
 *
 * The result is returned as an anchor, so the next frame can restore the same
 * content-relative position after the viewport moves.
 */
export function dockPlacement(
  input: DockInput,
  placement: DockPlacement,
): { anchor: DockAnchor; x: number; y: number } {
  const { bounds, point, factor } = placement;
  const requested = Math.max(
    bounds.left + DOCK_EDGE_INSET,
    Math.min(
      bounds.right - DOCK_RIGHT_CLEARANCE,
      (point?.x ?? bounds.left + bounds.width / 2) + DOCK_POINTER_OFFSET,
    ),
  );
  const x = clamp(requested, 8, input.width - DOCK_RIGHT_CLEARANCE);
  const y = clamp(
    (point?.y ?? input.height / 2) - DOCK_POINTER_LIFT,
    DOCK_TOP_MIN,
    input.height - DOCK_STACK_HEIGHT,
  );
  return {
    anchor: { seconds: dockSecondsAtRow(input, y), factor, offsetX: x - bounds.left },
    x,
    y,
  };
}

/** Recompute the dock from its anchor after the viewport moved. */
export function dockPosition(
  input: DockInput,
  anchor: DockAnchor,
  bounds: DockBounds,
): { x: number; y: number } {
  return {
    x: clamp(bounds.left + anchor.offsetX, 8, input.width - DOCK_RIGHT_CLEARANCE),
    y: clamp(
      dockRowAtSeconds(input, anchor.seconds),
      DOCK_TOP_MIN,
      input.height - DOCK_STACK_HEIGHT,
    ),
  };
}

/**
 * Write one group's measured dock position onto its element.
 *
 * The position is a composited transform rather than `left`/`top` so a dock that
 * follows playback never triggers layout. Equal positions are skipped, which
 * keeps an idle frame from touching the element at all.
 */
export function dockApply(element: HTMLElement, group: DockGroup, x: number, y: number): void {
  group.dockX = x;
  group.dockY = y;
  const left = group.originX + x;
  const top = group.originY + y;
  if (group.appliedX === left && group.appliedY === top) {
    return;
  }
  group.appliedX = left;
  group.appliedY = top;
  element.style.transform = `translate3d(${left}px, ${top}px, 0)`;
}

/**
 * Reproject one docked group against the viewport and write the result.
 *
 * Playback advances the viewport origin on every display frame while the dock is
 * anchored to chart time, so this has to run per frame and cannot go through
 * React state. Geometry comes from the last structural measurement.
 */
export function dockFollow(
  element: HTMLElement,
  group: DockGroup,
  viewport: DockViewport,
  area: TimelineArea,
): void {
  if (!group.anchor || !group.bounds) {
    return;
  }
  const position = dockPosition(
    { viewport, area, width: group.width, height: group.height },
    group.anchor,
    group.bounds,
  );
  dockApply(element, group, position.x, position.y);
}

/**
 * Selection counts one area's dock is decided from.
 *
 * The multi-line maps live per line, so the flattened count is what the
 * visibility rule uses to detect an object in the active area.
 */
export function dockSelectionCounts(
  area: TimelineArea,
  session: {
    multiLineSelection?: Map<number, Set<number>>;
    multiEventSelection?: Map<number, Set<string>>;
    multiLineActive: boolean;
    multiLineMode: string;
    selectionMode: "none" | "single" | "multi";
    selection: Set<number>;
    eventSelection: Set<string>;
  },
): { selection: number; multiSelection: number; multiMode: boolean; multiEdit: boolean } {
  const map = area === "notes" ? session.multiLineSelection : session.multiEventSelection;
  let multiSelection = 0;
  for (const values of map?.values() ?? []) {
    multiSelection += values.size;
  }
  const multiMode =
    session.multiLineActive &&
    ((area === "notes" && session.multiLineMode === "notes") ||
      (area === "events" && session.multiLineMode === "events"));
  return {
    // The capture path uses either the multi-line map or the active-line set,
    // never both. Matching that choice prevents a retained map from making one
    // ordinary selection look like a batch.
    selection: multiMode
      ? multiSelection
      : area === "notes"
        ? session.selection.size
        : session.eventSelection.size,
    multiSelection,
    multiMode,
    // Inspector routing uses this same mode to distinguish the multi-edit pane
    // from a single-object editor. The object count is intentionally separate:
    // a multi-edit session remains multi-edit after one object is left selected.
    multiEdit: session.selectionMode === "multi",
  };
}

/**
 * Whether one area's group has a multi-edit selection to show its balls for.
 *
 * The multi-edit mode is the source of truth for visibility. The selected-object
 * count only prevents an empty area from exposing controls; it must not make a
 * single remaining object look like a single-object edit.
 */
export function dockVisible(
  area: TimelineArea,
  counts: {
    selection: number;
    multiSelection: number;
    multiMode: boolean;
    multiEdit: boolean;
    notesMultiLine: boolean;
  },
): boolean {
  const { selection, multiSelection, multiMode, multiEdit, notesMultiLine } = counts;
  const batchSelection = multiMode ? multiSelection : selection;
  return multiEdit && batchSelection > 0 && (area !== "events" || !notesMultiLine);
}
