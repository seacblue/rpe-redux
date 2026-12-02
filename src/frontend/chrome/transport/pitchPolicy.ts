/** Owns the toolbar and shortcut toggle for the persisted playback pitch policy. */
import "../../../core/settings/features/index.ts";
import { values } from "../../../core/state/values.ts";

const PRESERVE_PITCH_SETTING = "preserve-pitch";

/** Read whether slow playback should keep the source pitch. */
export function preservePitchEnabled(): boolean {
  return values.byId.get<boolean>(PRESERVE_PITCH_SETTING);
}

/** Toggle and persist the setting shared by the toolbar button and shortcut. */
export function togglePreservePitch(): void {
  values.byId.setUser(PRESERVE_PITCH_SETTING, !preservePitchEnabled());
}
