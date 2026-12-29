/** Localized explanations for recording preparation and encoder failures. */
import { t } from "../../../../../i18n/index.ts";
import { errorMessage } from "../../../../../core/utils/errors.ts";

/** Maximum trailing diagnostic characters appended to a localized encoder error. */
const MAX_DIAGNOSTIC_TAIL = 240;

/** Extract the trailing diagnostic detail following `<code>:` while preserving colons inside stderr. */
function diagnosticTail(detail: string, codes: readonly string[]): string {
  for (const code of codes) {
    const marker = `${code}:`;
    const index = detail.indexOf(marker);
    if (index === -1) {
      continue;
    }
    const raw = detail.slice(index + marker.length).trim();
    if (!raw) {
      continue;
    }
    return raw.length > MAX_DIAGNOSTIC_TAIL ? `…${raw.slice(-MAX_DIAGNOSTIC_TAIL)}` : raw;
  }
  return "";
}

/** Append an optional stderr or frame diagnostic tail to a localized message. */
function withDiagnosticTail(base: string, detail: string, codes: readonly string[]): string {
  const tail = diagnosticTail(detail, codes);
  return tail ? `${base} (${tail})` : base;
}

/** Turn host error codes into actionable text without losing unknown diagnostics. */
export function recordingError(reason: unknown): string {
  const detail = errorMessage(reason);
  if (detail.includes("long_tasks_blocked_for_update")) {
    return t("editor.recording.updateBusy");
  }
  if (detail.includes("recording_destination_changed")) {
    return t("editor.recording.changed");
  }
  if (detail.includes("recording_encoder_start") || detail.includes("recording_encoder_missing")) {
    return withDiagnosticTail(t("editor.recording.noEncoder"), detail, ["recording_encoder_start"]);
  }
  if (
    detail.includes("recording_encoder_failed") ||
    detail.includes("preview_frame_encode_failed") ||
    detail.includes("recording_invalid_frame") ||
    detail.includes("recording_incomplete_frames") ||
    detail.includes("recording_too_many_frames")
  ) {
    return withDiagnosticTail(t("editor.recording.encoderFailed"), detail, [
      "recording_encoder_failed",
      "preview_frame_encode_failed",
      "recording_invalid_frame",
      "recording_incomplete_frames",
      "recording_too_many_frames",
    ]);
  }
  if (detail.includes("recording_music_unavailable")) {
    return t("editor.recording.noMusic");
  }
  if (detail.includes("recording_image_decoder_unavailable")) {
    return t("editor.recording.animated");
  }
  if (detail.includes("recording_image_unavailable")) {
    return t("editor.recording.imageError");
  }
  if (
    detail.includes("recording_shader_") ||
    detail.includes("recording_noise_") ||
    detail.includes("preview_frame_shader_") ||
    detail.includes("preview_frame_noise_")
  ) {
    return t("editor.recording.effectError");
  }
  if (detail.includes("recording_resources_changed")) {
    return t("editor.recording.resourcesChanged");
  }
  if (detail.includes("recording_invalid") || reason instanceof RangeError) {
    return t("editor.recording.invalid");
  }
  return detail;
}
