/**
 * Warns the human the first time AI is refused because a room is open.
 *
 * AI is not a room member: the runtime refuses every run while a room is
 * active. This guard turns the first refusal into one bottom-left notice so the
 * person understands why their AI client stopped; later attempts stay quiet
 * until the room closes, then the warning is armed again for the next room.
 */
import { collaborationActive } from "../../core/collaboration/ui.ts";
import { subscribeCodeCellRuntimeEvents } from "../../core/codecell/runtimeEvents.ts";
import { t, type MessageKey } from "../../i18n/index.ts";

/** Read-only room state seam used by the guard and its tests. */
export interface AiRoomGuardRoom {
  get(): boolean;
  subscribe(listener: () => void): () => void;
}

/** Injected seams for the guard; production uses the shared room state and toast. */
export interface AiRoomGuardOptions {
  readonly active?: AiRoomGuardRoom;
  /** Shows one notice; the application entry point passes the shared toast host. */
  readonly toast: (message: string, level?: string) => void;
  readonly translate?: (key: MessageKey) => string;
}

let installed = false;

/**
 * Install the one-shot room refusal warning; returns a disposer.
 *
 * A second install while the first is live is a no-op, so the application entry
 * point can call this unconditionally.
 */
export function installAiRoomGuard(options: AiRoomGuardOptions): () => void {
  if (installed) {
    return () => {};
  }
  installed = true;
  const active = options.active ?? collaborationActive;
  const toast = options.toast;
  const translate = options.translate ?? t;
  let warned = false;
  const stopEvents = subscribeCodeCellRuntimeEvents((event) => {
    if (event.type !== "roomBlocked" || warned) {
      return;
    }
    warned = true;
    toast(translate("editorPanels.aiActivity.roomBlocked"), "warning");
  });
  const stopRoom = active.subscribe(() => {
    if (!active.get()) {
      warned = false;
    }
  });
  return () => {
    stopEvents();
    stopRoom();
    installed = false;
  };
}
