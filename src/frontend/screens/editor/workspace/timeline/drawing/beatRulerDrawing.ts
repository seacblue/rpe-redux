/**
 * Paints the beat numbers into the external left ruler of the visible timeline.
 *
 * The ruler is a single overlay gap outside the editing fields. When notes and
 * events are both visible, only the event field owns the left ruler so the note
 * field never grows a second set of beat numbers between the two fields.
 */
import {
  fallbackCanvasPixelRatio,
  measureCanvas,
  measureElementRect,
  prepareCanvas,
} from "../../../canvas/canvas2d.ts";
import { readCanvasPalette } from "../../../canvas/palette.ts";
import { canvasFont } from "../../../canvas/text.ts";
import type { TimelineArea } from "../../../../../../core/edit/timeline/types.ts";
import type { TimelineBeatRulerReceiver } from "./timelineReceiver.ts";

const BEAT_RULER_LABEL_GAP = 4;
const BEAT_RULER_LABEL_CLEARANCE = 16;
const BEAT_RULER_FONT_ROLE = "caption";

/**
 * Pick the field whose left ruler is displayed.
 *
 * The event field owns the shared ruler when both fields are visible, which
 * suppresses the note field's external beat numbers in the split layout.
 */
export function beatRulerArea(notesVisible: boolean, eventsVisible: boolean): TimelineArea | null {
  if (eventsVisible) {
    return "events";
  }
  return notesVisible ? "notes" : null;
}

/** Draw the visible field's beat numbers just outside its left edge. */
export function drawBeatRuler(this: TimelineBeatRulerReceiver): void {
  const area = beatRulerArea(this.notesCanvas.clientWidth > 0, this.eventsCanvas.clientWidth > 0);
  const ruler = this.beatRuler;
  const measurement = measureCanvas(ruler);
  const { context, width, height } = prepareCanvas(
    ruler,
    true,
    measurement,
    fallbackCanvasPixelRatio(),
  );
  if (!area || width <= 0 || height <= 0) {
    return;
  }
  const field = area === "events" ? this.eventsCanvas : this.notesCanvas;
  const fieldHeight = field.clientHeight;
  if (fieldHeight <= 0) {
    return;
  }
  const fieldRect = measureElementRect(field);
  const rulerRect = measureElementRect(ruler);
  const anchorX = fieldRect.left - rulerRect.left - BEAT_RULER_LABEL_GAP;
  const top = fieldRect.top - rulerRect.top;
  const session = this.getSession();
  const lineIndex = session.lineIndex;
  const factor = this.viewport.factorForLine(lineIndex);
  const tempo = this.viewport.tempo;
  const originSeconds = this.cache.tempoSeconds(tempo, this.viewport.origin, factor);
  const scale = this.viewport.scaleForArea(area);
  if (!Number.isFinite(scale) || scale <= 0) {
    return;
  }
  const secondsAt = (vertical: number) =>
    originSeconds + (fieldHeight - this.viewport.judgementOffset - vertical) / scale;
  const beatAt = (vertical: number) => tempo.beat(secondsAt(vertical));
  const division = this.viewport.division;
  const first = Math.max(0, Math.floor(beatAt(fieldHeight) * division));
  const last = Math.ceil(beatAt(0) * division);
  const localBeatHeight = Math.abs(
    this.viewport.verticalForLine(this.viewport.origin + 1, lineIndex, fieldHeight, area) -
      this.viewport.verticalForLine(this.viewport.origin, lineIndex, fieldHeight, area),
  );
  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    !Number.isFinite(localBeatHeight) ||
    localBeatHeight <= 0
  ) {
    return;
  }
  // Keep the ruler readable at every zoom: labels stay on major beats and skip
  // additional major beats when the vertical rhythm would crowd the caption.
  const minimumTickStride = Math.max(
    1,
    Math.ceil((BEAT_RULER_LABEL_CLEARANCE * division) / localBeatHeight),
  );
  const labelStride = Math.max(division, Math.ceil(minimumTickStride / division) * division);
  const firstLabelTick = Math.ceil(first / division) * division;
  const palette = this.cache.palette() ?? readCanvasPalette();
  context.save();
  try {
    context.font = canvasFont(BEAT_RULER_FONT_ROLE);
    context.fillStyle = palette.foreground;
    context.textAlign = "right";
    context.textBaseline = "alphabetic";
    context.globalAlpha = 1;
    for (let tick = firstLabelTick; tick <= last; tick += labelStride) {
      const beat = tick / division;
      const vertical = this.viewport.verticalForLine(beat, lineIndex, fieldHeight, area);
      if (vertical >= 0 && vertical <= fieldHeight) {
        context.fillText(String(beat), anchorX, top + vertical - 4);
      }
    }
  } finally {
    context.restore();
  }
}
