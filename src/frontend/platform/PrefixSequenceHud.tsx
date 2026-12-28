/**
 * Floating HUD pill showing the held modifier and typed tokens while a built-in
 * prefix sequence such as judge-line jump is active.
 *
 * Returns `null` when idle so it adds zero DOM overhead outside active
 * sequences, and clears automatically on modifier release, Escape, or focus loss.
 */
import { useSyncExternalStore } from "react";
import {
  getActivePrefixSequencePreview,
  subscribeActivePrefixSequencePreview,
} from "./shortcuts/prefixSequenceBridge.ts";
import { formatKeyToken } from "../../core/shortcuts/keys.ts";
import { useTranslation } from "../../i18n/react.ts";

/** Renders the live floating modifier-sequence HUD pill in the editor shell. */
export function PrefixSequenceHud() {
  const { t } = useTranslation();
  const preview = useSyncExternalStore(
    subscribeActivePrefixSequencePreview,
    getActivePrefixSequencePreview,
    getActivePrefixSequencePreview,
  );
  if (!preview || preview.tokens.length === 0) {
    return null;
  }

  const targetText = preview.overflow
    ? t("editor.app.notice.lineJumpInvalid")
    : t("shortcuts.editor.lineJump");

  return (
    <div
      className="redux-script-sequence-hud"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label={t("shortcuts.editor.prefixSequenceAriaLabel")}
      data-modifier={preview.modifier}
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
        {t("shortcuts.editor.prefixSequenceHint")}
      </span>
    </div>
  );
}
