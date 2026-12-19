/**
 * Automatic snapshot controls under General. The values live in the durable
 * settings section; the Go service reads them after every preference save and
 * starts or stops its backup timer accordingly. Whole-documentStore backups exist
 * only in the Go service; the browser documentStore offers SQLite download/import.
 */
import { settingsRegistry } from "../settings.ts";
import type { SettingDefinition, SettingsNavigation } from "../types.ts";

const ProjectBackupNavigation: SettingsNavigation = {
  key: "general.projectBackup",
  parent: "general",
  label: "settings.group.projectBackup",
  icon: "save",
  order: 25,
};

const ProjectBackupSettings: SettingDefinition[] = [
  {
    key: "project-backup-auto",
    navigation: "general.projectBackup",
    group: "",
    label: "settings.field.project-backup-auto.label",
    description: "settings.field.project-backup-auto.description",
    keywords: "settings.keywords.project-backup-auto",
    control: "toggle",
    default: true,
  },
  {
    key: "project-backup-interval-seconds",
    navigation: "general.projectBackup",
    group: "",
    label: "settings.field.project-backup-interval-seconds.label",
    description: "settings.field.project-backup-interval-seconds.description",
    control: "number",
    default: 120,
    min: 30,
    max: 3600,
    step: 1,
    integer: true,
    enabledWhen: { key: "project-backup-auto", equals: true },
  },
];

settingsRegistry.registerNavigation(ProjectBackupNavigation);
settingsRegistry.registerSettings(ProjectBackupSettings);
