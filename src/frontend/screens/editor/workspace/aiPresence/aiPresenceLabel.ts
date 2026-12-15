/**
 * Human-readable AI presence text.
 *
 * The overlay never prints a recipe name, tool name, or protocol method: the
 * label describes the chart families the AI is previewing or just edited, so a
 * collaborator can read it without knowing the AI tooling.
 */
import type { MessageKey } from "../../../../../i18n/index.ts";
import type {
  AiPresenceChangeKind,
  AiPresenceState,
} from "../../../../../core/edit/codecell/presence.ts";

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

const CHANGE_KEYS: Readonly<Record<AiPresenceChangeKind, MessageKey>> = Object.freeze({
  line: "editorPanels.aiPresence.change.line",
  lineGroup: "editorPanels.aiPresence.change.lineGroup",
  note: "editorPanels.aiPresence.change.note",
  event: "editorPanels.aiPresence.change.event",
  shaderEvent: "editorPanels.aiPresence.change.shaderEvent",
  blockArea: "editorPanels.aiPresence.change.blockArea",
  marker: "editorPanels.aiPresence.change.marker",
  metadata: "editorPanels.aiPresence.change.metadata",
  timing: "editorPanels.aiPresence.change.timing",
});

/** Statuses that mean the AI's change did not land. */
function rejectedStatus(status: string): boolean {
  return status === "rejected" || status === "conflict" || status === "unavailable";
}

/** Build the localized presence label for the current action and phase. */
export function formatAiPresenceLabel(presence: AiPresenceState, t: Translate): string {
  const action = presence.action;
  if (!action) {
    if (presence.phase === "working") {
      return t("editorPanels.aiPresence.working");
    }
    if (presence.phase === "failed") {
      return t("editorPanels.aiPresence.failed");
    }
    return t("editorPanels.aiPresence.name");
  }
  const items = action.changes.map((change) =>
    t(CHANGE_KEYS[change.kind], { count: change.count }),
  );
  const list = items.join(t("editorPanels.aiPresence.separator"));
  if (!list) {
    return action.kind === "preview"
      ? t("editorPanels.aiPresence.previewing")
      : t("editorPanels.aiPresence.edited");
  }
  if (rejectedStatus(action.status)) {
    return `${t("editorPanels.aiPresence.rejectedPrefix")}${list}`;
  }
  if (action.kind === "preview") {
    return `${t("editorPanels.aiPresence.previewPrefix")}${list}${t(
      "editorPanels.aiPresence.changeSuffix",
    )}`;
  }
  return `${t("editorPanels.aiPresence.editedPrefix")}${list}`;
}
