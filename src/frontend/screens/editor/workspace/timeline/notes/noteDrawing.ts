/** Draws note timelines, their multi-line panels, and the moving playhead. */
/* eslint-disable max-lines -- note layers and skin-backed clipboard ghosts share one draw order. */
import { beatValue } from "../../../../../../core/global/chart/timing/beat.ts";
import { sourceOverColor } from "../../../../../../core/utils/colors.ts";
import {
  fallbackCanvasPixelRatio,
  measureCanvas,
  prepareCanvas,
} from "../../../canvas/canvas2d.ts";
import { noteSkewAtHit, noteSkewCurve, noteSkewShear } from "../../../canvas/noteGeometry.ts";
import { BACKGROUND_GRID, PLAYHEAD_GRID, gridBatchKey } from "../drawing/gridDrawing.ts";
import {
  noteColor,
  readCanvasPalette,
  remoteSelectionHighlightColor,
  selectionHighlightColor,
  type CanvasPalette,
} from "../../../canvas/palette.ts";
import { notePaintLayer } from "../../../canvas/noteSpriteGroups.ts";
import { canvasFont } from "../../../canvas/text.ts";
import { TimelineLabelCuller } from "../drawing/labelCulling.ts";
import { multiLineLineOpacity } from "../multiLine/multiLinePresentation.ts";
import {
  checkedNote,
  checkedNotes,
  timelineNoteRenderRangeInto,
  type TimelineRenderRange,
} from "../../../../../../core/edit/timeline/model.ts";
import type { TimelineNote } from "../../../../../../core/edit/timeline/types.ts";
import type { NotePanelProjection } from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import type {
  TimelineNoteDrawingReceiver,
  TimelinePlayheadDrawingReceiver,
} from "../drawing/timelineReceiver.ts";
import { drawEventOverlapFilter } from "../events/eventSelectionDrawing.ts";
import { selectedNoteIndices } from "./noteSelectionDrawing.ts";
import { noteOverlapRotation } from "./noteRotation.ts";
import { drawNoteLanes } from "./noteLaneDrawing.ts";
import { drawNoteTimelineCues } from "./noteOffscreenCueDrawing.ts";
import { projectClipboardGhost } from "../clipboardGhost.ts";
import { NOTE_GHOST_FILTER } from "../../../canvas/noteGhostVisual.ts";
import { drawProposalBeatBands } from "../proposal/proposalBands.ts";

interface MultiLineNoteScratch {
  readonly lineLabelCuller: TimelineLabelCuller;
  readonly range: TimelineRenderRange;
  readonly mergedLineIndices: number[];
}

const multiLineNoteScratch = new WeakMap<object, MultiLineNoteScratch>();
const targetLineSets = new WeakMap<readonly number[], ReadonlySet<number>>();

/** Reuse multi-line label and range storage across timeline frames. */
function multiLineNoteScratchFor(receiver: object): MultiLineNoteScratch {
  const existing = multiLineNoteScratch.get(receiver);
  if (existing) {
    return existing;
  }
  const created: MultiLineNoteScratch = {
    lineLabelCuller: new TimelineLabelCuller(),
    range: { start: 0, end: 0, invalid: false },
    mergedLineIndices: [],
  };
  multiLineNoteScratch.set(receiver, created);
  return created;
}

interface NotePaintOptions {
  /** Palette resolved once for the enclosing draw pass. */
  palette: CanvasPalette;
  note: TimelineNote;
  horizontal: number;
  vertical: number;
  endVertical: number;
  noteWidth: number;
  height: number;
  opacityMultiplier?: number;
  /** Render the note body in the editor's selected-note colour. */
  selected?: boolean;
  /** Render the note body in the collaboration tint for another member's selection. */
  remoteSelected?: boolean;
  /** Horizontal shear from the line's sampled skew, matching the preview. */
  shear?: number;
  /** In-place rotation for one note of a same-beat overlap stack. */
  rotation?: number;
}

/** Convert authored alpha to the timeline opacity that keeps zero-alpha notes selectable. */
function timelineNoteAlpha(note: TimelineNote): number {
  return (80 + (Number(note.alpha ?? 255) / 255) * 175) / 255;
}

/** Create a note projection that reuses the frame's origin lookup. */
interface NoteProjection {
  /** Frame factor for the line; also keys the prepared render data. */
  readonly factor: number;
  /** Project chart seconds onto the note field. */
  project(seconds: number): number;
}

/** Resolve the frame-invariant note projection inputs for one line. */
function noteProjectionFor(
  receiver: Pick<TimelineNoteDrawingReceiver, "cache" | "viewport">,
  lineIndex: number,
  height: number,
): NoteProjection {
  const factor = receiver.viewport.noteFactorForLine(lineIndex);
  const originSeconds = receiver.cache.tempoSeconds(
    receiver.viewport.tempo,
    receiver.viewport.origin,
    factor,
  );
  const scale = receiver.viewport.scaleForArea("notes");
  const judgementOffset = receiver.viewport.judgementOffset;
  return {
    factor,
    project: (seconds) => height - judgementOffset - (seconds - originSeconds) * scale,
  };
}

/** True when every panel/line visited by `drawNoteTimelineCues` has finite ordered beat bounds. */
function canDrawNoteTimelineCues(
  receiver: TimelineNoteDrawingReceiver,
  width: number,
  height: number,
): boolean {
  if (width <= 0 || height <= 0) {
    return false;
  }
  const session = receiver.getSession();
  const multiplePanels = session.multiLineActive && receiver.viewport.panelCount("notes") > 1;
  const lineIndices = session.multiLineActive
    ? session.targetLineIndices.length > 0
      ? session.targetLineIndices
      : [session.lineIndex]
    : [session.lineIndex];
  if (!Array.isArray(lineIndices)) {
    return false;
  }
  const [firstPanel, lastPanel] = multiplePanels
    ? receiver.viewport.visiblePanelRange(width, "notes")
    : [0, 0];
  const startPanel = multiplePanels ? firstPanel : 0;
  const endPanel = multiplePanels ? Math.min(lastPanel, lineIndices.length - 1) : 0;
  for (let panel = startPanel; panel <= endPanel; panel += 1) {
    if (multiplePanels) {
      if (!Object.hasOwn(lineIndices, panel)) {
        return false;
      }
      const lineIndex = lineIndices[panel] ?? session.lineIndex;
      if (typeof lineIndex !== "number" || !Number.isInteger(lineIndex)) {
        return false;
      }
      const [bottomBeat, topBeat] = receiver.viewport.noteBeatRangeForLine(
        lineIndex,
        height,
        "notes",
      );
      if (!Number.isFinite(bottomBeat) || !Number.isFinite(topBeat) || bottomBeat > topBeat) {
        return false;
      }
      continue;
    }
    for (let index = 0; index < lineIndices.length; index += 1) {
      if (!Object.hasOwn(lineIndices, index)) {
        return false;
      }
      const lineIndex = lineIndices[index];
      if (typeof lineIndex !== "number" || !Number.isInteger(lineIndex)) {
        return false;
      }
      const [bottomBeat, topBeat] = receiver.viewport.noteBeatRangeForLine(
        lineIndex,
        height,
        "notes",
      );
      if (!Number.isFinite(bottomBeat) || !Number.isFinite(topBeat) || bottomBeat > topBeat) {
        return false;
      }
    }
  }
  return true;
}

/** Create a beat projection that reuses the frame's origin lookup. */
function cachedNoteVerticalProjection(
  receiver: Pick<TimelineNoteDrawingReceiver, "cache" | "viewport">,
  lineIndex: number,
  height: number,
): (beat: number) => number {
  const projection = noteProjectionFor(receiver, lineIndex, height);
  return (beat) =>
    projection.project(
      receiver.cache.tempoSeconds(receiver.viewport.tempo, beat, projection.factor),
    );
}

/** Paint one note for both the normal and multi-line timelines. */
export function drawNote(
  this: TimelineNoteDrawingReceiver,
  context: CanvasRenderingContext2D,
  options: NotePaintOptions,
): void {
  const { note, horizontal, vertical, endVertical, noteWidth, height } = options;
  const { palette } = options;
  const noteType = Number(note.type);
  const isHold = noteType === 2;
  const alpha =
    timelineNoteAlpha(note) * (this.appearance.noteOpacity ?? 1) * (options.opacityMultiplier ?? 1);
  const shear = isHold ? 0 : (options.shear ?? 0);
  const rotation = isHold ? 0 : (options.rotation ?? 0);
  context.globalAlpha = alpha;
  const selected = options.selected === true;
  const remoteSelected = !selected && options.remoteSelected === true;
  const selectionTint = selected
    ? selectionHighlightColor(palette)
    : remoteSelected
      ? remoteSelectionHighlightColor(palette)
      : null;
  const solidColor = selected
    ? sourceOverColor(noteColor(palette, noteType), palette.selectionHighlightStroke)
    : remoteSelected
      ? sourceOverColor(noteColor(palette, noteType), palette.remoteSelectionHighlight)
      : noteColor(palette, noteType);
  context.fillStyle = solidColor;
  const tint = selectionTint ?? note.tint ?? note.color;
  const noteColorStyle = tint
    ? { mode: selected || remoteSelected ? ("selected" as const) : ("tint" as const), color: tint }
    : undefined;
  const batched = isHold
    ? this.noteBatch.addHold(
        this.appearance.skin,
        false,
        horizontal,
        vertical,
        horizontal,
        endVertical,
        noteWidth,
        true,
        alpha,
        noteColorStyle,
        undefined,
        1,
        true,
        this.appearance.skin?.holdCompact === true,
        this.appearance.skin?.holdRepeat === true,
      )
    : this.noteBatch.addHead(
        this.appearance.skin,
        noteType,
        false,
        horizontal,
        vertical,
        noteWidth,
        rotation,
        shear,
        alpha,
        noteColorStyle,
      );
  let textured = batched;
  if (!textured) {
    if (isHold) {
      textured =
        this.appearance.skin?.hold(
          context,
          horizontal,
          vertical,
          endVertical,
          noteWidth,
          false,
          true,
          noteColorStyle,
          undefined,
          1,
          true,
          this.appearance.skin?.holdCompact === true,
          this.appearance.skin?.holdRepeat === true,
        ) ?? false;
    } else if (shear !== 0 || rotation !== 0) {
      context.save();
      context.translate(horizontal, vertical);
      context.rotate(rotation);
      context.transform(1, 0, shear, 1, 0, 0);
      textured =
        this.appearance.skin?.head(context, noteType, 0, 0, noteWidth, false, noteColorStyle) ??
        false;
      context.restore();
    } else {
      textured =
        this.appearance.skin?.head(
          context,
          noteType,
          horizontal,
          vertical,
          noteWidth,
          false,
          noteColorStyle,
        ) ?? false;
    }
  }
  if (!textured && !this.appearance.skin && isHold) {
    textured = this.noteSolidBatch.addHold(
      horizontal,
      vertical,
      endVertical,
      noteWidth,
      height,
      alpha,
      solidColor,
    );
    if (!textured) {
      // The procedural shape is reserved for a timeline with no skin renderer.
      // A present skin must finish loading or fail visibly rather than silently
      // replacing its artwork with a different visual language.
      context.globalAlpha = alpha * 0.45;
      const top = Math.max(-10, endVertical);
      context.fillRect(
        horizontal - noteWidth / 2,
        top,
        noteWidth,
        Math.min(height + 20, vertical - top),
      );
      context.globalAlpha = alpha;
      context.fillRect(horizontal - noteWidth / 2, endVertical - 3, noteWidth, 6);
    }
  }
  if (!textured && !this.appearance.skin) {
    if (!isHold) {
      textured = this.noteSolidBatch.addHead(
        horizontal,
        vertical,
        noteWidth,
        rotation,
        shear,
        alpha,
        solidColor,
      );
    }
    if (!textured && !isHold && (shear !== 0 || rotation !== 0)) {
      context.save();
      context.translate(horizontal, vertical);
      context.rotate(rotation);
      context.transform(1, 0, shear, 1, 0, 0);
      context.fillRect(-noteWidth / 2, -4, noteWidth, 8);
      context.restore();
    } else if (!textured && !isHold) {
      context.fillRect(horizontal - noteWidth / 2, vertical - 4, noteWidth, 8);
    }
  }
  context.globalAlpha = 1;
}

/** Draws clipboard notes on every target panel at the current paste target. */
function drawClipboardGhostNotes(
  this: TimelineNoteDrawingReceiver,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const session = this.getSession();
  const targetLine = this.gestures.cursorLineIndex ?? session.lineIndex;
  const projection = projectClipboardGhost(this, targetLine);
  if (!projection?.notes.length) {
    return;
  }
  // Multi-line editing paints one panel per selected line, so the ghost follows
  // every line the paste targets instead of only the panel under the pointer.
  // The projection already dropped the lines this view cannot show; a single
  // field still paints only the active line.
  const multiArea = session.notesMode !== "single";
  const palette = this.cache.palette() ?? readCanvasPalette();
  const panels = new Map<
    number,
    { factor: number; project: (seconds: number) => number; panel: NotePanelProjection }
  >();
  const range: TimelineRenderRange = { start: 0, end: 0, invalid: false };
  context.save();
  try {
    context.filter = NOTE_GHOST_FILTER;
    for (let index = 0; index < projection.notes.length; index += 1) {
      if (!Object.hasOwn(projection.notes, index)) {
        continue;
      }
      const sourceNote = projection.notes[index];
      if (!sourceNote || typeof sourceNote !== "object" || !Number.isFinite(sourceNote.positionX)) {
        continue;
      }
      const lineIndex =
        projection.noteLines && Object.hasOwn(projection.noteLines, index)
          ? (projection.noteLines[index] ?? targetLine)
          : targetLine;
      if (!multiArea && lineIndex !== session.lineIndex) {
        continue;
      }
      let target = panels.get(lineIndex);
      if (!target) {
        target = {
          ...noteProjectionFor(this, lineIndex, height),
          panel: this.viewport.notePanelProjectionForLine(width, lineIndex),
        };
        panels.set(lineIndex, target);
      }
      const note = checkedNote(sourceNote);
      if (!timelineNoteRenderRangeInto(note, this.viewport.gridCount, range)) {
        continue;
      }
      const isHold = Number(note.type) === 2;
      const vertical = target.project(
        this.cache.tempoSeconds(this.viewport.tempo, range.start, target.factor),
      );
      const endVertical = isHold
        ? target.project(this.cache.tempoSeconds(this.viewport.tempo, range.end, target.factor))
        : vertical;
      const noteWidth = this.viewport.noteWidth(note);
      const renderedHorizontal = target.panel.clamp(
        target.panel.horizontal(note.positionX),
        noteWidth,
      );
      if (
        renderedHorizontal == null ||
        Math.max(vertical, endVertical) < 0 ||
        Math.min(vertical, endVertical) > height
      ) {
        continue;
      }
      drawNote.call(this, context, {
        palette,
        note,
        horizontal: renderedHorizontal,
        vertical,
        endVertical,
        noteWidth,
        height,
        opacityMultiplier: this.appearance.clipboardGhostOpacity,
      });
      if (isHold && range.invalid) {
        context.globalAlpha = this.appearance.clipboardGhostOpacity ?? 1;
        drawEventOverlapFilter(
          context,
          {
            x: renderedHorizontal - noteWidth / 2,
            y: Math.min(vertical, endVertical),
            width: noteWidth,
            height: Math.max(2, Math.abs(endVertical - vertical)),
          },
          palette,
        );
        context.globalAlpha = 1;
      }
    }
  } finally {
    context.restore();
  }
}

/** Draw the note field for the current mode: grid, notes, ghosts, and multi-line chrome. */
export function draw(this: TimelineNoteDrawingReceiver, playBeat: number): void {
  const session = this.getSession();
  this.cache.setNoteChangeHints(session.lastNoteChangeHints);
  const palette = this.cache.palette() ?? readCanvasPalette();
  const measurement = measureCanvas(this.notesCanvas);
  const width = measurement.width;
  const height = measurement.height;
  const noteBatchActive = this.noteBatch.begin(width, height, this.appearance.skin);
  const solidBatchActive = this.noteSolidBatch.begin(width, height);
  const { context } = prepareCanvas(
    this.notesCanvas,
    true,
    measurement,
    noteBatchActive || solidBatchActive ? undefined : fallbackCanvasPixelRatio(),
  );
  drawProposalBeatBands(this, context, width, height, "notes", palette.proposalHighlight);
  const cueCanvas = prepareCanvas(this.notesCue, true, measurement, fallbackCanvasPixelRatio());
  this.viewport.syncMultiLineChrome("notes", width);
  // The note backdrop is anchored to the live viewport, so repaint it with the
  // frame rather than keeping a translated bitmap.
  const backdrop = prepareCanvas(this.notesBackdrop, true, undefined, fallbackCanvasPixelRatio());
  const multiNotes = session.notesMode !== "single";
  const multiplePanels = multiNotes && this.viewport.panelCount("notes") > 1;
  if (session.multiLineActive && this.viewport.panelCount("notes") > 1) {
    const panelWidth = this.viewport.panelWidth(width, "notes");
    const gap = this.viewport.panelGap(width, "notes");
    const offset = this.viewport.multiLineViewportOffset(width, "notes");
    context.fillStyle = palette.surface;
    for (let panel = 0; panel < this.viewport.panelCount("notes") - 1; panel++) {
      context.fillRect(panel * (panelWidth + gap) + panelWidth - offset, 0, gap, height);
    }
  }
  if (multiplePanels) {
    if (
      this.notesGridBatch.beginRetained(width, height, gridBatchKey(this, width, height, "notes"))
    ) {
      this.drawMultiLineGrid(backdrop.context, width, height, playBeat, "notes", BACKGROUND_GRID);
      this.notesGridBatch.finish();
    }
  } else {
    if (
      this.notesGridBatch.beginRetained(width, height, gridBatchKey(this, width, height, "notes"))
    ) {
      this.grid(backdrop.context, width, height, playBeat, BACKGROUND_GRID, "notes");
      this.notesGridBatch.finish();
    }
  }
  drawNoteLanes(this, backdrop.context, width, height);
  if (this.getSession().multiLineActive && this.getSession().multiLineMode === "notes") {
    this.drawMultiLineNotes(context, width, height);
  }
  this.drawCurveGhost(context);
  drawClipboardGhostNotes.call(this, context, width, height);
  // Only the single-line pass paints here; the multi-line panels paint above.
  if (!multiNotes) {
    // Resolving the visible notes also refreshes this line's index, which the
    // prepared render data and paint-order query below read.
    const hidden = this.getPreviewSession?.() ? undefined : this.hiddenNotes;
    const visibleEntries = this.visible().filter((entry) => !hidden?.has(entry.item));
    const { factor: noteFactor, project: verticalProjection } = noteProjectionFor(
      this,
      session.lineIndex,
      height,
    );
    const [bottomBeat, topBeat] = this.viewport.noteBeatRangeForLine(
      session.lineIndex,
      height,
      "notes",
    );
    const panelProjection = this.viewport.notePanelProjectionForLine(width, session.lineIndex);
    const noteSource =
      this.cache.noteIndex(session.lineIndex)?.notes ?? checkedNotes(session.notes);
    const cachedNoteData = this.cache.noteRenderDataSet(
      noteSource,
      this.viewport.tempo,
      noteFactor,
      this.viewport.gridCount,
    );
    const overlapRanks = this.cache.noteOverlapRanks(noteSource, this.appearance.overlapThreshold);
    const overlapSelectionSuppressed = this.gestures.overlapMenuOpen;
    const skewCurve = noteSkewCurve(session.line);
    const range = { start: 0, end: 0, invalid: false };
    const draggingSelection = ["move", "startTime", "endTime"].includes(
      this.gestures.drag?.kind ?? "",
    );
    const entries = draggingSelection
      ? new Map<number, { item: TimelineNote; index: number }>(
          visibleEntries.map((entry) => [entry.index, entry] as const),
        )
      : undefined;
    if (draggingSelection && entries) {
      for (const index of session.selection) {
        if (!Object.hasOwn(session.notes, index)) {
          continue;
        }
        const selectedNote = session.notes[index];
        if (!selectedNote || typeof selectedNote !== "object") {
          continue;
        }
        entries.set(index, { item: checkedNote(selectedNote), index });
      }
    }
    const paintEntries = entries
      ? [...entries.values()].sort(
          (left, right) =>
            notePaintLayer(Number(left.item.type)) - notePaintLayer(Number(right.item.type)),
        )
      : this.cache.paintOrderedNotes(session.lineIndex, bottomBeat, topBeat);
    const visiblePaintEntries = hidden
      ? paintEntries.filter((entry) => entry && !hidden.has(entry.item))
      : paintEntries;
    const hasRemoteSelection = this.remoteSelectedNoteIds.size > 0;
    // One options object per pass: `drawNote` reads every field synchronously,
    // so reusing it keeps a dense line from allocating one object per note.
    let paintOptions: NotePaintOptions | undefined;
    // Holds paint before the note heads so a Hold body never covers one.
    for (const entry of visiblePaintEntries) {
      if (!entry?.item) {
        continue;
      }
      const selected = session.selection.has(entry.index);
      // The hover check only decides the highlight while the overlap picker is open.
      const highlightSelected = overlapSelectionSuppressed
        ? this.gestures.isNoteOverlapHovered(session.lineIndex, entry.index)
        : selected;
      const remoteSelected =
        !highlightSelected &&
        !overlapSelectionSuppressed &&
        hasRemoteSelection &&
        entry.item.id !== undefined &&
        this.remoteSelectedNoteIds.has(entry.item.id);
      const note = selected ? this.movedNote(entry.item) : entry.item;
      const prepared = selected
        ? undefined
        : Object.hasOwn(cachedNoteData, entry.index)
          ? cachedNoteData[entry.index]
          : undefined;
      if (prepared && (!Number.isFinite(prepared.start) || !Number.isFinite(prepared.end))) {
        continue;
      }
      // The cache already dropped unrenderable notes; a selection transform or
      // uncached slot must re-project and verify renderability before drawing.
      if (!prepared && !timelineNoteRenderRangeInto(note, this.viewport.gridCount, range)) {
        continue;
      }
      const isHold = Number(note.type) === 2;
      const startBeat = prepared?.start ?? range.start;
      const endBeat = isHold ? (prepared?.end ?? range.end) : startBeat;
      const startSeconds =
        prepared?.startSeconds ??
        this.cache.tempoSeconds(this.viewport.tempo, startBeat, noteFactor);
      const endSeconds = isHold
        ? (prepared?.endSeconds ??
          this.cache.tempoSeconds(this.viewport.tempo, endBeat, noteFactor))
        : startSeconds;
      const horizontal = panelProjection.horizontal(note.positionX);
      const vertical = verticalProjection(startSeconds);
      const endVertical = isHold ? verticalProjection(endSeconds) : vertical;
      const noteWidth =
        68 * this.viewport.renderNoteScale * Math.min(3, Math.max(0.2, note.size ?? 1));
      const renderedHorizontal = panelProjection.clamp(horizontal, noteWidth);
      if (renderedHorizontal == null) {
        continue;
      }
      paintOptions ??= {
        palette,
        note,
        horizontal: 0,
        vertical: 0,
        endVertical: 0,
        noteWidth: 0,
        height,
      };
      paintOptions.palette = palette;
      paintOptions.note = note;
      paintOptions.horizontal = renderedHorizontal;
      paintOptions.vertical = vertical;
      paintOptions.endVertical = endVertical;
      paintOptions.noteWidth = noteWidth;
      paintOptions.height = height;
      paintOptions.selected = highlightSelected;
      paintOptions.remoteSelected = remoteSelected;
      paintOptions.shear = !isHold && skewCurve ? noteSkewShear(noteSkewAtHit(skewCurve, note)) : 0;
      paintOptions.rotation = noteOverlapRotation(overlapRanks.get(entry.index));
      drawNote.call(this, context, paintOptions);
      if (isHold && (prepared?.invalid ?? range.invalid)) {
        drawEventOverlapFilter(
          context,
          {
            x: renderedHorizontal - noteWidth / 2,
            y: Math.min(vertical, endVertical),
            width: noteWidth,
            height: Math.max(2, Math.abs(endVertical - vertical)),
          },
          palette,
        );
      }
    }
  }
  if (this.gestures.pendingHold && this.gestures.cursor) {
    const lineIndex = this.gestures.pendingHold.lineIndex ?? this.getSession().lineIndex;
    // The second click may land before the first; the committed Hold always
    // orders its anchors, so the preview must swap them the same way or its
    // head and tail caps would flip on commit.
    const anchor = beatValue(this.gestures.pendingHold.beat);
    const cursorBeat = this.viewport.snappedBeat(this.gestures.cursor.y);
    const startBeat = Math.min(anchor, cursorBeat);
    const endBeat = Math.max(anchor, cursorBeat);
    const projection = cachedNoteVerticalProjection(this, lineIndex, height);
    const panelProjection = this.viewport.notePanelProjectionForLine(width, lineIndex);
    const head = projection(startBeat);
    const tail = projection(endBeat);
    const pendingHorizontal = panelProjection.horizontal(this.gestures.pendingHold.positionX);
    const noteWidth = 68 * this.viewport.renderNoteScale;
    const holdAlpha = 0.65;
    context.globalAlpha = holdAlpha;
    // Keep the pending Hold on the same coordinate path as the committed note;
    // the batch's packed coordinates must not be compared with a Canvas 2D ghost.
    let rendered = this.noteBatch.addHold(
      this.appearance.skin,
      false,
      pendingHorizontal,
      head,
      pendingHorizontal,
      tail,
      noteWidth,
      true,
      holdAlpha,
      undefined,
      undefined,
      1,
      true,
      this.appearance.skin?.holdCompact === true,
      this.appearance.skin?.holdRepeat === true,
    );
    if (!rendered) {
      rendered =
        this.appearance.skin?.hold(
          context,
          pendingHorizontal,
          head,
          tail,
          noteWidth,
          false,
          true,
          undefined,
          undefined,
          1,
          true,
          this.appearance.skin?.holdCompact === true,
          this.appearance.skin?.holdRepeat === true,
        ) ?? false;
    }
    if (!rendered && !this.appearance.skin) {
      context.fillRect(pendingHorizontal - 20, Math.min(head, tail), 40, Math.abs(tail - head));
    }
    context.globalAlpha = 1;
  } else if (this.gestures.cursor && this.gestures.tool) {
    const lineIndex =
      this.gestures.cursorLineIndex ??
      this.viewport.lineIndexAt(this.gestures.cursor.x, width, "notes");
    const positionX = this.viewport.notePositionAt(this.gestures.cursor.x, lineIndex);
    context.fillStyle = noteColor(palette, this.gestures.tool);
    context.globalAlpha = 0.53;
    const projection = cachedNoteVerticalProjection(this, lineIndex, height);
    const panelProjection = this.viewport.notePanelProjectionForLine(width, lineIndex);
    const vertical = projection(this.viewport.snappedBeat(this.gestures.cursor.y));
    context.fillRect(panelProjection.horizontal(positionX) - 24, vertical - 3, 48, 6);
    context.globalAlpha = 1;
  }
  context.globalAlpha = 1;
  if (typeof this.gestures.scaleAxis === "number" && Number.isFinite(this.gestures.scaleAxis)) {
    context.save();
    try {
      context.strokeStyle = palette.bottomValue;
      context.lineWidth = 2;
      context.setLineDash([8, 5]);
      const lines =
        session.multiLineActive && session.multiLineMode === "notes"
          ? session.targetLineIndices
          : [this.gestures.scaleAxisLine ?? session.lineIndex];
      if (Array.isArray(lines)) {
        for (let index = 0; index < lines.length; index += 1) {
          if (!Object.hasOwn(lines, index)) {
            continue;
          }
          const lineIndex = lines[index];
          if (typeof lineIndex !== "number" || !Number.isInteger(lineIndex)) {
            continue;
          }
          const horizontal = this.viewport.noteHorizontal(this.gestures.scaleAxis, lineIndex);
          context.beginPath();
          context.moveTo(horizontal, 0);
          context.lineTo(horizontal, height);
          context.stroke();
        }
      }
    } finally {
      context.restore();
    }
  }
  if (multiplePanels) {
    this.drawMultiLinePanelLabels(context, width, height, "notes");
  }
  this.noteBatch.finish();
  this.noteSolidBatch.finish();
  // Paint the edge cue after note batches so it remains visible above every
  // note layer while staying clipped to the current note's vertical span.
  if (canDrawNoteTimelineCues(this, width, height)) {
    drawNoteTimelineCues(this, cueCanvas.context, palette, width, height, noteProjectionFor);
  }
  if (!(session.multiLineActive && session.multiLineMode === "notes")) {
    this.drawEvents(playBeat);
  }
  this.drawBeatRuler();
}

/** Paint only the moving playhead; note/event geometry remains untouched. */
export function drawPlayhead(this: TimelinePlayheadDrawingReceiver, playBeat: number): void {
  const session = this.getSession();
  const draw = (canvas: HTMLCanvasElement, area: "notes" | "events"): void => {
    const { context, width, height } = prepareCanvas(canvas);
    const multiplePanels =
      session.multiLineActive &&
      session.multiLineMode === area &&
      this.viewport.panelCount(area) > 1;
    const playheadBatch = area === "notes" ? this.notesPlayheadBatch : this.eventsPlayheadBatch;
    playheadBatch.begin(width, height);
    if (multiplePanels) {
      this.drawMultiLineGrid(context, width, height, playBeat, area, PLAYHEAD_GRID);
    } else {
      this.grid(context, width, height, playBeat, PLAYHEAD_GRID, area);
    }
    playheadBatch.finish();
  };
  draw(this.notesPlayhead, "notes");
  draw(this.eventsPlayhead, "events");
}

/** Draw every visible note into its multi-line panel. */
export function drawMultiLineNotes(
  this: TimelineNoteDrawingReceiver,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const session = this.getSession();
  const palette = this.cache.palette() ?? readCanvasPalette();
  const scratch = multiLineNoteScratchFor(this);
  const lineLabelCuller = scratch.lineLabelCuller;
  lineLabelCuller.clear();
  const range = scratch.range;
  const lineIndices = session.targetLineIndices;
  const overlapSelectionSuppressed = this.gestures.overlapMenuOpen;
  const multiplePanels = this.viewport.panelCount("notes") > 1;
  // Merged notes share the active line's time axis. Compute this projection
  // once instead of repeating the same tempo/viewport work for every line.
  const mergedBeatRange =
    session.notesMode === "multi_merged"
      ? this.viewport.noteBeatRangeForLine(session.lineIndex, height, "notes")
      : null;
  const mergedLineCandidates = mergedBeatRange
    ? this.cache.noteLinesInBeatRange(
        session.chart,
        mergedBeatRange[0],
        mergedBeatRange[1],
        session.contentRevision,
      )
    : null;
  let mergedLineIndices = lineIndices;
  let mergedCandidatesFiltered = false;
  if (mergedLineCandidates && mergedLineCandidates.indices.length < lineIndices.length) {
    let selected = targetLineSets.get(lineIndices);
    if (!selected) {
      const selectedSet = new Set<number>();
      if (Array.isArray(lineIndices)) {
        for (let index = 0; index < lineIndices.length; index += 1) {
          if (!Object.hasOwn(lineIndices, index)) {
            continue;
          }
          const candidate = lineIndices[index];
          if (typeof candidate === "number" && Number.isInteger(candidate)) {
            selectedSet.add(candidate);
          }
        }
      }
      selected = selectedSet;
      targetLineSets.set(lineIndices, selected);
    }
    scratch.mergedLineIndices.length = 0;
    for (const lineIndex of mergedLineCandidates.indices) {
      if (selected.has(lineIndex)) {
        scratch.mergedLineIndices.push(lineIndex);
      }
    }
    mergedLineIndices = scratch.mergedLineIndices;
    mergedCandidatesFiltered = true;
  }
  const [firstPanel, lastPanel] = this.viewport.visiblePanelRange(width, "notes");
  const startPanel = multiplePanels ? firstPanel : 0;
  const endPanel = multiplePanels
    ? Math.min(lastPanel, lineIndices.length - 1)
    : mergedLineIndices.length - 1;
  const beatRangesByFactor = new Map<number, [number, number]>();
  const hasRemoteSelection = this.remoteSelectedNoteIds.size > 0;
  // `drawNote` consumes every field synchronously, so one options object can
  // serve every panel and note in this pass.
  let paintOptions: NotePaintOptions | undefined;
  const sourceLineIndices = multiplePanels ? lineIndices : mergedLineIndices;
  const lineList = session.chart.judgeLineList;
  context.save();
  try {
    for (let panel = startPanel; panel <= endPanel; panel++) {
      if (!Object.hasOwn(sourceLineIndices, panel)) {
        continue;
      }
      const lineIndex = sourceLineIndices[panel];
      if (lineIndex === undefined) {
        continue;
      }
      const line =
        Array.isArray(lineList) && Object.hasOwn(lineList, lineIndex)
          ? lineList[lineIndex]
          : undefined;
      const selectedSet = selectedNoteIndices(session, lineIndex);
      const draggingLine = this.gestures.drag?.lineIndex === lineIndex && !this.gestures.preview;
      const dragCandidates = draggingLine ? selectedSet : undefined;
      let lineBeatRange = mergedBeatRange;
      if (!lineBeatRange) {
        const factor = this.viewport.noteFactorForLine(lineIndex);
        const cachedRange = beatRangesByFactor.get(factor);
        if (cachedRange) {
          lineBeatRange = cachedRange;
        } else {
          lineBeatRange = this.viewport.noteBeatRangeForLine(lineIndex, height, "notes");
          beatRangesByFactor.set(factor, lineBeatRange);
        }
      }
      const [bottomBeat, topBeat] = lineBeatRange;
      if (
        mergedLineCandidates &&
        !mergedCandidatesFiltered &&
        mergedLineCandidates.marks[lineIndex] !== mergedLineCandidates.generation
      ) {
        continue;
      }
      const rawNotes = Array.isArray(line?.notes) ? line.notes : [];
      this.cache.refreshNotes(lineIndex, rawNotes);
      const noteIndex = this.cache.noteIndex(lineIndex);
      if (
        !noteIndex ||
        (!this.cache.hasNotesInBeatRange(lineIndex, bottomBeat, topBeat) && !dragCandidates?.size)
      ) {
        continue;
      }
      const lineOpacity = multiLineLineOpacity(
        lineIndex,
        session.lineIndex,
        this.appearance.multiLineNonCurrentOpacity,
      );
      const skewCurve = noteSkewCurve(line);
      const overlapRanks = this.cache.noteOverlapRanks(
        noteIndex.notes,
        this.appearance.overlapThreshold,
      );
      const { factor: noteFactor, project: verticalProjection } = noteProjectionFor(
        this,
        lineIndex,
        height,
      );
      const cachedNoteData = this.cache.noteRenderDataSet(
        noteIndex.notes,
        this.viewport.tempo,
        noteFactor,
        this.viewport.gridCount,
      );
      const panelProjection = this.viewport.notePanelProjectionForLine(width, lineIndex);
      // Paint layer first so Holds stay beneath note heads; author order keeps
      // the original index order inside one layer.
      const hidden = this.getPreviewSession?.() ? undefined : this.hiddenNotes;
      const entries = this.cache.paintOrderedNotes(lineIndex, bottomBeat, topBeat, dragCandidates);
      for (const entry of hidden
        ? entries.filter((candidate) => candidate && !hidden.has(candidate.item))
        : entries) {
        if (!entry?.item) {
          continue;
        }
        const { index, item: sourceNote } = entry;
        const selected = selectedSet.has(index);
        const moved = selected && draggingLine;
        const note = moved ? this.movedNote(sourceNote) : sourceNote;
        const prepared = moved
          ? undefined
          : Object.hasOwn(cachedNoteData, index)
            ? cachedNoteData[index]
            : undefined;
        if (prepared && (!Number.isFinite(prepared.start) || !Number.isFinite(prepared.end))) {
          continue;
        }
        if (!prepared && !timelineNoteRenderRangeInto(note, this.viewport.gridCount, range)) {
          continue;
        }
        const isHold = Number(note.type) === 2;
        const beat = prepared?.start ?? range.start;
        const endBeat = isHold ? (prepared?.end ?? range.end) : beat;
        if (Math.max(beat, endBeat) < bottomBeat || Math.min(beat, endBeat) > topBeat) {
          continue;
        }
        const horizontal = panelProjection.horizontal(note.positionX);
        const noteWidth = this.viewport.noteWidth(note);
        const rendered = panelProjection.clamp(horizontal, noteWidth);
        if (rendered == null) {
          continue;
        }
        const startSeconds =
          prepared?.startSeconds ?? this.cache.tempoSeconds(this.viewport.tempo, beat, noteFactor);
        const endSeconds = isHold
          ? (prepared?.endSeconds ??
            this.cache.tempoSeconds(this.viewport.tempo, endBeat, noteFactor))
          : startSeconds;
        const vertical = verticalProjection(startSeconds);
        const endVertical = isHold ? verticalProjection(endSeconds) : vertical;
        // The hover check only decides the highlight while the overlap picker is open.
        const highlightSelected = overlapSelectionSuppressed
          ? this.gestures.isNoteOverlapHovered(lineIndex, index)
          : selected;
        const remoteSelected =
          !highlightSelected &&
          !overlapSelectionSuppressed &&
          hasRemoteSelection &&
          note.id !== undefined &&
          this.remoteSelectedNoteIds.has(note.id);
        paintOptions ??= {
          palette,
          note,
          horizontal: 0,
          vertical: 0,
          endVertical: 0,
          noteWidth: 0,
          height,
        };
        paintOptions.palette = palette;
        paintOptions.note = note;
        paintOptions.horizontal = rendered;
        paintOptions.vertical = vertical;
        paintOptions.endVertical = endVertical;
        paintOptions.noteWidth = noteWidth;
        paintOptions.height = height;
        paintOptions.selected = highlightSelected;
        paintOptions.remoteSelected = remoteSelected;
        paintOptions.opacityMultiplier = lineOpacity;
        paintOptions.shear =
          !isHold && skewCurve ? noteSkewShear(noteSkewAtHit(skewCurve, note)) : 0;
        paintOptions.rotation = noteOverlapRotation(overlapRanks.get(index));
        drawNote.call(this, context, paintOptions);
        if (isHold && (prepared?.invalid ?? range.invalid)) {
          drawEventOverlapFilter(
            context,
            {
              x: rendered - noteWidth / 2,
              y: Math.min(vertical, endVertical),
              width: noteWidth,
              height: Math.max(2, Math.abs(endVertical - vertical)),
            },
            palette,
          );
        }
        if (
          session.notesMode === "multi_merged" &&
          this.appearance.multiLineNoteLineNumbers &&
          session.targetLineIndices.length > 1 &&
          lineLabelCuller.tryPlace(
            { x: rendered, y: vertical },
            { horizontalGap: 14, verticalGap: 18, force: selected },
          )
        ) {
          context.fillStyle = palette.bottomValue;
          context.font = canvasFont("body");
          context.textAlign = "center";
          context.fillText(String(lineIndex), rendered, vertical + 18);
          context.textAlign = "left";
        }
      }
    }
  } finally {
    context.restore();
  }
}
