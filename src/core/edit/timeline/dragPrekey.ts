/**
 * RPE's drag prekey: holding Z edits a Hold by its painted region or trims a
 * selected event or Hold edge instead of starting a plain move or selection.
 *
 * A primary press on a Hold follows the region under the pointer: head and
 * tail trim their edges, while body moves the whole Hold. With one Hold
 * selected, a primary press outside every Hold moves its head to the pointer
 * row, and the secondary button trims a Hold tail from any region or from
 * anywhere in the field. A single selected event can still be trimmed from
 * anywhere in its field. The keyboard dispatcher owns the held-key set, and
 * timeline interaction reads it at pointer-down so the modifier is sampled
 * once per gesture.
 */
import { heldShortcutKeys } from "../../shortcuts/inputKeys.ts";
import { normalizeShortcutKey } from "../../shortcuts/keys.ts";
import type { SelectedNoteEntry } from "../session/session.ts";
import type { HoldPart } from "./hitTest.ts";

/** Plain Z movement actions that wait for key-up so they can yield to a drag. */
export const Z_DEFERRED_MOVE_ACTIONS = new Set(["selection.nudge.left", "playback.step.previous"]);

/** Whether a plain Z movement must be deferred until key-up. */
export function deferPlainZMovement(
  action: string,
  event: {
    readonly key: string;
    readonly ctrlKey?: boolean;
    readonly altKey?: boolean;
    readonly shiftKey?: boolean;
    readonly metaKey?: boolean;
  },
): boolean {
  return (
    Z_DEFERRED_MOVE_ACTIONS.has(action) &&
    normalizeShortcutKey(event.key) === "Z" &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey
  );
}

/** Whether the drag prekey is held for the pointer gesture starting now. */
export function dragPrekeyHeld(): boolean {
  return heldShortcutKeys().has("Z");
}

/** The single selected Hold a Z drag may trim from any pointer position. */
export function selectedHoldTarget(
  entries: readonly SelectedNoteEntry[],
): SelectedNoteEntry | null {
  return entries.length === 1 && entries[0].note.type === 2 ? entries[0] : null;
}

/** The drag a Z press starts on a Hold or from the single selected Hold. */
export interface PrekeyHoldDrag {
  readonly kind: "startTime" | "move" | "endTime";
  readonly prekey: boolean;
  /** True when a press outside every Hold trims the single selected Hold. */
  readonly fromAnywhere: boolean;
}

/** Pointer facts that decide whether an edge gesture owns a press before a sweep. */
export interface DragPrekeyClaim {
  /** The timeline field that received the pointer press. */
  readonly area: "notes" | "events";
  /** The pointer button ordinal: primary 0, secondary 2. */
  readonly button: number;
  readonly ctrlKey: boolean;
  /** Whether the Z drag prekey is held. */
  readonly prekey: boolean;
  /** A Hold is under the pointer. */
  readonly holdHit: boolean;
  /** An event bar is under the pointer. */
  readonly eventHit: boolean;
  /** One Hold is selected on the active notes field and no placement is pending. */
  readonly singleSelectedHold: boolean;
  /** One event is selected and no event placement is pending. */
  readonly singleSelectedEvent: boolean;
}

/**
 * Whether a Z/Ctrl edge gesture owns this press before a timeline sweep.
 *
 * The workspace sweep router runs before the canvases. A primary Z press or a
 * secondary Z/Ctrl press on a Hold or event bar must reach the edge drag, and
 * Z with one object selected owns the whole field. Unmodified presses and
 * prekey presses without a selected or hit object keep their sweep behavior.
 */
export function dragPrekeyClaimsPress(input: DragPrekeyClaim): boolean {
  if (input.button !== 0 && input.button !== 2) {
    return false;
  }
  const hit = input.area === "notes" ? input.holdHit : input.eventHit;
  const singleSelected =
    input.area === "notes" ? input.singleSelectedHold : input.singleSelectedEvent;
  if (input.button === 0) {
    return input.prekey && (hit || singleSelected);
  }
  return (input.prekey && (hit || singleSelected)) || (input.ctrlKey && hit);
}

/**
 * Resolve the Hold drag a Z press starts.
 *
 * With the primary button, a press on a Hold region trims its head or tail,
 * or moves the whole Hold from the body; a press outside every Hold with one
 * Hold selected moves its head to the pointer row. The secondary button
 * trims the tail from any Hold region, and a press outside every Hold still
 * trims the single selected Hold's tail. Other presses yield null.
 */
export function prekeyHoldDrag(
  onHold: boolean,
  part: HoldPart | null,
  button: number,
  singleSelectedHold: boolean,
): PrekeyHoldDrag | null {
  if (button !== 0 && button !== 2) {
    return null;
  }
  if (button === 2) {
    if (!onHold && !singleSelectedHold) {
      return null;
    }
    return { kind: "endTime", prekey: true, fromAnywhere: !onHold };
  }
  if (onHold) {
    if (part === "body") {
      return { kind: "move", prekey: false, fromAnywhere: false };
    }
    if (part === "tail") {
      return { kind: "endTime", prekey: true, fromAnywhere: false };
    }
    return { kind: "startTime", prekey: true, fromAnywhere: false };
  }
  if (!singleSelectedHold) {
    return null;
  }
  return {
    kind: "startTime",
    prekey: true,
    fromAnywhere: true,
  };
}
