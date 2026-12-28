/**
 * Draws the event field: backdrop grid and columns, event bars, curves, selection
 * and overlap tints, and multi-line chrome.
 *
 * It owns painting and per-pass culling; event lookup, drag deltas, and viewport
 * projection come from core, the cache, and the viewport.
 */
/* eslint-disable max-lines -- single and multi-line event passes share one GPU fallback contract. */
import { beatValue } from "../../../../../../core/global/chart/timing/beat.ts";
import { eventList, eventListAt } from "../../../../../../core/edit/events/eventTracks.ts";
import { t } from "../../../../../../i18n/index.ts";
import {
  context2d,
  fallbackCanvasPixelRatio,
  measureCanvas,
  prepareCanvas,
} from "../../../canvas/canvas2d.ts";
import { CANVAS_FONT_FAMILY, canvasFont, canvasTypePx } from "../../../canvas/text.ts";
import { fitNumericText } from "../../../canvas/numericText.ts";
import { extendedLabels, noiseTrackLabels, trackLabels } from "../drawing/canvas.ts";
import { noiseLineSettings } from "../../../../../../core/global/chart/noise/noiseLine.ts";
import { NOISE_ACTIVE_EVENTS } from "../../../../../../core/edit/events/eventTracks.ts";
import { BACKGROUND_GRID, gridBatchKey, strokeVerticalGrid } from "../drawing/gridDrawing.ts";
import { eventLayerOf, isHookedEvent } from "../../../../../../core/edit/timeline/model.ts";
import { eventColumnBoundary } from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import type {
  TimelineEventLayer,
  TimelineEventRect,
} from "../../../../../../core/edit/timeline/types.ts";
import type { JudgeLineEvent } from "../../../../../../core/global/chart/chart.ts";
import type {
  EventChain,
  EventChainEntry,
} from "../../../../../../core/edit/timeline/eventChains.ts";
import type { TimelineEventDrawingReceiver } from "../drawing/timelineReceiver.ts";
import { readCanvasPalette, rgbChannels, type CanvasPalette } from "../../../canvas/palette.ts";
import type { TimelineOverlayBatch } from "../../../canvas/timelineOverlayBatch.ts";
import { multiLineLineOpacity } from "../multiLine/multiLinePresentation.ts";
import { drawProposalBeatBands } from "../proposal/proposalBands.ts";
import { drawEventCurves, eventCurveStroke } from "./eventCurve.ts";
import { drawEventOverlapFilter, drawEventSelectionOverlay } from "./eventSelectionDrawing.ts";
import {
  drawEventBar,
  drawMultiLineEventChrome,
  eventBarOpacity,
  multiLineChromeKey,
  createVerticalAtBeat,
} from "./eventRenderCache.ts";
import {
  createEventLabelScratch,
  labelGroupsFromEntries,
  shouldDrawEventCurves,
  type EventLabelScratch,
} from "./eventLabelLayout.ts";
import { drawTrajectory } from "./eventOverlayDrawing.ts";
import { drawEventText } from "./eventTextDrawing.ts";
import { projectClipboardGhost } from "../clipboardGhost.ts";
type EventBarRectangle = Pick<TimelineEventRect, "x" | "y" | "width" | "height">;

interface EventCurveEntry {
  event: JudgeLineEvent;
  range: EventChain<JudgeLineEvent>;
  startY: number;
  endY: number;
}

const EMPTY_EVENTS: readonly JudgeLineEvent[] = [];
const EMPTY_SELECTION = new Set<string>();
const EMPTY_SELECTED_INDEXES = new Set<number>();
const EVENT_HEADER_INSET = 1;
const EVENT_HEADER_HEIGHT = 23;
const EVENT_VALUE_LABEL_OFFSET = 13;
const EVENT_VALUE_LABEL_BOTTOM_INSET = 5;
const EVENT_VALUE_LABEL_MIN_GAP = 8;
const EVENT_VALUE_LABEL_TOP = EVENT_HEADER_HEIGHT + EVENT_VALUE_LABEL_OFFSET;

/** Paint one header band; shared column edges use a half inset to expose one line. */
export function drawEventHeaderBand(
  context: CanvasRenderingContext2D,
  labelBatch: TimelineOverlayBatch | null,
  left: number,
  width: number,
  color: string,
  outerLeft: boolean,
  outerRight: boolean,
): void {
  const leftInset = outerLeft ? EVENT_HEADER_INSET : EVENT_HEADER_INSET / 2;
  const rightInset = outerRight ? EVENT_HEADER_INSET : EVENT_HEADER_INSET / 2;
  const fillLeft = left + leftInset;
  const fillWidth = Math.max(0, width - leftInset - rightInset);
  if (fillWidth <= 0) {
    return;
  }
  context.fillStyle = color;
  context.fillRect(fillLeft, 0, fillWidth, EVENT_HEADER_HEIGHT);
  labelBatch?.addRect(fillLeft, 0, fillWidth, EVENT_HEADER_HEIGHT, color);
}

/**
 * Draw one event value label clipped below the column header band.
 *
 * A value label scrolling above the field disappears behind the header instead
 * of painting over the X/Y/rotation/opacity captions; the header band itself
 * keeps using `drawEventText` without this clip.
 */
function drawEventValueLabel(
  context: CanvasRenderingContext2D | null,
  batch: TimelineOverlayBatch | null,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = "center",
  alpha = 1,
): void {
  drawEventText(context, batch, text, x, y, font, color, align, alpha, EVENT_HEADER_HEIGHT);
}

/** Draws clipboard events on every target panel at the current paste target. */
function drawClipboardGhostEvents(
  this: TimelineEventDrawingReceiver,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const session = this.getSession();
  const targetLine = this.gestures.cursorLineIndex ?? session.lineIndex;
  const projection = projectClipboardGhost(this, targetLine);
  if (!projection?.events.length) {
    return;
  }
  // Multi-line editing paints one panel per selected line, so the ghost follows
  // every line the paste targets instead of only the panel under the pointer.
  // The projection already dropped the lines this view cannot show; a single
  // field still paints only the active line.
  const multiArea = session.eventsMode === "multi";
  const panelWidth = multiArea ? this.viewport.panelWidth(width, "events") : width;
  const stride = multiArea ? this.viewport.panelStride(width, "events") : 0;
  const viewportOffset = multiArea ? this.viewport.multiLineViewportOffset(width, "events") : 0;
  const eventInset = this.viewport.eventInset(panelWidth);
  const contentWidth = Math.max(1, panelWidth - eventInset * 2);
  const barRatio = Math.max(0.35, Math.min(1, this.appearance.eventBarWidth ?? 0.82));
  const lines = new Map<
    number,
    { eventTypes: string[]; verticalAt: (beat: number) => number; offset: number }
  >();
  context.save();
  for (const [index, entry] of projection.events.entries()) {
    const lineIndex = projection.eventLines?.[index] ?? targetLine;
    if (!multiArea && lineIndex !== session.lineIndex) {
      continue;
    }
    let line = lines.get(lineIndex);
    if (!line) {
      line = {
        eventTypes: this.viewport.eventTypesForLine(lineIndex),
        verticalAt: createVerticalAtBeat(this, this.viewport.factorForLine(lineIndex), height),
        offset: multiArea
          ? this.viewport.panelIndex(lineIndex, "events") * stride - viewportOffset + eventInset
          : 0,
      };
      lines.set(lineIndex, line);
    }
    const channel = line.eventTypes.indexOf(entry.type);
    if (channel < 0) {
      continue;
    }
    // Column geometry follows the panel's own track list, so a line that hides
    // some tracks keeps the same column widths as its committed bars.
    const channelWidth = contentWidth / line.eventTypes.length;
    const barWidth = channelWidth * barRatio;
    const top = line.verticalAt(beatValue(entry.event.endTime));
    const bottom = line.verticalAt(beatValue(entry.event.startTime));
    if (bottom < 23 || top > height) {
      continue;
    }
    const rectangle = {
      x: line.offset + channel * channelWidth + (channelWidth - barWidth) / 2,
      y: Math.max(23, top),
      width: barWidth,
      height: Math.max(2, Math.min(height, bottom) - Math.max(23, top)),
    };
    context.globalAlpha = eventBarOpacity(
      this.appearance.eventOpacity,
      this.appearance.clipboardGhostOpacity,
    );
    drawEventBar(this, context, rectangle, this.appearance.clipboardGhostOpacity);
  }
  context.restore();
}

/** Decode canonical event-selection keys once before scanning one track. */
export function selectedEventIndexesForType(
  selection: ReadonlySet<string>,
  type: string,
): ReadonlySet<number> {
  if (!selection.size) {
    return EMPTY_SELECTED_INDEXES;
  }
  const prefix = `${type}:`;
  const indexes = new Set<number>();
  for (const key of selection) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const indexText = key.slice(prefix.length);
    if (/^(?:0|[1-9]\d*)$/.test(indexText)) {
      indexes.add(Number(indexText));
    }
  }
  return indexes;
}

/** Resolve the event viewport range once because eventBeatAt is type-independent. */
export function eventBeatRangeForTypes(
  viewport: Pick<TimelineEventDrawingReceiver["viewport"], "eventBeatAt">,
  height: number,
  eventTypes: readonly string[],
): [number, number] {
  if (!eventTypes.length) {
    return [0, 0];
  }
  const type = eventTypes[0] ?? "";
  return [viewport.eventBeatAt(height, type), viewport.eventBeatAt(0, type)];
}

/** One event's previewed start and end beats while an edge drag moves it. */
function eventPreviewTimes(
  entry: { index: number; start: number; end: number },
  selected: ReadonlySet<number>,
  drag: { kind: string } | null,
  delta: number,
): { start: number; end: number } {
  if (!drag || !delta || !selected.has(entry.index)) {
    return { start: entry.start, end: entry.end };
  }
  if (drag.kind === "move") {
    return { start: entry.start + delta, end: entry.end + delta };
  }
  if (drag.kind === "startTime") {
    return { start: Math.min(entry.start + delta, entry.end), end: entry.end };
  }
  if (drag.kind === "endTime") {
    return { start: entry.start, end: Math.max(entry.end + delta, entry.start) };
  }
  return { start: entry.start, end: entry.end };
}

/** Previewed start and end beats for one event-chain entry. */
function chainPreviewTimes(
  entry: EventChainEntry<JudgeLineEvent>,
  selected: ReadonlySet<number>,
  drag: { kind: string } | null,
  delta: number,
): { start: number; end: number } {
  return eventPreviewTimes(
    {
      index: entry.index,
      start: beatValue(entry.event.startTime),
      end: beatValue(entry.event.endTime),
    },
    selected,
    drag,
    delta,
  );
}

/**
 * Put a top value below the column header while it is above the visible field.
 *
 * The label starts at the safe line under the header band. When the bottom
 * value label also approaches the top, the top label rises with it instead of
 * staying pinned, then disappears through the same header clip.
 */
export function eventTopValueLabelY(top: number, bottom: number): number {
  const baseline = Math.max(EVENT_VALUE_LABEL_TOP, top + EVENT_VALUE_LABEL_OFFSET);
  if (bottom - top <= 26) {
    return baseline;
  }
  const bottomBaseline = bottom - EVENT_VALUE_LABEL_BOTTOM_INSET;
  return Math.min(baseline, bottomBaseline - EVENT_VALUE_LABEL_MIN_GAP);
}

/** Format an event start/end value for the value labels. */
function formatEventValue(value: unknown): string {
  if (typeof value === "number") {
    return value.toFixed(2);
  }
  if (Array.isArray(value)) {
    return value.join(",");
  }
  return String(value ?? "");
}

/**
 * Fit one numeric event label at its drawing font.
 *
 * Decimals are removed one at a time; a value that still does not fit is
 * returned unchanged so the caller draws it at full width instead of scaling it.
 */
function fitEventValueText(
  context: CanvasRenderingContext2D,
  font: string,
  text: string,
  maxWidth: number,
): string {
  const previousFont = context.font;
  context.font = font;
  const fitted = fitNumericText(text, maxWidth, (value) => context.measureText(value).width);
  context.font = previousFont;
  return fitted;
}

/** One selected event's projected values, ready for the always-visible label pass. */
interface SelectedEventValue {
  readonly start: unknown;
  readonly end: unknown;
  readonly top: number;
  readonly bottom: number;
  /** The chain whose ordinary label already covers this anchor, when any. */
  readonly group?: EventChain<JudgeLineEvent>;
}

interface EventDrawingScratch {
  readonly selectedRectangles: EventBarRectangle[];
  readonly remoteSelectedRectangles: EventBarRectangle[];
  readonly selectedValues: SelectedEventValue[];
  /** Selected anchors that have no ordinary group label to inherit. */
  readonly selectedChips: SelectedEventValue[];
  readonly curveEntriesBySelection: [EventCurveEntry[], EventCurveEntry[]];
  readonly selectedIndexesBySelection: Map<ReadonlySet<string>, Map<string, ReadonlySet<number>>>;
  readonly labelScratch: EventLabelScratch;
  /** Groups whose ordinary value label is painted in this channel. */
  readonly labeledGroups: Set<EventChain<JudgeLineEvent>>;
}

const eventDrawingScratch = new WeakMap<object, EventDrawingScratch>();

/** Retain per-receiver event work lists and value objects across drawing frames. */
function scratchFor(receiver: object): EventDrawingScratch {
  const existing = eventDrawingScratch.get(receiver);
  if (existing) {
    return existing;
  }
  const created: EventDrawingScratch = {
    selectedRectangles: [],
    remoteSelectedRectangles: [],
    selectedValues: [],
    selectedChips: [],
    curveEntriesBySelection: [[], []],
    selectedIndexesBySelection: new Map(),
    labelScratch: createEventLabelScratch(),
    labeledGroups: new Set(),
  };
  eventDrawingScratch.set(receiver, created);
  return created;
}

/** Decode one selection/type pair at most once during a synchronous draw. */
function selectedIndexesForChannel(
  cache: Map<ReadonlySet<string>, Map<string, ReadonlySet<number>>>,
  selection: ReadonlySet<string>,
  type: string,
): ReadonlySet<number> {
  let byType = cache.get(selection);
  if (!byType) {
    byType = new Map();
    cache.set(selection, byType);
  }
  const cached = byType.get(type);
  if (cached) {
    return cached;
  }
  const indexes = selectedEventIndexesForType(selection, type);
  byType.set(type, indexes);
  return indexes;
}

/** Clear the lists consumed by one event channel without releasing their capacity. */
function resetChannelScratch(scratch: EventDrawingScratch): void {
  scratch.selectedRectangles.length = 0;
  scratch.remoteSelectedRectangles.length = 0;
  scratch.selectedValues.length = 0;
  scratch.selectedChips.length = 0;
  scratch.curveEntriesBySelection[0].length = 0;
  scratch.curveEntriesBySelection[1].length = 0;
  scratch.labeledGroups.clear();
}

/**
 * Paint start and end values for selected events regardless of column width.
 *
 * The ordinary value pass is budgeted by track width and label spacing, so a
 * narrow inspector layout can hide the event being edited. A selected event
 * keeps a surface chip at both anchors; this pass deliberately ignores the
 * label budget so the values follow the selection into every inspector.
 *
 * Both renderers share the chip geometry: the Canvas2D branch measures and fills
 * one chip, the overlay branch queues the same chip into the retained texture.
 */
function drawSelectedEventValues(
  context: CanvasRenderingContext2D,
  batch: TimelineOverlayBatch | null,
  values: readonly SelectedEventValue[],
  centerX: number,
  width: number,
  height: number,
  palette: CanvasPalette,
  font: string,
  opacity = 1,
): void {
  if (!values.length || width <= 8) {
    return;
  }
  const availableWidth = Math.max(12, width - 4);
  if (!batch) {
    context.save();
    context.font = font;
    context.textAlign = "center";
    context.globalAlpha = opacity;
    context.beginPath();
    context.rect(0, EVENT_HEADER_HEIGHT, 1_000_000, 1_000_000);
    context.clip();
  }
  for (const value of values) {
    if (value.bottom - value.top <= 26 || value.bottom < 0 || value.top > height) {
      continue;
    }
    const top = eventTopValueLabelY(value.top, value.bottom);
    const bottom = value.bottom - EVENT_VALUE_LABEL_BOTTOM_INSET;
    const topColor = value.top < EVENT_HEADER_HEIGHT ? palette.topValue : palette.foreground;
    if (batch) {
      batch.addTextChip(
        fitEventValueText(context, font, formatEventValue(value.end), availableWidth),
        centerX,
        top,
        font,
        topColor,
        palette.surface,
        opacity,
        EVENT_HEADER_HEIGHT,
      );
      batch.addTextChip(
        fitEventValueText(context, font, formatEventValue(value.start), availableWidth),
        centerX,
        bottom,
        font,
        palette.foreground,
        palette.surface,
        opacity,
        EVENT_HEADER_HEIGHT,
      );
      continue;
    }
    for (const [text, y, color] of [
      [
        fitEventValueText(context, font, formatEventValue(value.end), availableWidth),
        top,
        topColor,
      ],
      [
        fitEventValueText(context, font, formatEventValue(value.start), availableWidth),
        bottom,
        palette.foreground,
      ],
    ] as const) {
      // Keep the chip tight to the printed value; a full-column bar would read
      // as a second event bar behind every selected anchor. The chip may be
      // wider than the column when the integer still does not fit.
      const chipWidth = Math.max(12, Math.ceil(context.measureText(text).width) + 8);
      context.fillStyle = palette.surface;
      context.fillRect(centerX - chipWidth / 2, y - 11, chipWidth, 14);
      context.fillStyle = color;
      context.fillText(text, centerX, y);
    }
  }
  if (!batch) {
    context.restore();
  }
}

/** Draw the event field for the current mode: grid, bars, curves, labels, and gestures. */
export function drawEvents(this: TimelineEventDrawingReceiver, playBeat: number): void {
  this.gestures.beginEventRectFrame();
  const palette = this.cache.palette() ?? readCanvasPalette();
  const hidden = this.getPreviewSession?.() ? undefined : this.hiddenEvents;
  const hookedTint = palette.eventHookedFill
    ? (rgbChannels(palette.eventHookedFill) ?? undefined)
    : undefined;
  const measurement = measureCanvas(this.eventsCanvas);
  const width = measurement.width;
  const height = measurement.height;
  const overlayActive = this.eventOverlayBatch.begin(width, height);
  const overlayBatch = overlayActive ? this.eventOverlayBatch : null;
  this.viewport.syncMultiLineChrome("events", width);
  const session = this.getSession();
  const scratch = scratchFor(this);
  scratch.selectedIndexesBySelection.clear();
  const overlapSelectionSuppressed = this.gestures.overlapMenuOpen;
  const hasRemoteSelection = this.remoteSelectedEventIds.size > 0;
  const multiEvents = session.eventsMode === "multi";
  const repaintBatch = this.eventBatch.begin(
    width,
    height,
    this.appearance.skin,
    eventBarOpacity(this.appearance.eventOpacity),
  );
  const { context } = prepareCanvas(
    this.eventsCanvas,
    true,
    measurement,
    overlayActive || repaintBatch ? undefined : fallbackCanvasPixelRatio(),
  );
  drawProposalBeatBands(this, context, width, height, "events", palette.proposalHighlight);
  // The event backdrop holds the beat grid and the panel/channel separators.
  // Both are projected from the live origin, so they are rebuilt every frame
  // rather than translated as a cached bitmap.
  const backdrop = prepareCanvas(this.eventsBackdrop, true, undefined, fallbackCanvasPixelRatio());
  const factor = this.viewport.factor;
  const verticalAt = createVerticalAtBeat(this, factor, height);
  // Multi-line event bars are a time-dependent GPU batch and are submitted on
  // every frame; the visible event range bounds the instance count.
  // The header strip is a Canvas2D layer whose labels stay in the strip. The
  // WebGL overlay clears its label batch and texture every frame, so overlay
  // chrome is painted into the live context and batched again on each frame
  // instead of being cached.
  const chrome =
    multiEvents && !overlayActive
      ? this.cache.canvasLayer(
          this.eventsCanvas,
          multiLineChromeKey(this, session, width, palette),
          width,
          23,
        )
      : undefined;
  if (chrome?.repaint) {
    drawMultiLineEventChrome(this, chrome.context, width);
  }
  if (multiEvents) {
    if (this.viewport.panelCount("events") > 1) {
      const panelWidth = this.viewport.panelWidth(width, "events");
      const gap = this.viewport.panelGap(width, "events");
      const offset = this.viewport.multiLineViewportOffset(width, "events");
      context.save();
      context.fillStyle = palette.gridMinor;
      context.globalAlpha = 0.35;
      const panelCount = this.viewport.panelCount("events");
      const [firstPanel, lastPanel] = this.viewport.visiblePanelRange(width, "events");
      const firstGap = Math.max(0, firstPanel - 1);
      const lastGap = Math.min(panelCount - 2, lastPanel);
      for (let panel = firstGap; panel <= lastGap; panel++) {
        context.fillRect(panel * (panelWidth + gap) + panelWidth - offset, 0, gap, height);
      }
      context.restore();
    }
    const gridStarted = this.eventsGridBatch.beginRetained
      ? this.eventsGridBatch.beginRetained(
          width,
          height,
          gridBatchKey(this, width, height, "events"),
        )
      : this.eventsGridBatch.begin(width, height);
    if (gridStarted) {
      this.drawMultiLineGrid(backdrop.context, width, height, playBeat, "events", BACKGROUND_GRID);
      this.eventsGridBatch.finish();
    }
    drawClipboardGhostEvents.call(this, context, width, height);
    if (repaintBatch) {
      this.drawMultiLineEvents(playBeat, backdrop.context);
    }
    if (chrome) {
      context.drawImage(chrome.canvas, 0, 0, width, 23);
    } else {
      // Cached chrome is unavailable only when the overlay owns the label
      // batch (or the browser cannot allocate a layer), so repaint straight
      // into the live context and queue the labels for this frame.
      drawMultiLineEventChrome(this, context, width, overlayBatch ?? undefined);
    }
    this.gestures.eventInteraction.draw(context, width);
    if (repaintBatch) {
      this.eventBatch.finish();
    }
    this.eventOverlayBatch.finish();
    this.gestures.finishEventRectFrame();
    return;
  }
  const gridStarted = this.eventsGridBatch.beginRetained
    ? this.eventsGridBatch.beginRetained(width, height, gridBatchKey(this, width, height, "events"))
    : this.eventsGridBatch.begin(width, height);
  if (gridStarted) {
    this.grid(backdrop.context, width, height, playBeat, BACKGROUND_GRID, "events");
    this.eventsGridBatch.finish();
  }
  const layer: TimelineEventLayer = this.gestures.extended
    ? { ...session.line?.extended, paintEvents: eventList(session, "paintEvents") }
    : noiseLineSettings(session.line)
      ? {
          ...eventLayerOf(session.line?.eventLayers?.[this.gestures.layer]),
          scaleXEvents: eventList(session, "scaleXEvents"),
          scaleYEvents: eventList(session, "scaleYEvents"),
          [NOISE_ACTIVE_EVENTS]: eventList(session, NOISE_ACTIVE_EVENTS),
        }
      : eventLayerOf(session.line?.eventLayers?.[this.gestures.layer]);
  const indexKey = `${session.lineIndex}:${this.gestures.extended}:${this.gestures.layer}`;
  // Resolve the display columns once. The getter also reads visibility settings
  // and allocates the track list, so calling it from loop bounds multiplies work
  // across every event channel in the frame.
  const eventTypes = this.eventTypes;
  drawClipboardGhostEvents.call(this, context, width, height);
  const eventTypeCount = eventTypes.length;
  const cached = this.cache.events(session.chart, indexKey, eventTypes, layer);
  const labels = noiseLineSettings(session.line) ? noiseTrackLabels() : trackLabels();
  const headerLabels = this.gestures.extended ? extendedLabels() : labels;
  const eventInset = this.viewport.eventInset(width);
  const eventBeatRange = eventBeatRangeForTypes(this.viewport, height, eventTypes);
  for (let channel = 1; channel < eventTypeCount; channel++) {
    const x = eventColumnBoundary(channel, width, eventTypeCount, eventInset);
    backdrop.context.strokeStyle = this.appearance.verticalGridColor;
    strokeVerticalGrid(backdrop.context, x, height);
  }
  // The DOM edge overlay owns the event field's outer boundaries. The canvas
  // only paints internal column separators, so an outer edge cannot appear in
  // both the grid colour and the structural divider colour.
  // Reuse per-channel work lists. Their contents are consumed before the next
  // channel starts, so only growth beyond the largest channel remains allocative.
  eventTypes.forEach((type, channel) => {
    resetChannelScratch(scratch);
    const {
      channelWidth,
      left: columnLeft,
      x: barX,
      width: barWidth,
    } = this.viewport.eventColumnBounds(channel, width);
    const horizontal = columnLeft;
    const events = layer[type] ?? EMPTY_EVENTS;
    const selectedIndexes = selectedIndexesForChannel(
      scratch.selectedIndexesBySelection,
      session.eventSelection,
      type,
    );
    const edgeDrag = this.gestures.eventInteraction.drag;
    const edgeDelta =
      edgeDrag && ["move", "startTime", "endTime"].includes(edgeDrag.kind)
        ? this.gestures.eventInteraction.delta()
        : 0;
    const dragCandidates =
      edgeDrag && ["move", "startTime", "endTime"].includes(edgeDrag.kind)
        ? selectedIndexes
        : undefined;
    const entries = this.cache.eventEntries(
      session.chart,
      events,
      eventBeatRange[0],
      eventBeatRange[1],
      this.viewport.gridCount,
      dragCandidates,
    );
    const visibleEntries = hidden ? entries.filter((entry) => !hidden.has(entry.item)) : entries;
    if (type === "paintEvents") {
      this.drawShaderEvents(context, visibleEntries, channel, width, height, selectedIndexes);
      drawEventHeaderBand(
        context,
        overlayBatch,
        horizontal,
        channelWidth,
        palette.headerSurface,
        channel === 0,
        channel === eventTypeCount - 1,
      );
      const shaderLabel = t("editorPanels.timeline.shaderTrack");
      const shaderX = horizontal + channelWidth / 2;
      drawEventText(
        context,
        overlayBatch,
        shaderLabel,
        shaderX,
        16,
        canvasFont("caption"),
        palette.foreground,
        "center",
      );
      return;
    }
    const ranges = cached.ranges[channel];
    const drawCurves =
      this.appearance.eventCurvesEnabled !== false &&
      shouldDrawEventCurves(visibleEntries.length, height);
    for (const entry of visibleEntries) {
      const selected = selectedIndexes.has(entry.index);
      const { start, end } = eventPreviewTimes(entry, selectedIndexes, edgeDrag, edgeDelta);
      const vertical = verticalAt(end);
      const bottom = verticalAt(start);
      if (bottom < 0 || vertical > height) {
        continue;
      }
      const projected = this.gestures.recordEventRect(
        barX,
        Math.max(0, vertical),
        barWidth,
        Math.max(2, Math.min(height, bottom) - Math.max(0, vertical)),
        entry.index,
        type,
      );
      // The hover check only decides the highlight while the overlap picker is open.
      const highlightSelection = overlapSelectionSuppressed
        ? this.gestures.isEventOverlapHovered(session.lineIndex, type, entry.index)
        : selected;
      if (highlightSelection) {
        scratch.selectedRectangles.push(projected);
      }
      if (selected) {
        scratch.selectedValues.push({
          start: entry.item.start,
          end: entry.item.end,
          top: vertical,
          bottom,
          group: ranges.get(entry.index),
        });
      }
      if (
        !highlightSelection &&
        !overlapSelectionSuppressed &&
        hasRemoteSelection &&
        entry.item.id !== undefined &&
        this.remoteSelectedEventIds.has(entry.item.id)
      ) {
        scratch.remoteSelectedRectangles.push(projected);
      }
      // Hooked events tint the bar material with the theme's hooked colour, so
      // they stay distinguishable from ordinary events without an extra border.
      const hooked = isHookedEvent(entry.item);
      context.globalAlpha = eventBarOpacity(this.appearance.eventOpacity);
      drawEventBar(this, context, projected, 1, hooked ? hookedTint : undefined);
      if (cached.overlaps[channel].has(entry.index) || entry.invalid) {
        drawEventOverlapFilter(context, projected, palette);
      }
      context.globalAlpha = 1;
      if (entry.item.trajectory) {
        drawTrajectory.call(this, context, overlayBatch, projected, entry.item);
      }
      if (
        this.appearance.eventCurvesEnabled !== false &&
        !entry.item.trajectory &&
        (drawCurves || selected) &&
        channelWidth >= (this.appearance.eventCurveThreshold ?? 24)
      ) {
        const range = ranges.get(entry.index);
        if (range) {
          scratch.curveEntriesBySelection[selected ? 1 : 0].push({
            event: entry.item,
            range,
            startY: bottom,
            endY: vertical,
          });
        }
      }
    }
    for (const [selected, curveEntries] of scratch.curveEntriesBySelection.entries()) {
      drawEventCurves(
        context,
        overlayBatch,
        curveEntries,
        { x: barX, y: 0, width: barWidth, height },
        eventCurveStroke(palette, selected === 1),
      );
    }
    drawEventSelectionOverlay(
      context,
      overlayBatch,
      palette,
      scratch.selectedRectangles,
      scratch.remoteSelectedRectangles,
    );
    context.strokeStyle = palette.eventStroke;
    context.lineWidth = 1;
    const valueThreshold = this.appearance.eventValueThreshold ?? 30;
    const valueFontSize = this.appearance.eventValueFontSize ?? canvasTypePx("body");
    const valueFont = `${valueFontSize}px ${CANVAS_FONT_FAMILY}`;
    if (type !== NOISE_ACTIVE_EVENTS && channelWidth >= valueThreshold) {
      const valueGroups = labelGroupsFromEntries(
        visibleEntries,
        ranges,
        height,
        (group) => group.entries.some((entry) => selectedIndexes.has(entry.index)),
        (group) => ({
          top: verticalAt(
            chainPreviewTimes(group.entries.at(-1)!, selectedIndexes, edgeDrag, edgeDelta).end,
          ),
          bottom: verticalAt(
            chainPreviewTimes(group.entries[0]!, selectedIndexes, edgeDrag, edgeDelta).start,
          ),
        }),
        scratch.labelScratch,
      );
      for (const group of valueGroups) {
        const firstEntry = group.entries[0];
        const first = firstEntry.event;
        const lastEntry = group.entries.at(-1);
        if (!lastEntry) {
          continue;
        }
        scratch.labeledGroups.add(group);
        const last = lastEntry.event;
        const top = verticalAt(
          chainPreviewTimes(lastEntry, selectedIndexes, edgeDrag, edgeDelta).end,
        );
        const bottom = verticalAt(
          chainPreviewTimes(firstEntry, selectedIndexes, edgeDrag, edgeDelta).start,
        );
        const valueMaxWidth = channelWidth - 12;
        drawEventValueLabel(
          context,
          overlayBatch,
          fitEventValueText(
            context,
            valueFont,
            formatEventValue(Number.isFinite(group.max) ? group.max : last.end),
            valueMaxWidth,
          ),
          horizontal + channelWidth / 2,
          eventTopValueLabelY(top, bottom),
          valueFont,
          top < EVENT_HEADER_HEIGHT ? palette.topValue : palette.foreground,
        );
        if (bottom - top > 26) {
          drawEventValueLabel(
            context,
            overlayBatch,
            fitEventValueText(
              context,
              valueFont,
              formatEventValue(Number.isFinite(group.min) ? group.min : first.start),
              valueMaxWidth,
            ),
            horizontal + channelWidth / 2,
            bottom - EVENT_VALUE_LABEL_BOTTOM_INSET,
            valueFont,
            palette.foreground,
          );
        }
      }
    }
    if (type !== NOISE_ACTIVE_EVENTS) {
      // The selected chip exists to keep the edited event visible when the
      // ordinary label budget hides its group. When that group is already
      // labelled, a second chip would print another set of numbers over the
      // same anchors, so only the uncovered selections get one.
      const chips = scratch.selectedChips;
      chips.length = 0;
      for (const value of scratch.selectedValues) {
        if (!value.group || !scratch.labeledGroups.has(value.group)) {
          chips.push(value);
        }
      }
      drawSelectedEventValues(
        context,
        overlayBatch,
        chips,
        horizontal + channelWidth / 2,
        channelWidth,
        height,
        palette,
        valueFont,
      );
    }
    // The easing/curve overlay is a GPU layer above this canvas; queue the same
    // inset header fill after its curves so easing never covers the column labels
    // or the CSS field edges.
    drawEventHeaderBand(
      context,
      overlayBatch,
      horizontal,
      channelWidth,
      palette.headerSurface,
      channel === 0,
      channel === eventTypeCount - 1,
    );
    const headerLabel = headerLabels[channel];
    if (headerLabel) {
      drawEventText(
        context,
        overlayBatch,
        headerLabel,
        horizontal + channelWidth / 2,
        16,
        canvasFont("caption"),
        palette.foreground,
        "center",
      );
    }
  });
  // Header fills cover the backdrop's vertical separators. Re-stroke the
  // header portion on the editing canvas so every column edge, including the
  // field's right boundary, stays visible through the header band.
  context.globalAlpha = 1;
  context.lineWidth = 1;
  for (let boundary = 1; boundary < eventTypeCount; boundary += 1) {
    const x = eventColumnBoundary(boundary, width, eventTypeCount, eventInset);
    context.strokeStyle = palette.gridMinor;
    strokeVerticalGrid(context, x, 23);
  }
  context.globalAlpha = 1;
  this.gestures.eventInteraction.draw(context, width);
  this.eventBatch.finish();
  this.eventOverlayBatch.finish();
  this.gestures.finishEventRectFrame();
}

/** Draw all visible multi-line event panels into the live canvas. */
export function drawMultiLineEvents(
  this: TimelineEventDrawingReceiver,
  playBeat: number,
  separators: CanvasRenderingContext2D,
): boolean {
  const scratch = scratchFor(this);
  scratch.selectedIndexesBySelection.clear();
  const palette = this.cache.palette() ?? readCanvasPalette();
  const hidden = this.getPreviewSession?.() ? undefined : this.hiddenEvents;
  const hookedTint = palette.eventHookedFill
    ? (rgbChannels(palette.eventHookedFill) ?? undefined)
    : undefined;
  const session = this.getSession();
  const overlapSelectionSuppressed = this.gestures.overlapMenuOpen;
  const hasRemoteSelection = this.remoteSelectedEventIds.size > 0;
  const context = context2d(this.eventsCanvas);
  const width = this.eventsCanvas.clientWidth;
  const height = this.eventsCanvas.clientHeight;
  this.gestures.beginEventRectFrame();
  const overlayBatch = this.eventOverlayBatch.isActive() ? this.eventOverlayBatch : null;
  const baseValueFontSize = this.appearance.eventValueFontSize ?? 13;
  const lineIndices = session.targetLineIndices;
  const panelWidth = this.viewport.panelWidth(width, "events");
  const eventInset = this.viewport.eventInset(panelWidth);
  const contentWidth = Math.max(1, panelWidth - eventInset * 2);
  const viewportOffset = this.viewport.multiLineViewportOffset(width, "events");
  const panelStride = this.viewport.panelStride(width, "events");
  const [firstPanel, lastPanel] = this.viewport.visiblePanelRange(width, "events");
  for (let panel = firstPanel; panel <= lastPanel; panel++) {
    const lineIndex = lineIndices[panel];
    if (lineIndex === undefined) {
      continue;
    }
    const eventTypes = this.viewport.eventTypesForLine(lineIndex);
    const channelWidth = eventTypes.length ? contentWidth / eventTypes.length : 0;
    const barWidth =
      channelWidth * Math.max(0.35, Math.min(1, this.appearance.eventBarWidth ?? 0.82));
    const lineOpacity = multiLineLineOpacity(
      lineIndex,
      session.lineIndex,
      this.appearance.multiLineNonCurrentOpacity,
    );
    const lineFactor = this.viewport.factorForLine(lineIndex);
    const verticalAt = createVerticalAtBeat(this, lineFactor, height);
    const eventBeatRange = this.viewport.beatRangeForLine(lineIndex, height);
    const offset = panel * panelStride - viewportOffset + eventInset;
    const layer: TimelineEventLayer = this.gestures.extended
      ? {
          ...(session.chart.judgeLineList?.[lineIndex]?.extended ?? {}),
          paintEvents: eventListAt(session, lineIndex, "paintEvents"),
        }
      : noiseLineSettings(session.chart.judgeLineList?.[lineIndex])
        ? {
            ...eventLayerOf(
              session.chart.judgeLineList?.[lineIndex]?.eventLayers?.[this.gestures.layer],
            ),
            scaleXEvents: eventListAt(session, lineIndex, "scaleXEvents"),
            scaleYEvents: eventListAt(session, lineIndex, "scaleYEvents"),
            [NOISE_ACTIVE_EVENTS]: eventListAt(session, lineIndex, NOISE_ACTIVE_EVENTS),
          }
        : eventLayerOf(
            session.chart.judgeLineList?.[lineIndex]?.eventLayers?.[this.gestures.layer],
          );
    eventTypes.forEach((type, channel) => {
      resetChannelScratch(scratch);
      context.globalAlpha = lineOpacity;
      const barX = offset + channel * channelWidth + (channelWidth - barWidth) / 2;
      const channelBoundary = offset + channel * channelWidth;
      separators.lineWidth = 1;
      if (channel > 0) {
        separators.strokeStyle = this.appearance.verticalGridColor;
        strokeVerticalGrid(separators, channelBoundary, height);
      }
      const events = layer[type] ?? EMPTY_EVENTS;
      const display = this.cache.eventDisplay(session.chart, events);
      const { ranges } = display;
      const lineSelection =
        session.multiEventSelection?.get(lineIndex) ??
        (lineIndex === session.lineIndex ? session.eventSelection : EMPTY_SELECTION);
      const selectedIndexes = selectedIndexesForChannel(
        scratch.selectedIndexesBySelection,
        lineSelection,
        type,
      );
      const edgeDrag =
        this.gestures.eventInteraction.drag?.lineIndex === lineIndex
          ? this.gestures.eventInteraction.drag
          : null;
      const edgeDelta =
        edgeDrag && ["move", "startTime", "endTime"].includes(edgeDrag.kind)
          ? this.gestures.eventInteraction.delta()
          : 0;
      const dragCandidates =
        edgeDrag && ["move", "startTime", "endTime"].includes(edgeDrag.kind)
          ? selectedIndexes
          : undefined;
      const entries = this.cache.eventEntries(
        session.chart,
        events,
        eventBeatRange[0],
        eventBeatRange[1],
        this.viewport.gridCount,
        dragCandidates,
      );
      const visibleEntries = hidden ? entries.filter((entry) => !hidden.has(entry.item)) : entries;
      const drawCurves =
        this.appearance.eventCurvesEnabled !== false &&
        shouldDrawEventCurves(visibleEntries.length, height);
      for (const { index, item: event, start, end, invalid } of visibleEntries) {
        const selected = selectedIndexes.has(index);
        const preview = eventPreviewTimes(
          { index, start, end },
          selectedIndexes,
          edgeDrag,
          edgeDelta,
        );
        const top = verticalAt(preview.end);
        const bottom = verticalAt(preview.start);
        if (bottom < 23 || top > height) {
          continue;
        }
        const projected = this.gestures.recordEventRect(
          barX,
          Math.max(23, top),
          barWidth,
          Math.max(2, Math.min(height, bottom) - Math.max(23, top)),
          index,
          type,
          lineIndex,
        );
        // The hover check only decides the highlight while the overlap picker is open.
        const highlightSelection = overlapSelectionSuppressed
          ? this.gestures.isEventOverlapHovered(lineIndex, type, index)
          : selected;
        if (highlightSelection) {
          scratch.selectedRectangles.push(projected);
        }
        if (selected && type !== "paintEvents") {
          scratch.selectedValues.push({
            start: event.start,
            end: event.end,
            top,
            bottom,
            group: ranges.get(index),
          });
        }
        if (
          !highlightSelection &&
          !overlapSelectionSuppressed &&
          hasRemoteSelection &&
          event.id !== undefined &&
          this.remoteSelectedEventIds.has(event.id)
        ) {
          scratch.remoteSelectedRectangles.push(projected);
        }
        const hooked = isHookedEvent(event);
        context.globalAlpha = eventBarOpacity(this.appearance.eventOpacity, lineOpacity);
        drawEventBar(this, context, projected, lineOpacity, hooked ? hookedTint : undefined);
        if (display.overlaps.has(index) || invalid) {
          drawEventOverlapFilter(context, projected, palette);
        }
        context.globalAlpha = lineOpacity;
        if (event.trajectory) {
          drawTrajectory.call(this, context, overlayBatch, projected, event, lineOpacity);
        }
        if (
          this.appearance.eventCurvesEnabled !== false &&
          !event.trajectory &&
          type !== "paintEvents" &&
          (drawCurves || selected) &&
          channelWidth >= (this.appearance.eventCurveThreshold ?? 24)
        ) {
          const group = ranges.get(index);
          if (group) {
            scratch.curveEntriesBySelection[selected ? 1 : 0].push({
              event,
              range: group,
              startY: bottom,
              endY: top,
            });
          }
        }
      }
      context.globalAlpha = lineOpacity;
      drawEventSelectionOverlay(
        context,
        overlayBatch,
        palette,
        scratch.selectedRectangles,
        scratch.remoteSelectedRectangles,
        lineOpacity,
      );
      context.strokeStyle = palette.eventStroke;
      for (const [selected, curveEntries] of scratch.curveEntriesBySelection.entries()) {
        drawEventCurves(
          context,
          overlayBatch,
          curveEntries,
          { x: barX, y: 23, width: barWidth, height: Math.max(2, height - 23) },
          eventCurveStroke(palette, selected === 1),
          { steps: 24, padding: 4, lineWidth: 1.5, drawConstant: true },
          lineOpacity,
        );
      }
      const valueThreshold = this.appearance.eventValueThreshold ?? 30;
      const valueFontSize =
        channelWidth >= valueThreshold * 2.4
          ? baseValueFontSize
          : channelWidth >= valueThreshold * 1.7
            ? Math.min(baseValueFontSize, 11)
            : channelWidth >= valueThreshold * 1.2
              ? Math.min(baseValueFontSize, 9)
              : channelWidth >= valueThreshold
                ? Math.min(baseValueFontSize, 8)
                : 0;
      if (type !== "paintEvents" && valueFontSize > 0) {
        const valueGroups = labelGroupsFromEntries(
          visibleEntries,
          ranges,
          height,
          (group) => group.entries.some((entry) => selectedIndexes.has(entry.index)),
          (group) => ({
            top: verticalAt(
              chainPreviewTimes(group.entries.at(-1)!, selectedIndexes, edgeDrag, edgeDelta).end,
            ),
            bottom: verticalAt(
              chainPreviewTimes(group.entries[0]!, selectedIndexes, edgeDrag, edgeDelta).start,
            ),
          }),
          scratch.labelScratch,
        );
        const centerX = offset + channel * channelWidth + channelWidth / 2;
        const valueMaxWidth = Math.max(10, channelWidth - 8);
        const font = `${valueFontSize}px ${CANVAS_FONT_FAMILY}`;
        for (const group of valueGroups) {
          const firstEntry = group.entries[0];
          const first = firstEntry.event;
          const lastEntry = group.entries.at(-1);
          if (!lastEntry) {
            continue;
          }
          scratch.labeledGroups.add(group);
          const last = lastEntry.event;
          const top = verticalAt(
            chainPreviewTimes(lastEntry, selectedIndexes, edgeDrag, edgeDelta).end,
          );
          const bottom = verticalAt(
            chainPreviewTimes(firstEntry, selectedIndexes, edgeDrag, edgeDelta).start,
          );
          drawEventValueLabel(
            context,
            overlayBatch,
            fitEventValueText(
              context,
              font,
              formatEventValue(Number.isFinite(group.max) ? group.max : last.end),
              valueMaxWidth,
            ),
            centerX,
            eventTopValueLabelY(top, bottom),
            font,
            top < EVENT_HEADER_HEIGHT ? palette.topValue : palette.foreground,
            "center",
            lineOpacity,
          );
          if (bottom - top > 26) {
            drawEventValueLabel(
              context,
              overlayBatch,
              fitEventValueText(
                context,
                font,
                formatEventValue(Number.isFinite(group.min) ? group.min : first.start),
                valueMaxWidth,
              ),
              centerX,
              bottom - EVENT_VALUE_LABEL_BOTTOM_INSET,
              font,
              palette.foreground,
              "center",
              lineOpacity,
            );
          }
        }
      }
      if (type !== "paintEvents" && type !== NOISE_ACTIVE_EVENTS) {
        const chips = scratch.selectedChips;
        chips.length = 0;
        for (const value of scratch.selectedValues) {
          if (!value.group || !scratch.labeledGroups.has(value.group)) {
            chips.push(value);
          }
        }
        drawSelectedEventValues(
          context,
          overlayBatch,
          chips,
          offset + channel * channelWidth + channelWidth / 2,
          channelWidth,
          height,
          palette,
          `${Math.max(8, valueFontSize || Math.min(baseValueFontSize, 10))}px ${CANVAS_FONT_FAMILY}`,
          lineOpacity,
        );
      }
    });
    separators.globalAlpha = 1;
    context.globalAlpha = 1;
  }
  context.globalAlpha = 1;
  context.lineWidth = 1;
  return true;
}
