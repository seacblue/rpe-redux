/**
 * The optional editing capabilities page.
 *
 * The core chart model keeps every RPE field so existing projects remain
 * lossless. These switches only decide which entry points the editor shows for
 * new work; data already present in a chart stays visible and editable.
 *
 * Rows are grouped by the object they belong to, not by where the control lives:
 * note properties, event properties, then judge-line properties. Line groups are
 * part of the standard line model and have no switch of their own.
 */
import { declarePersistedValue, settingsRegistry } from "../settings.ts";
import { values } from "../../state/values.ts";
import { workspaceShaderPasses } from "../../global/chart/shader/workspacePasses.ts";
import type { SettingDefinition, SettingsNavigation } from "../types.ts";
import { MCP_ENABLED_KEY } from "../../mcp/enabled.ts";
import {
  EDITING_FEATURE_AI_KEYS,
  EDITING_FEATURE_KEYS,
  EDITING_FEATURES,
  type EditingFeature,
} from "../editingFeatureKeys.ts";
import { installEditingAiAccess } from "../editingAiAccess.ts";
import type { MessageKey } from "../../../i18n/index.ts";

/** Build one optional editing-feature toggle paired with its AI-permission value. */
function editingFeatureToggle(
  feature: EditingFeature,
  group: MessageKey,
  label: MessageKey,
  description?: MessageKey,
  keywords?: MessageKey,
): SettingDefinition {
  return {
    key: EDITING_FEATURE_KEYS[feature],
    navigation: "editor.features",
    group,
    label,
    ...(description ? { description } : {}),
    ...(keywords ? { keywords } : {}),
    control: "toggle",
    default: true,
    pairedReset: {
      key: EDITING_FEATURE_AI_KEYS[feature],
      default: true,
      activeWhen: { key: MCP_ENABLED_KEY, equals: true },
    },
  };
}

const EditingFeaturesNavigation: SettingsNavigation = {
  key: "editor.features",
  parent: "editor",
  label: "settings.group.advancedEditing",
  icon: "sliders",
  order: 60,
};

/** Persisted choice for preserving or lowering workspace shader layers. */
export const WORKSPACE_SHADER_EXPORT_MODE_KEY = "workspace-shader-export-mode";

const EditingFeaturesSchema: SettingDefinition[] = [
  {
    key: WORKSPACE_SHADER_EXPORT_MODE_KEY,
    navigation: "editor.features",
    group: "settings.group.editingShaderFeatures",
    label: "settings.field.workspace-shader-export-mode.label",
    description: "settings.field.workspace-shader-export-mode.description",
    keywords: "settings.keywords.workspace-shader-export-mode",
    control: "select",
    default: "layered",
    options: [
      {
        value: "layered",
        label: "settings.option.workspace-shader-export-mode.layered",
      },
      {
        value: "standalone",
        label: "settings.option.workspace-shader-export-mode.standalone",
      },
    ],
  },
  editingFeatureToggle(
    "noteSpeed",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-speed-enabled.label",
  ),
  editingFeatureToggle(
    "noteYOffset",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-y-offset-enabled.label",
  ),
  editingFeatureToggle(
    "noteVisibleTime",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-visible-time-enabled.label",
    undefined,
    "settings.keywords.editing-note-visible-time-enabled",
  ),
  editingFeatureToggle(
    "fakeNotes",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-fake-notes-enabled.label",
    undefined,
    "settings.keywords.editing-fake-notes-enabled",
  ),
  editingFeatureToggle(
    "noteSize",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-size-enabled.label",
  ),
  editingFeatureToggle(
    "noteAlpha",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-alpha-enabled.label",
  ),
  editingFeatureToggle(
    "noteColor",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-color-enabled.label",
    "settings.field.editing-note-color-enabled.description",
  ),
  editingFeatureToggle(
    "noteHitSound",
    "settings.group.editingNoteFeatures",
    "settings.field.editing-note-hitsound-enabled.label",
    "settings.field.editing-note-hitsound-enabled.description",
  ),
  editingFeatureToggle(
    "eventLayers",
    "settings.group.editingEventFeatures",
    "settings.field.editing-event-layers-enabled.label",
  ),
  editingFeatureToggle(
    "extendedEvents",
    "settings.group.editingEventFeatures",
    "settings.field.editing-extended-events-enabled.label",
  ),
  editingFeatureToggle(
    "linkgroup",
    "settings.group.editingEventFeatures",
    "settings.field.editing-linkgroup-enabled.label",
    undefined,
    "settings.keywords.editing-linkgroup-enabled",
  ),
  editingFeatureToggle(
    "easingRange",
    "settings.group.editingEventFeatures",
    "settings.field.editing-easing-range-enabled.label",
    undefined,
    "settings.keywords.editing-easing-range-enabled",
  ),
  editingFeatureToggle(
    "bezier",
    "settings.group.editingEventFeatures",
    "settings.field.editing-bezier-enabled.label",
    undefined,
    "settings.keywords.editing-bezier-enabled",
  ),
  editingFeatureToggle(
    "lineExtended",
    "settings.group.editingLineFeatures",
    "settings.field.editing-line-extended-enabled.label",
  ),
  editingFeatureToggle(
    "parentLines",
    "settings.group.editingLineFeatures",
    "settings.field.editing-parent-lines-enabled.label",
    undefined,
    "settings.keywords.editing-parent-lines-enabled",
  ),
  editingFeatureToggle(
    "lineBpmFactor",
    "settings.group.editingLineFeatures",
    "settings.field.editing-line-bpmfactor-enabled.label",
    undefined,
    "settings.keywords.editing-line-bpmfactor-enabled",
  ),
  editingFeatureToggle(
    "lineAnchor",
    "settings.group.editingLineFeatures",
    "settings.field.editing-line-anchor-enabled.label",
    undefined,
    "settings.keywords.editing-line-anchor-enabled",
  ),
];

settingsRegistry.registerNavigation(EditingFeaturesNavigation);
settingsRegistry.registerSettings(EditingFeaturesSchema);

// Keep the chart export seam independent from the settings UI: the registry
// receives the current value once at startup and whenever the user changes it.
const syncWorkspaceShaderExportMode = (): void => {
  const mode = values.byId.get<string>(WORKSPACE_SHADER_EXPORT_MODE_KEY);
  workspaceShaderPasses.setExportMode(mode === "standalone" ? "standalone" : "layered");
};
syncWorkspaceShaderExportMode();
values.byId.subscribe(WORKSPACE_SHADER_EXPORT_MODE_KEY, syncWorkspaceShaderExportMode);

// The AI switch is drawn by the human row, so its value is declared without a
// definition. An undefined initial value keeps the stored preference absent
// until the first MCP enable seeds it from the human switch.
for (const feature of EDITING_FEATURES) {
  declarePersistedValue(EDITING_FEATURE_AI_KEYS[feature], undefined, (value) => {
    if (value !== undefined && typeof value !== "boolean") {
      throw new TypeError(`AI editing permission must be true or false: ${feature}`);
    }
  });
}
installEditingAiAccess();
