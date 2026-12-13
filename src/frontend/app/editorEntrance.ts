/**
 * Publishes when the editor workspace has finished taking the screen.
 *
 * The window frame owns the workspace node and the theme entrance that plays on
 * it; the loading card is a sibling of that frame, so it cannot read the
 * animation itself. It waits for this value instead: a load is not done until
 * the editor behind the card has finished appearing.
 */
import { createValue } from "../../core/state/values.ts";

const settled = createValue<boolean>({ initial: false });

/** Whether the workspace is on screen and its entrance has finished. */
export const editorEntranceSettled = settled.get;
/** Subscribes to the settled state; returns the unsubscribe. */
export const subscribeToEditorEntrance = settled.subscribe;
/** Publishes the settled state; the window frame owns when it flips. */
export function setEditorEntranceSettled(value: boolean): void {
  settled.set(value);
}
