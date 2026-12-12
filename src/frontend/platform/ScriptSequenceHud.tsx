/**
 * Floating HUD pill showing the currently held modifier and typed sequence
 * tokens while a hold-modifier script trigger (or line-jump prefix) is active.
 *
 * Returns `null` when idle so it adds zero DOM overhead outside active
 * sequences, and clears automatically on modifier release, Escape, or focus loss.
 */
import { useSyncExternalStore } from "react";
import {
  getActiveSequencePreview,
  subscribeActiveSequencePreview,
} from "../../core/extensions/scriptTriggers.ts";
import { formatKeyToken } from "../../core/shortcuts/keys.ts";
import { useTranslation } from "../../i18n/react.ts";

/** Renders the live floating modifier-sequence HUD pill in the editor shell. */
export function ScriptSequenceHud() {
  const { t, tRaw } = useTranslation();
  const preview = useSyncExternalStore(
    subscribeActiveSequencePreview,
    getActiveSequencePreview,
    getActiveSequencePreview,
  );
  if (!preview || preview.tokens.length === 0) {
    return null;
  }

  const targetText = preview.overflow
    ? t("workspace.scripts.trigger.hudOverflow")
    : preview.labels.length === 1
      ? tRaw(preview.labels[0])
      : preview.labels.length > 1
        ? t("workspace.scripts.trigger.hudMultiple", { count: preview.labels.length })
        : preview.source === "line-jump"
          ? t("shortcuts.editor.lineJump")
          : "";

  return (
    <div
      className="redux-script-sequence-hud"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label={t("workspace.scripts.trigger.hudAriaLabel")}
      data-modifier={preview.modifier}
      data-source={preview.source}
      data-overflow={String(preview.overflow)}
    >
      <kbd className="redux-script-sequence-hud-modifier">{formatKeyToken(preview.modifier)}</kbd>
      <span className="redux-script-sequence-hud-plus" aria-hidden="true">
        +
      </span>
      <span className="redux-script-sequence-hud-tokens" data-sequence-text={preview.text}>
        {preview.text}
      </span>
      {targetText && <span className="redux-script-sequence-hud-target">{targetText}</span>}
      <span className="redux-script-sequence-hud-hint">
        {t("workspace.scripts.trigger.hudHint")}
      </span>
    </div>
  );
}
