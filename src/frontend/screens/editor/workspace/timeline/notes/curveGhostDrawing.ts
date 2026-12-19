/**
 * Draws the dashed preview path and real-skin note previews for a pending
 * note-curve gesture.
 *
 * The ghost comes from the gesture state and projection from the viewport; the
 * active note skin supplies the Hold bodies and heads, while a missing skin
 * falls back to the shared translucent geometry. Curve commit rules remain in
 * core.
 */
import { readTimelineBeatValue } from "../../../../../../core/edit/timeline/model.ts";
import { noteColor, readCanvasPalette } from "../../../canvas/palette.ts";
import { NOTE_GHOST_FILTER } from "../../../canvas/noteGhostVisual.ts";
import { notePaintLayer } from "../../../canvas/noteSpriteGroups.ts";
import type { TimelineCurveGhostReceiver } from "../drawing/timelineReceiver.ts";
import type { TimelineNote } from "../../../../../../core/edit/timeline/types.ts";

interface GhostNoteSnapshot {
  readonly note: TimelineNote;
  readonly noteType: number;
  readonly positionX: number;
  readonly startBeat: number;
  readonly endBeat: number;
}

/** Draw the dashed path and skin note previews for a pending note curve. */
export function drawCurveGhost(
  this: TimelineCurveGhostReceiver,
  context: CanvasRenderingContext2D,
): void {
  const ghost = (() => {
    try {
      return this.gestures.curveGhost?.() ?? [];
    } catch {
      return [];
    }
  })();
  const renderableGhost: GhostNoteSnapshot[] = [];
  if (Array.isArray(ghost)) {
    for (let index = 0; index < ghost.length; index += 1) {
      if (!Object.hasOwn(ghost, index)) {
        continue;
      }
      const note = ghost[index];
      if (!note || typeof note !== "object") {
        continue;
      }
      const positionX = note.positionX;
      if (!Number.isFinite(positionX)) {
        continue;
      }
      const startBeat = readTimelineBeatValue(note.startTime);
      if (startBeat === null) {
        continue;
      }
      const noteType = Number(note.type);
      let endBeat = startBeat;
      if (noteType === 2) {
        const parsedEnd = readTimelineBeatValue(note.endTime);
        if (parsedEnd === null || parsedEnd < startBeat) {
          continue;
        }
        endBeat = parsedEnd;
      }
      renderableGhost.push({ note, noteType, positionX, startBeat, endBeat });
    }
  }
  if (!renderableGhost.length) {
    return;
  }

  const palette = this.cache.palette() ?? readCanvasPalette();
  const skin = this.appearance.skin;
  const fallbackFill = noteColor(palette, renderableGhost[0].noteType);
  context.save();
  try {
    context.globalAlpha = 0.5;
    context.filter = NOTE_GHOST_FILTER;
    context.strokeStyle = palette.bottomValue;
    context.fillStyle = fallbackFill;
    context.lineWidth = 2.5;

    // Draw real skin notes first; the dashed path stays on top of their bodies.
    // Holds paint before heads so a ghost Hold body never covers a ghost head;
    // the copy keeps the dashed path in the authored curve order.
    const paintOrder = [...renderableGhost].sort(
      (left, right) => notePaintLayer(left.noteType) - notePaintLayer(right.noteType),
    );
    for (const entry of paintOrder) {
      if (entry.note.existing) {
        continue;
      }
      const horizontal = this.viewport.noteHorizontal(entry.positionX);
      const width = this.viewport.noteWidth(entry.note);
      const renderedHorizontal = this.viewport.clampNoteHorizontal(horizontal, width);
      if (renderedHorizontal == null) {
        continue;
      }
      const startVertical = this.viewport.vertical(entry.startBeat);
      let drawn = false;
      if (entry.noteType === 2) {
        drawn =
          this.noteBatch?.addHold(
            skin,
            false,
            renderedHorizontal,
            startVertical,
            renderedHorizontal,
            this.viewport.vertical(entry.endBeat),
            width,
            true,
            0.5,
            undefined,
            undefined,
            1,
            true,
            skin?.holdCompact === true,
            skin?.holdRepeat === true,
          ) ?? false;
      } else {
        drawn =
          this.noteBatch?.addHead(
            skin,
            entry.noteType,
            false,
            renderedHorizontal,
            startVertical,
            width,
            0,
            0,
            0.5,
            undefined,
          ) ?? false;
      }
      if (!drawn && skin) {
        try {
          drawn =
            entry.noteType === 2
              ? skin.hold(
                  context,
                  renderedHorizontal,
                  startVertical,
                  this.viewport.vertical(entry.endBeat),
                  width,
                  false,
                  true,
                  undefined,
                  undefined,
                  1,
                  true,
                  skin.holdCompact,
                  skin.holdRepeat,
                )
              : skin.head(context, entry.noteType, renderedHorizontal, startVertical, width, false);
        } catch {
          drawn = false;
        }
      }
      if (!drawn) {
        drawFallbackGhost(context, entry, renderedHorizontal, width, startVertical, this);
      }
    }

    context.globalAlpha = 0.5;
    context.setLineDash([6, 3]);
    context.beginPath();
    renderableGhost.forEach((entry, index) => {
      const horizontal = this.viewport.noteHorizontal(entry.positionX);
      const vertical = this.viewport.vertical(entry.startBeat);
      if (index === 0) {
        context.moveTo(horizontal, vertical);
      } else {
        context.lineTo(horizontal, vertical);
      }
    });
    context.stroke();
  } finally {
    context.restore();
  }
}

/** Transparent geometry for a chart or skin with no drawable note texture. */
function drawFallbackGhost(
  context: CanvasRenderingContext2D,
  entry: GhostNoteSnapshot,
  horizontal: number,
  width: number,
  startVertical: number,
  receiver: TimelineCurveGhostReceiver,
): void {
  if (entry.noteType === 2) {
    const endVertical = receiver.viewport.vertical(entry.endBeat);
    const top = Math.min(startVertical, endVertical);
    const height = Math.abs(endVertical - startVertical);
    context.globalAlpha = 0.24;
    if (height > 0) {
      context.fillRect(horizontal - width / 2, top, width, height);
    }
    context.globalAlpha = 0.5;
    // The real Hold skin puts the head at the start anchor.
    context.fillRect(horizontal - width / 2, startVertical - 3, width, 6);
    context.strokeRect(horizontal - width / 2 - 2, startVertical - 5, width + 4, 10);
    return;
  }
  context.fillRect(horizontal - width / 2, startVertical - 5, width, 10);
  context.strokeRect(horizontal - width / 2 - 2, startVertical - 7, width + 4, 14);
}
