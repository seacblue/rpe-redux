/**
 * Draws setting definitions as grouped rows.
 *
 * Groups, headings, and descriptions come from the catalog, so a feature's fields
 * appear without this file knowing about the feature.
 */
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { groupedSettings, settingText, settingsSearchPath } from "./settingsCatalog.ts";
import type { SettingsSearchPathEntry } from "./settingsCatalog.ts";
import type { SettingDefinition, SettingValue } from "../../../core/settings/types.ts";
import { FieldRow } from "../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../design/components/field/FieldRows.tsx";
import { SettingsSection } from "../../../design/components/section/SettingsSection.tsx";
import { SettingControl } from "./SettingControl.tsx";
import { SettingReset } from "./SettingReset.tsx";
import { settingControlFor, settingGroupColumnsFor } from "./settingsContributions.ts";
import { useSettingMatch } from "./useSetting.ts";
import { runtimePortPending, subscribeRuntimePorts } from "../../platform/desktop/runtimePorts.ts";
import { useTranslation } from "../../../i18n/react.ts";
import "./settingsFeatures.ts";

/** Render one row through a resolved control. */
type ControlFor = (
  field: SettingDefinition,
  describedBy: string | undefined,
  enabled: boolean,
  ariaLabel?: string,
  controlRef?: (node: HTMLInputElement | null) => void,
) => ReactNode;

/** One settings row; the gate decides its disabled state once for the row. */
const STEPPER_GROUP = "settings.group.stepper";

/** Remove the slot suffix from a stepper label so a paired row has one name. */
function compactStepperLabel(label: string): string {
  return label.replace(/(?:\s+(?:inner|outer) step|(?:内层|外层)步进)$/iu, "");
}

/** Render the inner and outer values in one compact settings row. */
function PairedSettingRow({
  inner,
  outer,
  shown,
  controlFor,
  onResetValue,
}: {
  inner: SettingDefinition;
  outer: SettingDefinition;
  shown(field: SettingDefinition): boolean;
  controlFor: ControlFor;
  onResetValue(field: SettingDefinition): void;
}) {
  const innerMatch = useSettingMatch(inner.enabledWhen);
  const outerMatch = useSettingMatch(outer.enabledWhen);
  const innerDisabledMatch = useSettingMatch(inner.disabledWhen);
  const outerDisabledMatch = useSettingMatch(outer.disabledWhen);
  const innerEnabled = (!inner.enabledWhen || innerMatch) && !innerDisabledMatch;
  const outerEnabled = (!outer.enabledWhen || outerMatch) && !outerDisabledMatch;
  const innerControl = controlFor(inner, undefined, innerEnabled, settingText(inner.label));
  const outerControl = controlFor(outer, undefined, outerEnabled, settingText(outer.label));
  return (
    <FieldRow
      className="redux-setting redux-setting-pair"
      data-setting={`${inner.key},${outer.key}`}
      data-control="number-pair"
      hidden={!shown(inner) && !shown(outer)}
      partialDisabled={innerEnabled !== outerEnabled}
      hoverable
      layout="split"
      align="center"
      htmlFor={inner.key}
      label={compactStepperLabel(settingText(inner.label))}
      control={
        <div className="redux-setting-pair-fields">
          <div className="redux-setting-pair-field" data-slot="inner">
            <div className="redux-setting-pair-input">
              {innerControl}
              <SettingReset field={inner} onReset={onResetValue} disabled={!innerEnabled} />
            </div>
          </div>
          <div className="redux-setting-pair-field" data-slot="outer">
            <div className="redux-setting-pair-input">
              {outerControl}
              <SettingReset field={outer} onReset={onResetValue} disabled={!outerEnabled} />
            </div>
          </div>
        </div>
      }
    />
  );
}

function SettingRow({
  field,
  shown,
  controlFor,
  onCommitValue,
  onResetValue,
  registerControl,
}: {
  field: SettingDefinition;
  shown(field: SettingDefinition): boolean;
  controlFor: ControlFor;
  onCommitValue(field: SettingDefinition, value: SettingValue): void;
  onResetValue(field: SettingDefinition): void;
  registerControl?: (key: string, node: HTMLElement | null) => void;
}) {
  const { t } = useTranslation();
  // Visibility and usability are independent declarations. Built-in rows stay
  // visible and use `enabledWhen`; `visibleWhen` remains an explicit hide.
  const enableMatch = useSettingMatch(field.enabledWhen);
  const disableMatch = useSettingMatch(field.disabledWhen);
  const enabled = (!field.enabledWhen || enableMatch) && !disableMatch;
  const pendingSnapshot = useCallback(() => runtimePortPending(field.key), [field.key]);
  const pending = useSyncExternalStore(subscribeRuntimePorts, pendingSnapshot, pendingSnapshot);
  const fullWidth = field.control === "custom" && field.fullWidth === true;
  const interactiveWhenDisabled =
    field.control === "custom" && field.interactiveWhenDisabled === true;
  return (
    <FieldRow
      className="redux-setting"
      data-setting={field.key}
      data-control={field.control}
      hidden={!shown(field)}
      disabled={!enabled}
      interactiveWhenDisabled={interactiveWhenDisabled}
      hoverable={!interactiveWhenDisabled}
      layout={fullWidth ? "block" : "split"}
      align={fullWidth ? "start" : "center"}
      htmlFor={field.control === "action" ? undefined : field.key}
      idPrefix={field.control === "action" ? undefined : field.key}
      label={
        <span className="redux-setting-label-with-status">
          {settingText(field.label)}
          {pending && (
            <span
              className="redux-setting-restart-marker"
              role="img"
              aria-label={t("settings.restartRequired")}
              data-tip-title={t("settings.restartRequired")}
            />
          )}
        </span>
      }
      description={field.description ? settingText(field.description) : undefined}
      reset={
        fullWidth ? undefined : (
          <SettingReset field={field} onReset={onResetValue} disabled={!enabled} />
        )
      }
      control={(_, describedBy) =>
        controlFor(
          field,
          describedBy,
          enabled,
          undefined,
          registerControl ? (node) => registerControl(field.key, node) : undefined,
        )
      }
    />
  );
}

/** One breadcrumb path plus the rows that share it. */
interface SearchGroup {
  readonly id: string;
  readonly path: readonly SettingsSearchPathEntry[];
  entries: SettingDefinition[];
}

/** Search results still read like a settings tab: one heading, then its rows. */
function searchGroups(fields: readonly SettingDefinition[]): SearchGroup[] {
  const groups = new Map<string, SearchGroup>();
  for (const field of fields) {
    const path = settingsSearchPath(field);
    const id = path.map((entry) => entry.key).join("|") || `group:${field.group}`;
    const existing = groups.get(id);
    if (existing) {
      existing.entries.push(field);
    } else {
      groups.set(id, { id, path, entries: [field] });
    }
  }
  return [...groups.values()];
}

/** Draw setting definitions as grouped rows, or as search results grouped by path. */
export function SettingsFields({
  fields,
  shown,
  onCommitValue,
  onResetValue,
  onOpenCategory,
  registerControl,
  searching = false,
  pageTitle,
  active = false,
}: {
  fields: SettingDefinition[];
  shown(field: SettingDefinition): boolean;
  onCommitValue(field: SettingDefinition, value: SettingValue): void;
  onResetValue(field: SettingDefinition): void;
  onOpenCategory(category: string): void;
  registerControl?: (key: string, node: HTMLElement | null) => void;
  searching?: boolean;
  /** The page title shown above these rows; a matching group heading is omitted. */
  pageTitle?: string;
  /** Whether this page section is currently on screen. */
  active?: boolean;
}) {
  const { t } = useTranslation();
  // Descriptions are intentionally ordinary flow content rather than tooltips:
  // users can read them without hovering, and controls can reference them from
  // the accessibility tree when a definition provides one.
  const groups: Array<{
    id: string;
    title?: SettingDefinition["group"];
    path?: readonly SettingsSearchPathEntry[];
    entries: SettingDefinition[];
  }> = searching ? searchGroups(fields) : groupedSettings(fields);
  const controlFor: ControlFor = (field, describedBy, enabled, ariaLabel, controlRef) => {
    const Custom = settingControlFor(field.key);
    if (Custom) {
      return <Custom field={field} active={active} />;
    }
    return (
      <SettingControl
        field={field}
        enabled={enabled}
        onCommitValue={onCommitValue}
        onOpenCategory={onOpenCategory}
        describedBy={describedBy}
        ariaLabel={ariaLabel}
        controlRef={controlRef}
      />
    );
  };
  return (
    <>
      {groups.map((group) => {
        const groupTitle = settingText(group.title ?? "").trim();
        // Search groups have no title, so their first row supplies the group key.
        const groupKey = group.title || group.entries[0]?.group;
        const Columns = groupKey ? settingGroupColumnsFor(groupKey) : null;
        return (
          <SettingsSection key={group.id}>
            {group.entries.some(shown) && (
              <>
                {searching
                  ? group.path &&
                    group.path.length > 0 && (
                      <h3 className="redux-setting-search-heading" data-settings-path>
                        {group.path.map((entry, index) => (
                          <span key={entry.key} data-settings-path-entry={entry.key}>
                            {index > 0 && <span aria-hidden="true"> &gt; </span>}
                            {entry.text}
                          </span>
                        ))}
                      </h3>
                    )
                  : groupTitle && groupTitle !== pageTitle && <h3>{groupTitle}</h3>}
                {Columns && <Columns />}
              </>
            )}
            {!searching && group.title === STEPPER_GROUP && group.entries.some(shown) && (
              <div className="redux-setting-pair-headings" aria-hidden="true">
                <div className="redux-setting-pair-heading-columns">
                  <span>{t("settings.field.stepper.inner")}</span>
                  <span>{t("settings.field.stepper.outer")}</span>
                </div>
              </div>
            )}
            <FieldRows gap="none" className="redux-setting-rows">
              {group.entries.map((field, index) => {
                if (group.title === STEPPER_GROUP) {
                  if (index % 2 !== 0) {
                    return null;
                  }
                  const outer = group.entries[index + 1];
                  return outer ? (
                    <PairedSettingRow
                      key={`${field.key}-pair`}
                      inner={field}
                      outer={outer}
                      shown={shown}
                      controlFor={controlFor}
                      onResetValue={onResetValue}
                    />
                  ) : null;
                }
                return (
                  <SettingRow
                    key={field.key}
                    field={field}
                    shown={shown}
                    controlFor={controlFor}
                    onCommitValue={onCommitValue}
                    onResetValue={onResetValue}
                    registerControl={registerControl}
                  />
                );
              })}
            </FieldRows>
          </SettingsSection>
        );
      })}
    </>
  );
}
