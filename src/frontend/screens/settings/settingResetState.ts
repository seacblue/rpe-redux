/**
 * Decides when a settings row offers its reset affordance and resets schema-declared
 * paired values alongside their primary setting.
 *
 * The reset action follows the value shown by the control and schema metadata
 * (`hideResetWhenDisabled`, `pairedReset`) without hardcoding product keys.
 */
import type { SettingDefinition, SettingValue } from "../../../core/settings/types.ts";
import { values } from "../../../core/state/values.ts";

/** Whether the committed value differs from the schema default under its control's comparison. */
export function settingDiffers(field: SettingDefinition, current: SettingValue): boolean {
  const fallback = field.default;
  if (fallback === undefined) {
    return false;
  }
  if (field.control === "toggle") {
    return current !== fallback;
  }
  const currentText = String(current);
  const fallbackText = String(fallback);
  if (currentText === fallbackText) {
    return false;
  }
  if (field.control === "number" || field.control === "range") {
    const value = Number(current);
    const defaultValue = Number(fallback);
    if (Number.isFinite(value) && Number.isFinite(defaultValue)) {
      return value !== defaultValue;
    }
  }
  if (field.control === "color") {
    return currentText.trim().toUpperCase() !== fallbackText.trim().toUpperCase();
  }
  return true;
}

/** Optional runtime state evaluated when deciding whether a row shows its reset button. */
export interface SettingResetVisibilityOptions {
  /** Whether the setting row is currently disabled by `enabledWhen` / `disabledWhen`. */
  readonly disabled?: boolean;
  /** Whether the schema's `pairedReset` condition is active. */
  readonly pairedActive?: boolean;
  /** Current committed value of `field.pairedReset.key`, when declared. */
  readonly pairedCurrent?: SettingValue | undefined;
}

/** Whether one row should render the reset action. */
export function settingShowsReset(
  field: SettingDefinition,
  current: SettingValue,
  options?: SettingResetVisibilityOptions,
): boolean {
  if (field.default === undefined || field.control === "action") {
    return false;
  }
  if (field.hideResetWhenDisabled && options?.disabled) {
    return false;
  }
  if (settingDiffers(field, current)) {
    return true;
  }
  const paired = field.pairedReset;
  if (!paired || !options?.pairedActive) {
    return false;
  }
  return options.pairedCurrent !== undefined && options.pairedCurrent !== paired.default;
}

/** Restore one setting to its default, including any schema-declared paired setting. */
export function resetSettingToDefault(field: SettingDefinition): void {
  if (field.default === undefined) {
    return;
  }
  const canonicalDefault = field.control === "toggle" ? field.default : String(field.default);
  values.byId.reset(field.key, canonicalDefault);
  const paired = field.pairedReset;
  if (!paired || !values.byId.has(paired.key)) {
    return;
  }
  const pairedActive =
    !paired.activeWhen ||
    (values.byId.has(paired.activeWhen.key) &&
      values.byId.get(paired.activeWhen.key) === (paired.activeWhen.equals ?? true));
  values.byId.reset(paired.key, pairedActive ? paired.default : paired.inactiveDefault);
}
