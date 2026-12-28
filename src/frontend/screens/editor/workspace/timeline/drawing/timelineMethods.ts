/**
 * Installs the satellite drawing, hit-testing, selection, and gesture functions on
 * the `Timeline` prototype as one method table.
 *
 * Implementations stay in their feature modules; this file only assembles the
 * runtime surface.
 */
import {
  rectangleSelection,
  beginRectangleSelection,
  sweepSelection,
  rectangleStart,
  rectangleTimes,
  refreshRectangleSelection,
  updateRectangle,
  updateSweep,
  finishRectangle,
} from "../selection/rectangleSelection.ts";
import {
  cancelPlacement,
  autoScroll,
  refreshDragPreview,
} from "../interaction/timelineInteraction.ts";
import { movedNote, move, down, up, quickPickAtCursor } from "../notes/noteInteraction.ts";
import { refreshIndex, visible, hit } from "../notes/noteHitTest.ts";
import { addAtCursor } from "../notes/noteInsertion.ts";
import { grid, gridForLine, drawMultiLineGrid, drawMultiLinePanelLabels } from "./gridDrawing.ts";
import { drawBeatRuler } from "./beatRulerDrawing.ts";
import { draw, drawMultiLineNotes, drawPlayhead } from "../notes/noteDrawing.ts";
import { drawCurveGhost } from "../notes/curveGhostDrawing.ts";
import { drawEvents, drawMultiLineEvents } from "../events/eventDrawing.ts";
import { drawShaderEvents } from "../events/eventOverlayDrawing.ts";

/** The satellite implementations installed on `Timeline.prototype`. */
export const timelineMethods = {
  rectangleSelection,
  beginRectangleSelection,
  sweepSelection,
  rectangleStart,
  rectangleTimes,
  refreshRectangleSelection,
  updateRectangle,
  updateSweep,
  finishRectangle,
  cancelPlacement,
  movedNote,
  autoScroll,
  refreshDragPreview,
  refreshIndex,
  visible,
  hit,
  move,
  down,
  up,
  quickPickAtCursor,
  addAtCursor,
  grid,
  gridForLine,
  drawMultiLineGrid,
  drawMultiLinePanelLabels,
  drawBeatRuler,
  draw,
  drawPlayhead,
  drawMultiLineNotes,
  drawMultiLineEvents,
  drawCurveGhost,
  drawEvents,
  drawShaderEvents,
} as const;

export type TimelineMethodSurface = {
  [K in keyof typeof timelineMethods]: OmitThisParameter<(typeof timelineMethods)[K]>;
};
