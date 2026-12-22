/**
 * Draws judge lines and their notes into the preview canvas, including hold
 * bodies and line textures. Scene state is read through the preview frame; this
 * module owns painting and pass selection, not chart evaluation.
 */
/* eslint-disable max-lines -- line, hold, and note passes share one draw order and scratch state. */
import { DEFAULT_LINE_HEIGHT, DEFAULT_LINE_WIDTH, previewNoteWidth } from "../scene/constants.ts";
import { noteSkewShear } from "../../../canvas/noteGeometry.ts";
import { textureInViewport } from "./textureVisibility.ts";
import { clamp01 } from "../../../../../../core/utils/numbers.ts";
import { sourceOverColor } from "../../../../../../core/utils/colors.ts";
import {
  noteColor,
  readCanvasPalette,
  selectionHighlightColor,
  type CanvasPalette,
} from "../../../canvas/palette.ts";
import { noteIsAbove } from "../../../../../../core/global/chart/noteDirection.ts";
import { drawLine, drawLineLyrics } from "./previewGuides.ts";
import { preparedLineCache, type PreparedPreviewLine } from "./preparedLineCache.ts";
import { passesForSampling } from "./previewPassOrder.ts";
import type { JudgeLine, JudgeLineNote } from "../../../../../../core/global/chart/chart.ts";
import { noiseLineSettings } from "../../../../../../core/global/chart/noise/noiseLine.ts";
import type {
  NoteEntry,
  NoteState,
  SampledLineState,
} from "../../../../../../core/global/chart/runtime/scene.ts";
import type {
  PreviewFrame,
  PreviewHitArea,
  PreviewLineFrame,
  PreviewNoteSelection,
  PreviewOverlapHighlight,
  PreviewTextureSurface,
} from "../scene/previewTypes.ts";
import type { NoteBatch } from "../../../canvas/noteBatch.ts";
import type { NoteTextureTable } from "../../../canvas/noteBatch.ts";
import type { NoteColor } from "../../../canvas/noteSpriteGroups.ts";
import { noteRenderLayer } from "../../../../../../core/global/chart/shader/renderLayers.ts";
import {
  runtimeShaders,
  type RuntimeShaderMaskBinding,
} from "../../../../../../core/edit/preview/runtimeShaders.ts";

/** Screen-space quad of a judge line, including its texture size and rotated corners. */
function lineGeometry(
  surface: PreviewLineSurface,
  line: JudgeLine,
  state: { x: number; y: number; rotation: number; scaleX: number; scaleY: number },
  centerX: number,
  centerY: number,
  scale: number,
  scaleX = scale,
  scaleY = scale,
): { width: number; height: number; corners: readonly { x: number; y: number }[] } {
  const defaultLine = !line.Texture || line.Texture === "line.png";
  const descriptor = !defaultLine ? surface.images?.describe?.(line.Texture ?? "") : null;
  const baseWidth = defaultLine
    ? DEFAULT_LINE_WIDTH * scale
    : (descriptor?.naturalWidth ?? descriptor?.width ?? 0) * scale;
  const baseHeight = defaultLine
    ? DEFAULT_LINE_HEIGHT * surface.lineScale * scale
    : (descriptor?.naturalHeight ?? descriptor?.height ?? 0) * scale;
  const anchor = defaultLine ? [0.5, 0.5] : (line.anchor ?? [0.5, 0.5]);
  const left = -baseWidth * anchor[0];
  const top = -baseHeight * (1 - anchor[1]);
  const localCorners = [
    { x: left, y: top },
    { x: left + baseWidth, y: top },
    { x: left + baseWidth, y: top + baseHeight },
    { x: left, y: top + baseHeight },
  ];
  const angle = (state.rotation * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return {
    width: baseWidth,
    height: baseHeight,
    corners: localCorners.map((point) => {
      const scaledX = point.x * state.scaleX;
      const scaledY = point.y * state.scaleY;
      return {
        x: centerX + state.x * scaleX + scaledX * cosine - scaledY * sine,
        y: centerY - state.y * scaleY + scaledX * sine + scaledY * cosine,
      };
    }),
  };
}

/** One draw step of a frame: a judge line, or the notes and holds above them. */
export type RenderPass =
  { kind: "line"; index: number; depth: number } | { kind: "hold" | "note"; depth: number };

/**
 * Whether every judge line can be painted by the shared default-texture batch.
 *
 * Only the texture decides it: a line carrying `line.png` draws the same quad
 * the batch handles, while a custom image needs its own sprite. Lyric subtitles
 * (`textEvents`) are painted by their own pass and say nothing about how the
 * line is drawn, so they must not be part of this answer — the batch is the only
 * renderer the shader path keeps visible, so routing one lined chart to the
 * Canvas copy makes every judge line disappear behind the shader layer.
 */
export function lineBatchable(lines: readonly JudgeLine[]): boolean {
  return lines.every((line) => !line.Texture || line.Texture === "line.png");
}

/** Returns whether a pass needs the Canvas transform around its paint call. */
export function lineCanvasTransformNeeded(
  kind: RenderPass["kind"],
  drawnByBatch: boolean,
  batchActive: boolean,
  hasLyrics: boolean,
): boolean {
  return kind === "line" ? !drawnByBatch || hasLyrics : !batchActive;
}

/**
 * Depth-sorted draw order: judge lines by `zOrder`, then Holds, then note heads.
 *
 * The Hold pass runs before the note pass so the Canvas fallback paints Holds
 * beneath Tap/Drag/Flick heads; the GPU batch enforces the same order through
 * `notePaintLayer`.
 */
export function linePasses(lines: readonly JudgeLine[], order: readonly number[]): RenderPass[] {
  const passes: RenderPass[] = order.map((index) => ({
    kind: "line",
    index,
    depth: lines[index].zOrder ?? 0,
  }));
  passes.push({ kind: "hold", depth: 999 }, { kind: "note", depth: 1000 });
  return passes.sort((left, right) => left.depth - right.depth);
}

/**
 * Resolve the authored note colour used by preview painting.
 *
 * Selection is deliberately absent from this contract: selection changes
 * editor state, but it must not recolour a skin texture and expose its alpha
 * edge as a border.
 */
export function previewNoteTint(
  note: Pick<JudgeLineNote, "color"> & { tint?: unknown },
): number[] | undefined {
  return Array.isArray(note.tint) ? note.tint : Array.isArray(note.color) ? note.color : undefined;
}

/** Return whether one preview note belongs to the editor's current selection. */
export function isPreviewNoteSelected(
  selectedNotes: PreviewNoteSelection,
  lineIndex: number,
  noteIndex: number,
): boolean {
  return selectedNotes.get(lineIndex)?.has(noteIndex) === true;
}

/** State read by line/note drawing and hit areas written during the frame. */
export interface PreviewLineSurface extends PreviewTextureSurface {
  noteBatch: NoteBatch;
  /** Temporary RGBA semantic layer atlas populated alongside visible notes. */
  shaderMaskContext: CanvasRenderingContext2D | null;
  /** Temporary note-field atlas populated alongside visible notes. */
  shaderNoteFieldMaskContext: CanvasRenderingContext2D | null;
  /** Runtime note-field selectors resolved for the current paint. */
  runtimeNoteFieldBindings?: readonly RuntimeShaderMaskBinding[];
  /**
   * Note heads by `type * 2 + highlight`, refreshed by the owner when the paint begins.
   *
   * Reading the descriptor from this array is what keeps a dense pass from calling the
   * skin's `noteTexture` per note. An empty table means the batch is inactive, in which
   * case no note is submitted at all.
   */
  noteTextures: NoteTextureTable;
  /** Whether every painted judge line can use the shared line texture batch. */
  lineBatchable: boolean;
  /** Skip the CPU line pass when the retained static GPU line layer is valid. */
  skipStaticLinePass: boolean;
  /** Route world-static lines to the retained GPU layer while dynamic lines stream each frame. */
  retainStaticLineBatch: boolean;
  passes: RenderPass[];
  noteOpacity: number;
  selectedLines: readonly number[];
  /** Membership index for the current multi-line selection. */
  selectedLineSet: ReadonlySet<number>;
  selectedLineColor: readonly number[];
  /** Colour used for selected lines other than the current line. */
  multiSelectLineColor: readonly number[];
  selectedNotes: PreviewNoteSelection;
  /** Transient highlight driven by the overlap picker's hovered row. */
  overlapHighlight: PreviewOverlapHighlight | null;
  /** True while the overlap picker is open; ordinary selection paint is hidden. */
  overlapMenuOpen: boolean;
  highlight?: boolean;
  /** Isolate one judge line and its notes; see `Preview.soloLine`. */
  soloLine?: number | null;
  /** Draw this line in `focusLineColor`; the curve preview uses it for the edited line. */
  focusLine?: number | null;
  focusLineColor?: readonly number[];
  scriptFocusLine?: number | null;
  /** Workspace sampler focus: only this line takes the selected-line colour. */
  samplingFocus?: { lineIndex: number; color: readonly number[] } | null;
  /** Workspace sampler opacity override for one judge line. */
  samplingAlpha?: { lineIndex: number; alpha: number } | null;
  simultaneous: Set<unknown> | null;
  noteSize: number;
  lineFrames: PreviewLineFrame[];
  noteHitAreas: PreviewHitArea[];
  collectGeometry: boolean;
}

/** Only rendered judge lines may contribute geometry to preview picking. */
export function isPreviewLineInteractable(
  line: Pick<JudgeLine, "attachUI"> | undefined,
  state: Pick<SampledLineState, "alpha" | "scaleX" | "scaleY">,
): boolean {
  return (
    line !== undefined &&
    !line.attachUI &&
    state.alpha > 0 &&
    state.scaleX !== 0 &&
    state.scaleY !== 0
  );
}

/** Alpha shared by a Hold body and its unskinned head in the canvas fallback. */
export function holdFallbackAlpha(positionAlpha: number, noteOpacity: number): number {
  return clamp01(positionAlpha) * noteOpacity;
}

interface PreviewNoteScreenGeometry {
  horizontal: number;
  headX: number;
  headY: number;
  tailX: number;
  tailY: number;
}

/** State needed to paint a mask with the same local transform as the note skin. */
interface PreviewNoteMaskPaint {
  horizontal: number;
  position: NoteState;
  noteWidth: number;
  scaleY: number;
  lineCenterX: number;
  lineCenterY: number;
  lineRotationRadians: number;
  skewShear: number;
  holdRotation: number;
  invertedCapRotation: number | null;
  holdCapScale: number;
  invertedHold: boolean;
  showHead: boolean;
  highlight: boolean;
  holdCompact: boolean;
  holdRepeat: boolean;
}

/** Paint a note shape while preserving the active skin texture's alpha. */
function paintPreviewMaskShape(
  context: CanvasRenderingContext2D,
  surface: PreviewLineSurface,
  entry: NoteEntry,
  color: NoteColor,
  fallbackColor: string,
  paint: PreviewNoteMaskPaint,
): void {
  context.save();
  context.globalCompositeOperation = "lighter";
  context.fillStyle = fallbackColor;
  context.strokeStyle = fallbackColor;
  context.translate(paint.lineCenterX, paint.lineCenterY);
  context.rotate(paint.lineRotationRadians);
  let drawnBySkin: boolean;
  if (entry.note.type === 2) {
    drawnBySkin =
      surface.skin?.hold(
        context,
        paint.horizontal,
        -paint.position.y * paint.scaleY,
        -paint.position.tail * paint.scaleY,
        paint.noteWidth,
        paint.highlight,
        paint.showHead,
        color,
        paint.invertedCapRotation ?? paint.holdRotation,
        paint.holdCapScale,
        !paint.invertedHold,
        paint.holdCompact,
        paint.holdRepeat,
      ) ?? false;
  } else {
    context.save();
    context.translate(paint.horizontal, -paint.position.y * paint.scaleY);
    context.transform(1, 0, paint.skewShear, 1, 0, 0);
    drawnBySkin =
      surface.skin?.head(context, entry.note.type, 0, 0, paint.noteWidth, paint.highlight, color) ??
      false;
    context.restore();
  }
  if (!drawnBySkin && entry.note.type === 2) {
    if (paint.invertedHold) {
      context.fillRect(
        paint.horizontal - paint.noteWidth / 2,
        -paint.position.tail * paint.scaleY - 2,
        paint.noteWidth,
        4,
      );
    } else {
      context.fillRect(
        paint.horizontal - paint.noteWidth / 2,
        -paint.position.tail * paint.scaleY,
        paint.noteWidth,
        (paint.position.tail - paint.position.y) * paint.scaleY,
      );
    }
    if (paint.showHead) {
      context.save();
      context.translate(paint.horizontal, -paint.position.y * paint.scaleY);
      context.transform(1, 0, paint.skewShear, 1, 0, 0);
      if (
        !surface.skin?.head(context, entry.note.type, 0, 0, paint.noteWidth, paint.highlight, color)
      ) {
        context.fillRect(-paint.noteWidth / 2, -2, paint.noteWidth, 4);
      }
      context.restore();
    }
  } else if (!drawnBySkin) {
    context.save();
    context.translate(paint.horizontal, -paint.position.y * paint.scaleY);
    context.transform(1, 0, paint.skewShear, 1, 0, 0);
    context.fillRect(-paint.noteWidth / 2, -2, paint.noteWidth, 4);
    context.restore();
  }
  context.restore();
}

/** Paint one note's semantic layer into the RGBA mask atlas. */
function paintPreviewNoteMask(
  context: CanvasRenderingContext2D,
  surface: PreviewLineSurface,
  entry: NoteEntry,
  paint: PreviewNoteMaskPaint,
): void {
  const layer = noteRenderLayer(entry.note.type);
  if (!layer) {
    return;
  }
  const channels =
    layer === "chart.note.hold"
      ? [255, 0, 0]
      : layer === "chart.note.drag"
        ? [0, 255, 0]
        : layer === "chart.note.tap"
          ? [0, 0, 255]
          : [0, 0, 0];
  paintPreviewMaskShape(
    context,
    surface,
    entry,
    { mode: "selected", color: channels },
    `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, 1)`,
    paint,
  );
}

/** Return an opaque RGBA fill for a note-field mask atlas pixel. */
export function previewNoteFieldMaskColor(channels: readonly number[]): string {
  return `rgba(${channels[0] ?? 0}, ${channels[1] ?? 0}, ${channels[2] ?? 0}, 1)`;
}

/** Paint runtime note fields matching the enabled pass selectors into the field atlas. */
function paintPreviewNoteFieldMask(
  context: CanvasRenderingContext2D,
  surface: PreviewLineSurface,
  entry: NoteEntry,
  paint: PreviewNoteMaskPaint,
): void {
  const noteId = typeof entry.note.id === "string" ? entry.note.id : "";
  const runtimeBindings = noteId
    ? (surface.runtimeNoteFieldBindings ?? []).filter(
        (binding) =>
          binding.atlas === "note-fields" &&
          binding.field !== undefined &&
          binding.value !== undefined &&
          runtimeShaders.noteFieldValue(binding.owner, noteId, binding.field) === binding.value,
      )
    : [];
  if (!runtimeBindings.length) {
    return;
  }
  const channels = [0, 0, 0, 0];
  for (const binding of runtimeBindings) {
    for (let channel = 0; channel < channels.length; channel += 1) {
      if ((binding?.selection[channel] ?? 0) > 0.001) {
        channels[channel] = 255;
      }
    }
  }
  paintPreviewMaskShape(
    context,
    surface,
    entry,
    { mode: "selected", color: channels.slice(0, 3) },
    previewNoteFieldMaskColor(channels),
    paint,
  );
}

/** Resolve the screen coordinates shared by note rendering, culling, and picking. */
function previewNoteScreenGeometry(
  target: PreviewNoteScreenGeometry,
  position: NoteState,
  state: Pick<SampledLineState, "x" | "y">,
  centerX: number,
  centerY: number,
  scaleX: number,
  scaleY: number,
  cosine: number,
  sine: number,
): PreviewNoteScreenGeometry {
  const horizontal = position.x * scaleX;
  // Apply the viewport mapping in the line's local axes before rotating. The
  // judge line is painted with that same local transform; scaling the rotated
  // coordinates instead (`S * R`) moves a note off a tilted line whenever the
  // frame is not square to the 1350×900 authoring box.
  const localX = position.x * scaleX;
  const localY = position.y * scaleY;
  const headX = centerX + state.x * scaleX + localX * cosine + localY * sine;
  const headY = centerY - state.y * scaleY + localX * sine - localY * cosine;
  const tail = Number.isFinite(position.tail) ? position.tail : position.y;
  const tailLocalY = tail * scaleY;
  target.horizontal = horizontal;
  target.headX = headX;
  target.headY = headY;
  target.tailX = centerX + state.x * scaleX + localX * cosine + tailLocalY * sine;
  target.tailY = centerY - state.y * scaleY + localX * sine - tailLocalY * cosine;
  return target;
}

/** Return whether a note segment can contribute pixels inside the preview viewport. */
function previewNoteInViewport(
  geometry: PreviewNoteScreenGeometry,
  noteWidth: number,
  viewport: PreviewFrame["viewport"],
): boolean {
  const screenPadding = Math.max(32, noteWidth * 2);
  const minScreenX = Math.min(geometry.headX, geometry.tailX);
  const maxScreenX = Math.max(geometry.headX, geometry.tailX);
  const minScreenY = Math.min(geometry.headY, geometry.tailY);
  const maxScreenY = Math.max(geometry.headY, geometry.tailY);
  return !(
    maxScreenX < viewport.left - screenPadding ||
    minScreenX > viewport.left + viewport.width + screenPadding ||
    maxScreenY < viewport.top - screenPadding ||
    minScreenY > viewport.top + viewport.height + screenPadding
  );
}

/** Return whether one preview note should use the gameplay highlight skin. */
export function shouldHighlightPreviewNote(surface: PreviewLineSurface, entry: NoteEntry): boolean {
  return surface.highlight !== false && (surface.simultaneous?.has(entry.note) ?? false);
}

/** Append the hit area using the same skin metrics as the visible note. */
function appendPreviewNoteHitArea(
  surface: PreviewLineSurface,
  lineIndex: number,
  entry: NoteEntry,
  geometry: PreviewNoteScreenGeometry,
  noteWidth: number,
  highlight: boolean,
  rotation: number,
  showHead: boolean,
  holdCapScale: number,
): void {
  const isHold = entry.note.type === 2;
  const holdHeadTexture = isHold ? surface.skin?.holdHeadTexture(highlight) : null;
  const texture = isHold ? holdHeadTexture : surface.skin?.noteTexture(entry.note.type, highlight);
  const noteHeight = texture
    ? (noteWidth * texture.bounds.height) / texture.bounds.width
    : Math.max(8, noteWidth * 0.25);
  const holdEndTexture = isHold ? surface.skin?.holdEndTexture(highlight) : null;
  const holdHeadLength = holdHeadTexture
    ? (noteWidth * holdHeadTexture.bounds.height * holdCapScale) / holdHeadTexture.bounds.width
    : 0;
  const holdTailLength = holdEndTexture
    ? (noteWidth * holdEndTexture.bounds.height * holdCapScale) / holdEndTexture.bounds.width
    : 0;
  surface.noteHitAreas.push({
    noteIndex: entry.noteIndex,
    lineIndex,
    kind: isHold ? "hold" : "note",
    x1: geometry.headX,
    y1: geometry.headY,
    x2: geometry.tailX,
    y2: geometry.tailY,
    radius: Math.max(12, noteWidth * 0.65),
    width: noteWidth,
    height: isHold ? undefined : noteHeight,
    headLength: isHold ? holdHeadLength : undefined,
    tailLength: isHold ? holdTailLength : undefined,
    showHead: isHold ? showHead : undefined,
    rotation,
  });
}

/**
 * One note's tint, written into caller-owned storage.
 *
 * The caller reuses `style.color` across every note in a frame, so a dense pass allocates
 * nothing per note. Both consumers copy the channels immediately: the batch writes them
 * into the instance buffer, and the Canvas fallback formats them into a fill string.
 */
interface TintTarget {
  mode: "selected" | "tint";
  color: number[];
}

/** Fill `target` with one note's tint, or return null when the note has none. */
function previewNoteTintInto(
  target: TintTarget,
  note: Pick<JudgeLineNote, "color"> & { tint?: unknown },
  selected: boolean,
  selectionTint: readonly number[] | null,
): TintTarget | null {
  const tint = selected ? selectionTint : previewNoteTint(note);
  if (!tint) {
    return null;
  }
  target.mode = selected ? "selected" : "tint";
  target.color[0] = tint[0] ?? 255;
  target.color[1] = tint[1] ?? 255;
  target.color[2] = tint[2] ?? 255;
  target.color[3] = tint[3] ?? 1;
  return target;
}

/**
 * Whether a Hold paints no body because its painted length is negative.
 *
 * A Hold keeps its authored head-before-tail order; the painted span turns
 * negative when the note speed or the line speed under it reverses direction.
 * The span is measured on the sampled note state, not on the authored floors:
 * an active Hold pins its head to the line, so only the remaining tail decides.
 * The line's above/below mirroring is divided out, because Phira tests the
 * local sign before it rotates the note. Phira skips the body in that case and
 * still paints both caps.
 */
function holdPaintsNoBody(position: NoteState, above: boolean): boolean {
  return (position.tail - position.y) * (above ? 1 : -1) < 0;
}

/** Submit one visible note to the batch, falling back to Canvas when needed. */
function drawPreviewNoteEntry(
  surface: PreviewLineSurface,
  context: CanvasRenderingContext2D,
  palette: CanvasPalette,
  lineIndex: number,
  selectedLine: number,
  entry: NoteEntry,
  position: NoteState,
  geometry: PreviewNoteScreenGeometry,
  noteWidth: number,
  scaleY: number,
  holdCapScale: number,
  rotation: number,
  lineRotation: number,
  lineCenterX: number,
  lineCenterY: number,
  lineRotationRadians: number,
  selected: boolean,
  highlight: boolean,
  tintTarget: TintTarget,
  selectionTint: readonly number[] | null,
): boolean {
  const isHold = entry.note.type === 2;
  const above = noteIsAbove(entry.note);
  const invertedHold = isHold && holdPaintsNoBody(position, above);
  // A negative span keeps the caps on the line's own axis, which is the same
  // local angle an ordinary Hold on this line uses. Passing the absolute line
  // angle here would rotate them twice inside the already-rotated context.
  const invertedCapRotation = invertedHold ? (above ? Math.PI : 0) : null;
  const holdRotation = rotation + (above ? Math.PI : 0);
  const showHead = position.showHead || (isHold && surface.skin?.holdKeepHead === true);
  const holdCompact = isHold && surface.skin?.holdCompact === true;
  const holdRepeat = isHold && surface.skin?.holdRepeat === true;
  if (surface.collectGeometry) {
    appendPreviewNoteHitArea(
      surface,
      lineIndex,
      entry,
      geometry,
      noteWidth,
      highlight,
      lineRotation,
      showHead,
      holdCapScale,
    );
  }
  const noteOpacity = lineIndex === selectedLine ? 1 : clamp01(surface.noteOpacity);
  const noteColorStyle = previewNoteTintInto(tintTarget, entry.note, selected, selectionTint);
  const noteAlpha = holdFallbackAlpha(position.alpha, noteOpacity);
  const skewShear = noteSkewShear(position.skew);
  const maskPaint: PreviewNoteMaskPaint = {
    horizontal: geometry.horizontal,
    position,
    noteWidth,
    scaleY,
    lineCenterX,
    lineCenterY,
    lineRotationRadians,
    skewShear,
    holdRotation,
    invertedCapRotation,
    holdCapScale,
    invertedHold,
    showHead,
    highlight,
    holdCompact,
    holdRepeat,
  };
  if (surface.shaderMaskContext) {
    paintPreviewNoteMask(surface.shaderMaskContext, surface, entry, maskPaint);
  }
  if (surface.shaderNoteFieldMaskContext) {
    paintPreviewNoteFieldMask(surface.shaderNoteFieldMaskContext, surface, entry, maskPaint);
  }
  const batchAdded = isHold
    ? surface.noteBatch.addHold(
        surface.skin ?? null,
        highlight,
        geometry.headX,
        geometry.headY,
        geometry.tailX,
        geometry.tailY,
        noteWidth,
        showHead,
        noteAlpha,
        noteColorStyle,
        holdRotation,
        holdCapScale,
        !invertedHold,
        holdCompact,
        holdRepeat,
      )
    : surface.noteBatch.addHeadSlotted(
        surface.noteTextures,
        entry.note.type,
        highlight,
        geometry.headX,
        geometry.headY,
        noteWidth,
        rotation,
        skewShear,
        noteAlpha,
        noteColorStyle,
      );
  if (batchAdded) {
    return false;
  }
  // A batch-active note pass is in screen space; restore the line transform
  // only for this fallback note so Canvas keeps the legacy geometry contract.
  const restoreBatchTransform = surface.noteBatch.isActive();
  if (restoreBatchTransform) {
    context.save();
    context.translate(lineCenterX, lineCenterY);
    context.rotate(lineRotationRadians);
  }
  paintPreviewNoteFallback(
    surface,
    context,
    palette,
    entry.note.type,
    position,
    noteWidth,
    geometry.horizontal,
    scaleY,
    selected,
    highlight,
    noteAlpha,
    noteColorStyle,
    skewShear,
    holdRotation,
    holdCapScale,
    invertedHold,
    invertedCapRotation,
    holdCompact,
    holdRepeat,
  );
  if (restoreBatchTransform) {
    context.restore();
  }
  return true;
}

/**
 * Paint one preview note into the 2D fallback.
 *
 * The fallback mirrors the batched skin geometry so a missing WebGL texture
 * does not change note placement, tint, or hold orientation.
 */
function paintPreviewNoteFallback(
  surface: PreviewLineSurface,
  context: CanvasRenderingContext2D,
  palette: CanvasPalette,
  noteType: number,
  position: NoteState,
  noteWidth: number,
  horizontal: number,
  scaleY: number,
  selected: boolean,
  highlight: boolean,
  alpha: number,
  noteColorStyle: TintTarget | null,
  skewShear: number,
  holdRotation: number,
  holdCapScale: number,
  invertedHold: boolean,
  invertedCapRotation: number | null,
  holdCompact: boolean,
  holdRepeat: boolean,
): void {
  const showHead = position.showHead || (noteType === 2 && surface.skin?.holdKeepHead === true);
  context.globalAlpha = alpha;
  const tint = noteColorStyle?.color;
  context.fillStyle = selected
    ? sourceOverColor(noteColor(palette, noteType), palette.selectionHighlightStroke)
    : Array.isArray(tint)
      ? `rgb(${tint.slice(0, 3).join(",")})`
      : noteColor(palette, noteType);
  let drawnHold = false;
  if (noteType === 2) {
    const axis = position.tail - position.y;
    // A negative painted length keeps the caps on the line's own axis; deriving
    // the angle from the reversed span would turn their UVs over.
    const holdAxisRotation =
      invertedCapRotation ?? (Math.abs(axis) < 1e-6 ? holdRotation : Math.atan2(0, -axis));
    drawnHold =
      surface.skin?.hold(
        context,
        horizontal,
        -position.y * scaleY,
        -position.tail * scaleY,
        noteWidth,
        highlight,
        showHead,
        noteColorStyle,
        holdAxisRotation,
        holdCapScale,
        !invertedHold,
        holdCompact,
        holdRepeat,
      ) ?? false;
  }
  if (noteType === 2 && !drawnHold) {
    if (invertedHold) {
      // Phira skips a Hold body whose longitudinal size is negative, so an
      // inverted Hold keeps only its head and tail caps.
      context.fillRect(horizontal - noteWidth / 2, -position.tail * scaleY - 2, noteWidth, 4);
    } else {
      context.fillRect(
        horizontal - noteWidth / 2,
        -position.tail * scaleY,
        noteWidth,
        (position.tail - position.y) * scaleY,
      );
    }
  }
  if (showHead && !drawnHold) {
    // Hold skins already isolate their own rotation. Only note heads need a
    // local transform, so do not pay for a save/restore on every hold body.
    context.save();
    context.globalAlpha = alpha;
    context.translate(horizontal, -position.y * scaleY);
    context.transform(1, 0, skewShear, 1, 0, 0);
    if (!surface.skin?.head(context, noteType, 0, 0, noteWidth, highlight, noteColorStyle)) {
      context.fillRect(-noteWidth / 2, -2, noteWidth, 4);
    }
    context.restore();
  }
}

/** Per-frame draw counts and elapsed time split between lines and notes. */
export interface PreviewLineDrawStats {
  lines: number;
  notes: number;
  holds: number;
  batchFallbacks: number;
  fallbackReasons: Record<string, number>;
  lineMs: number;
  noteMs: number;
}

/** Explain why a visible note had to use the Canvas path. */
function previewFallbackReason(surface: PreviewLineSurface): string {
  if (surface.noteBatch.isContextLost?.() === true) {
    return "context_lost";
  }
  if (!surface.skin) {
    return "missing_skin";
  }
  return surface.noteBatch.isActive() ? "texture_unavailable" : "batch_inactive";
}

/** Draws judge lines and notes in render order while collecting hit areas. */
export function drawLinePasses(
  surface: PreviewLineSurface,
  frame: PreviewFrame,
): PreviewLineDrawStats {
  const stats: PreviewLineDrawStats = {
    lines: 0,
    notes: 0,
    holds: 0,
    batchFallbacks: 0,
    fallbackReasons: {},
    lineMs: 0,
    noteMs: 0,
  };
  const palette = readCanvasPalette();
  const {
    context,
    chart,
    states,
    order,
    visibleNotes,
    visibleHolds,
    seconds,
    selectedLine,
    scale,
    scaleX,
    scaleY,
    viewport,
  } = frame;
  const { centerX, centerY } = frame;
  const lines = frame.scene.lines;
  const preparedCache = preparedLineCache(surface);
  const preparedLines = preparedCache.entries;
  const preparedGeneration = preparedCache.generation;
  const batchActive = surface.noteBatch.isActive();
  const lineBatch =
    batchActive && surface.lineBatchable ? (surface.skin?.lineTexture?.() ?? null) : null;
  /** Reused tint payload for batched judge lines; `addLine` copies it immediately. */
  const lineColorStyle: NoteColor = { mode: "tint", color: [255, 255, 255] };
  /** Prepare one line's shared transform once for every draw pass in this frame. */
  const prepareLine = (index: number): PreparedPreviewLine | null => {
    const state = states[index];
    const runtime = lines[index];
    if (!state || !runtime) {
      return null;
    }
    const cached = preparedLines[index];
    if (cached?.frame === preparedGeneration) {
      cached.selectedNotes = surface.selectedNotes.get(index);
      return cached;
    }
    const rotation = (state.rotation * Math.PI) / 180;
    const preparedCenterX = centerX + state.x * scaleX;
    const preparedCenterY = centerY - state.y * scaleY;
    // Reuse the derived trigonometry and scale factors whenever the projected
    // geometry is unchanged. A dynamic line may animate only alpha, colour, or
    // a track that does not affect this projection, so limiting this fast path
    // to `staticState` needlessly repeats cos/sin/hypot for those lines.
    if (
      cached &&
      cached.runtime === runtime &&
      cached.state === state &&
      cached.centerX === preparedCenterX &&
      cached.centerY === preparedCenterY &&
      cached.rotation === rotation &&
      cached.lineScaleX === state.scaleX &&
      cached.lineScaleY === state.scaleY
    ) {
      cached.frame = preparedGeneration;
      cached.selectedNotes = surface.selectedNotes.get(index);
      return cached;
    }
    const prepared = cached ?? {
      frame: 0,
      state,
      runtime,
      selectedNotes: undefined,
      centerX: 0,
      centerY: 0,
      rotation: 0,
      cosine: 1,
      sine: 0,
      holdCapScale: 1,
      lineScaleX: 1,
      lineScaleY: 1,
      isNoiseLine: false,
    };
    prepared.frame = preparedGeneration;
    prepared.state = state;
    prepared.runtime = runtime;
    prepared.selectedNotes = surface.selectedNotes.get(index);
    prepared.centerX = preparedCenterX;
    prepared.centerY = preparedCenterY;
    prepared.rotation = rotation;
    prepared.cosine = Math.cos(rotation);
    prepared.sine = Math.sin(rotation);
    // The preview can scale X and Y independently. A Hold cap runs along the
    // line's local Y axis, so scale its length by that axis instead of the
    // note's horizontal width scale; otherwise caps shorter than the note
    // spacing leave gaps on static lines.
    const localXScale = Math.hypot(prepared.cosine * scaleX, prepared.sine * scaleY);
    const localYScale = Math.hypot(prepared.sine * scaleX, prepared.cosine * scaleY);
    prepared.holdCapScale = localXScale > 0 ? localYScale / localXScale : 1;
    prepared.lineScaleX = state.scaleX;
    prepared.lineScaleY = state.scaleY;
    prepared.isNoiseLine = noiseLineSettings(runtime.line) !== null;
    preparedLines[index] = prepared;
    return prepared;
  };
  const noteState: NoteState = {
    x: 0,
    y: 0,
    tail: 0,
    size: 0,
    alpha: 0,
    skew: 0,
    showHead: false,
  };
  const noteGeometry: PreviewNoteScreenGeometry = {
    horizontal: 0,
    headX: 0,
    headY: 0,
    tailX: 0,
    tailY: 0,
  };
  // One tint holder for the whole pass: a dense frame would otherwise allocate a style
  // object and a colour array per visible note.
  const noteTint: TintTarget = { mode: "tint", color: [255, 255, 255, 1] };
  const selectionTint = selectionHighlightColor(palette);
  surface.noteHitAreas.length = 0;
  surface.lineFrames.length = 0;
  // A sampled line is lifted above the other judge lines so its focus colour
  // and opacity preview stay visible when lines overlap. Notes and holds keep
  // their own later passes.
  const passes = passesForSampling(surface.passes, surface.samplingFocus?.lineIndex);
  // One clock pair for the whole pass loop.
  //
  // Timing each pass separately cost 743 `performance.now()` pairs on a 741-line chart,
  // measured at ~114 ns per pair: 86 us of every frame. That is 1.2% of a 144 Hz budget
  // spent on a diagnostic, so the split is accumulated per pass kind from one outer
  // reading instead. The line and note totals stay meaningful; per-pass precision was only
  // ever used to attribute the same two buckets.
  const drawStarted = performance.now();
  for (const pass of passes) {
    if (
      pass.kind === "line" &&
      surface.skipStaticLinePass &&
      frame.scene.isWorldStateStatic(pass.index)
    ) {
      continue;
    }
    const singleLinePass = pass.kind === "line";
    const passOrder = singleLinePass ? order : (frame.scene.noteOrder ?? order);
    const passLength = singleLinePass ? 1 : passOrder.length;
    const passStarted = singleLinePass ? 0 : performance.now();
    for (let passIndex = 0; passIndex < passLength; passIndex++) {
      const index = singleLinePass ? pass.index : passOrder[passIndex];
      if (surface.soloLine != null && index !== surface.soloLine) {
        continue;
      }
      const prepared = prepareLine(index);
      if (!prepared) {
        // A line outside the sampled range has no state to draw.
        continue;
      }
      const { state, runtime } = prepared;
      const samplingAlpha =
        surface.samplingAlpha?.lineIndex === index ? surface.samplingAlpha.alpha : null;
      const paintedState = samplingAlpha === null ? state : { ...state, alpha: samplingAlpha };
      if (
        pass.kind === "line" &&
        !isPreviewLineInteractable(chart.judgeLineList?.[index], paintedState)
      ) {
        continue;
      }
      if (prepared.isNoiseLine) {
        continue;
      }
      if (
        pass.kind !== "line" &&
        ((pass.kind === "hold" ? visibleHolds[index] : visibleNotes[index])?.length ?? 0) === 0
      ) {
        continue;
      }
      if (pass.kind === "line" && !runtime.line.extended?.textEvents?.length) {
        const texture =
          runtime.line.Texture && runtime.line.Texture !== "line.png"
            ? (surface.images?.describe?.(runtime.line.Texture) ??
              surface.images?.images?.get(runtime.line.Texture))
            : {
                naturalWidth: DEFAULT_LINE_WIDTH,
                naturalHeight: DEFAULT_LINE_HEIGHT * surface.lineScale,
              };
        if (
          !texture ||
          (texture.naturalWidth &&
            !textureInViewport(
              texture,
              runtime.line,
              state,
              centerX,
              centerY,
              scale,
              scaleX,
              scaleY,
              viewport,
            ))
        ) {
          continue;
        }
      }
      const lineCenterX = prepared.centerX;
      const lineCenterY = prepared.centerY;
      const { rotation, cosine, sine } = prepared;
      let drawnByBatch = false;
      let effectiveLineColor: readonly number[] = state.color;
      const canvasLyrics =
        pass.kind === "line" && Boolean(runtime.line.extended?.textEvents?.length);
      if (pass.kind === "line") {
        stats.lines += 1;
        if (surface.collectGeometry) {
          const geometry = lineGeometry(
            surface,
            runtime.line,
            state,
            centerX,
            centerY,
            scale,
            scaleX,
            scaleY,
          );
          surface.lineFrames.push({
            lineIndex: index,
            x: prepared.centerX,
            y: prepared.centerY,
            rotation: state.rotation,
            scaleX: prepared.lineScaleX,
            scaleY: prepared.lineScaleY,
            ...geometry,
            texture: runtime.line.Texture ?? "line.png",
          });
        }
        const focused = surface.focusLine != null && index === surface.focusLine;
        const samplingFocus =
          surface.samplingFocus?.lineIndex === index ? surface.samplingFocus : null;
        // Sampling owns the only selected-line tint: another line already in a
        // multi-line selection keeps its normal paint while the sampler runs.
        const hoveredLine = surface.overlapHighlight?.line;
        const selected =
          surface.samplingFocus == null &&
          surface.selectedLineColor.length >= 3 &&
          (surface.overlapMenuOpen ? hoveredLine === index : surface.selectedLineSet.has(index));
        effectiveLineColor = focused
          ? (surface.focusLineColor ?? [255, 64, 64])
          : samplingFocus
            ? samplingFocus.color
            : surface.scriptFocusLine === index && surface.selectedLineColor.length >= 3
              ? surface.selectedLineColor
              : selected
                ? index === frame.selectedLine
                  ? surface.selectedLineColor
                  : surface.multiSelectLineColor.length >= 3
                    ? surface.multiSelectLineColor
                    : surface.selectedLineColor
                : state.color;
        if (lineBatch && !canvasLyrics && state.scaleX > 0 && state.scaleY > 0) {
          lineColorStyle.color[0] = effectiveLineColor[0] ?? 255;
          lineColorStyle.color[1] = effectiveLineColor[1] ?? 255;
          lineColorStyle.color[2] = effectiveLineColor[2] ?? 255;
          drawnByBatch = surface.noteBatch.addLine(
            lineBatch,
            lineCenterX,
            lineCenterY,
            DEFAULT_LINE_WIDTH * scale * state.scaleX,
            DEFAULT_LINE_HEIGHT * surface.lineScale * scale * state.scaleY,
            rotation,
            clamp01((samplingAlpha ?? state.alpha) / 255) * clamp01(effectiveLineColor[3] ?? 1),
            lineColorStyle,
            surface.retainStaticLineBatch && frame.scene.isWorldStateStatic?.(index) === true,
          );
        }
      }
      // NoteBatch receives screen-space coordinates. Canvas needs the line
      // transform for a fallback line and for lyrics beside a batched line.
      const usesCanvasLineTransform = lineCanvasTransformNeeded(
        pass.kind,
        drawnByBatch,
        batchActive,
        canvasLyrics,
      );
      if (usesCanvasLineTransform) {
        context.save();
        context.translate(lineCenterX, lineCenterY);
        context.rotate(rotation);
      }
      if (pass.kind === "line") {
        // A batch instance covers the line's skin quad but not its lyrics: a
        // lined judge line paints only its subtitle text on the Canvas pass, so
        // the text still has to run even when the quad came from the batch.
        if (!drawnByBatch || canvasLyrics) {
          const canvasState =
            samplingAlpha === null && effectiveLineColor === state.color
              ? state
              : {
                  ...paintedState,
                  color: [
                    effectiveLineColor[0] ?? 255,
                    effectiveLineColor[1] ?? 255,
                    effectiveLineColor[2] ?? 255,
                    effectiveLineColor[3] ?? 1,
                  ],
                };
          if (canvasLyrics) {
            drawLineLyrics(context, runtime.line, canvasState, scale);
          } else {
            drawLine(surface, context, runtime.line, canvasState, scale);
          }
        }
      } else {
        const isHoldPass = pass.kind === "hold";
        const entries = isHoldPass ? visibleHolds[index] : visibleNotes[index];
        for (const entry of entries ?? []) {
          // Every entry appears in one pass, so the shared object is consumed
          // immediately and can be reused for the next note.
          const position = runtime.noteState(entry, state, seconds, noteState);
          if (position.alpha <= 0 || position.size === 0) {
            continue;
          }
          if (isHoldPass) {
            stats.holds += 1;
          } else {
            stats.notes += 1;
          }
          const highlight = shouldHighlightPreviewNote(surface, entry);
          const highlightScale =
            highlight && surface.skin?.highlightWidthScale ? surface.skin.highlightWidthScale() : 1;
          const noteWidth =
            previewNoteWidth(surface.noteSize) * scaleX * position.size * highlightScale;
          const geometry = previewNoteScreenGeometry(
            noteGeometry,
            position,
            state,
            centerX,
            centerY,
            scaleX,
            scaleY,
            cosine,
            sine,
          );
          // Runtime visibility is a world-space broad phase. The screen-space
          // helper prevents dense charts from uploading notes that the preview
          // clip can never show.
          if (!previewNoteInViewport(geometry, noteWidth, viewport)) {
            continue;
          }
          const hoveredNote = surface.overlapHighlight?.note;
          const selected = surface.overlapMenuOpen
            ? hoveredNote !== undefined &&
              hoveredNote.lineIndex === index &&
              hoveredNote.noteIndex === entry.noteIndex
            : entry.noteIndex !== undefined &&
              prepared.selectedNotes?.has(entry.noteIndex) === true;
          if (
            drawPreviewNoteEntry(
              surface,
              context,
              palette,
              index,
              selectedLine,
              entry,
              position,
              geometry,
              noteWidth,
              scaleY,
              prepared.holdCapScale,
              rotation,
              state.rotation,
              lineCenterX,
              lineCenterY,
              rotation,
              selected,
              highlight,
              noteTint,
              selectionTint,
            )
          ) {
            stats.batchFallbacks += 1;
            const reason = previewFallbackReason(surface);
            stats.fallbackReasons[reason] = (stats.fallbackReasons[reason] ?? 0) + 1;
          }
        }
      }
      if (usesCanvasLineTransform) {
        context.restore();
      }
    }
    if (!singleLinePass) {
      stats.noteMs += performance.now() - passStarted;
    }
  }
  // The line passes ran between the outer reading and the note passes that followed them,
  // so subtracting the accounted note time leaves the line total.
  stats.lineMs = Math.max(0, performance.now() - drawStarted - stats.noteMs);
  return stats;
}
