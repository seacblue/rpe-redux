/** Localized note-type labels shared by timeline and preview overlap menus. */
import { t } from "../../../../i18n/index.ts";

/** Localized display name for a note type, preserving unknown raw values. */
export function noteTypeLabel(type: unknown): string {
  switch (type) {
    case 1:
      return t("editorPanels.inspector.noteType.tap");
    case 2:
      return t("editorPanels.inspector.noteType.hold");
    case 3:
      return t("editorPanels.inspector.noteType.flick");
    case 4:
      return t("editorPanels.inspector.noteType.drag");
    default:
      return String(type ?? "Note");
  }
}
