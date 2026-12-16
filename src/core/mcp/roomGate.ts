/**
 * Refuses AI-assisted editing while a collaboration room is open.
 *
 * The room is a human-to-human surface: every member has their own cursor,
 * selection, and undo authority. An AI call would act as a silent extra editor
 * and could race a member's lease, so the gate refuses edits instead of
 * broadcasting the AI as another room member.
 */
import { collaborationActive } from "../collaboration/ui.ts";

/** Shared refusal message for every AI action attempted inside a room. */
export const AI_ROOM_BLOCKED_MESSAGE =
  "AI-assisted editing is disabled while a collaboration room is open";

/** True while a room is open locally or a guest is waiting for approval. */
export function aiRoomBlocked(): boolean {
  try {
    return collaborationActive.get() === true;
  } catch {
    // An unreadable room state must fail closed rather than allow a silent write.
    return true;
  }
}
