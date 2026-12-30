/**
 * Compact event-track labels shared by event selectors and batch editing.
 *
 * Unknown tracks keep their raw identifier so diagnostics and persisted
 * selections remain visible.
 */
import { t, type MessageKey } from "../../../../../i18n/index.ts";

const EVENT_TYPE_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  moveXEvents: "editorPanels.multiEdit.eventType.moveX",
  moveYEvents: "editorPanels.multiEdit.eventType.moveY",
  rotateEvents: "editorPanels.timeline.track.rotation",
  alphaEvents: "editorPanels.timeline.track.opacity",
  speedEvents: "editorPanels.timeline.track.speed",
  scaleXEvents: "editor.display.editorDisplay.trackScaleX",
  scaleYEvents: "editor.display.editorDisplay.trackScaleY",
  colorEvents: "editor.display.editorDisplay.trackColor",
  paintEvents: "editor.display.editorDisplay.trackShader",
  textEvents: "editor.display.editorDisplay.trackText",
  inclineEvents: "editorPanels.issues.trackIncline",
  gifEvents: "editorPanels.issues.trackGif",
};

/** Resolve a chart event track to the compact inspector label for this line kind. */
export function eventTypeLabel(type: string): string {
  const key = EVENT_TYPE_LABEL_KEYS[type];
  return key ? t(key) : type;
}
