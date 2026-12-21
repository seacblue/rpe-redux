/**
 * RPE's drag prekey: holding Z edits a Hold by its painted region or trims a
 * selected event or Hold edge instead of starting a plain move or selection.
 *
 * A primary press on a Hold follows the region under the pointer: head and
 * tail trim their edges, while body moves the whole Hold. The secondary
 * button trims a Hold tail from any region or, with one Hold selected, from
 * anywhere in the field. With one Hold selected, a primary press before it
 * still moves its head to the pointer row; a primary press on the Hold needs
 * its painted region. A single selected event can still be trimmed from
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

/**
 * Resolve the Hold drag a Z press starts.
 *
 * With the primary button, a press on a painted Hold region trims its head or
 * tail, or moves the whole Hold from the body; a press before the single
 * selected Hold moves its head to the pointer row even outside the Hold. The
 * secondary button trims the tail from any Hold region, and a press outside
 * every Hold still trims the single selected Hold's tail. Other presses yield
 * null.
 */
export function prekeyHoldDrag(
  onHold: boolean,
  part: HoldPart | null,
  button: number,
  singleSelectedHold: boolean,
  beforeSelectedHold: boolean,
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
  if (onHold && part) {
    if (part === "body") {
      return { kind: "move", prekey: false, fromAnywhere: false };
    }
    return {
      kind: part === "tail" ? "endTime" : "startTime",
      prekey: true,
      fromAnywhere: false,
    };
  }
  if (!singleSelectedHold || !beforeSelectedHold) {
    return null;
  }
  return {
    kind: "startTime",
    prekey: true,
    fromAnywhere: true,
  };
}
