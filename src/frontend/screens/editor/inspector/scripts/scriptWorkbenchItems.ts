/**
 * Projection of registered standalone script snapshots into one workbench item
 * shape shared by the tree, compact selection, and detail page.
 */
import type { ScriptSnapshot } from "../../../../../core/scripts/scriptRegistry.ts";
import {
  BUILTIN_SCRIPT_TEMPLATES,
  createForkableScriptTemplate,
  type BuiltinScriptTemplate,
} from "../../../../../core/scripts/scriptTemplates.ts";
import type { ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import type { Language } from "../../../../../i18n/index.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import {
  createScriptLibraryScript,
  getScriptLibraryTree,
  updateScriptLibraryScriptProgram,
  type ScriptLibraryScript,
  type ScriptLibraryTree,
} from "./scriptLibraryTree.ts";

/** One script visible in the Scripts tree and workbench. */
export interface ScriptWorkbenchItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly ownerLabel: string;
  readonly local: boolean;
  readonly builtin: boolean;
  /** True for read-only reference templates from `BUILTIN_SCRIPT_TEMPLATES`. */
  readonly template?: boolean;
  readonly folderId?: string;
  readonly steps: NonNullable<ScriptSnapshot["steps"]>;
  readonly parameters?: NonNullable<ScriptSnapshot["parameters"]>;
  readonly source?: string;
  readonly translations?: ExtensionTranslations;
  readonly sourceLanguage: Language;
  readonly nameKey?: string;
  readonly descriptionKey?: string;
  /** Stable command id in the shared shortcut editor. */
  readonly shortcutId: string;
}

const TEMPLATE_FALLBACK_TEXT: Readonly<
  Record<
    string,
    {
      readonly labelEn: string;
      readonly labelZh: string;
      readonly descriptionEn: string;
      readonly descriptionZh: string;
    }
  >
> = Object.freeze({
  "split-line": {
    labelEn: "Split Line",
    labelZh: "拆线模板",
    descriptionEn: "Move or clone selected notes to a target judge line.",
    descriptionZh: "将选中音符移动或复制到目标判定线。",
  },
  "noise-beat-strobe": {
    labelEn: "Noise Beat Strobe",
    labelZh: "节拍频闪噪域",
    descriptionEn: "Generate pulsed active intervals aligned to beats on a noise area.",
    descriptionZh: "按节拍生成频闪激活区间。",
  },
  "noise-spotlight-invert": {
    labelEn: "Noise Spotlight Invert",
    labelZh: "反转聚光灯噪域",
    descriptionEn: "Create a centered inverted noise area with an ease-out expand intro.",
    descriptionZh: "在居中位置创建带展开入场动画的反转噪域。",
  },
  "noise-beat-pulse-scale": {
    labelEn: "Noise Beat Pulse Scale",
    labelZh: "节拍弹跳缩放",
    descriptionEn: "Add rhythmic scale bounce events across one or more noise areas.",
    descriptionZh: "对一个或多个噪域写入节拍弹跳缩放事件。",
  },
  "noise-sweep-transition": {
    labelEn: "Noise Sweep Transition",
    labelZh: "噪域横扫转场",
    descriptionEn: "Create angled sweep curtains, twin split gates, or a rotating pinwheel.",
    descriptionZh: "创建斜扫、双门开合或旋转风车转场。",
  },
  "noise-bake-from-line": {
    labelEn: "Bake Line to Noise Area",
    labelZh: "判定线烘焙为噪域",
    descriptionEn: "Sample a judge line's world motion into a noise area.",
    descriptionZh: "将判定线轨迹烘焙为噪域。",
  },
});

/** Build a detached `ScriptSnapshot` projection for previewing or running any workbench item. */
export function workbenchItemToSnapshot(item: ScriptWorkbenchItem): ScriptSnapshot {
  return {
    id: item.id,
    label: item.label,
    ...(item.description === undefined ? {} : { description: item.description }),
    ...(item.translations === undefined ? {} : { translations: item.translations }),
    sourceLanguage: item.sourceLanguage,
    ...(item.nameKey === undefined ? {} : { nameKey: item.nameKey }),
    ...(item.descriptionKey === undefined ? {} : { descriptionKey: item.descriptionKey }),
    ...(item.parameters === undefined ? {} : { parameters: item.parameters }),
    ...(item.source === undefined ? {} : { source: item.source }),
    steps: item.steps,
    defaultShortcuts: [],
    shortcutScope: "editor",
    shortcutId: item.shortcutId,
    ...(item.folderId === undefined ? {} : { folderId: item.folderId }),
    builtin: item.builtin,
  };
}

/** Convert built-in reference templates into read-only workbench items. */
export function builtinTemplateWorkbenchItems(
  translateRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  templateGroupLabel: string,
  language?: string,
  templates: readonly BuiltinScriptTemplate[] = BUILTIN_SCRIPT_TEMPLATES,
): readonly ScriptWorkbenchItem[] {
  return templates.map((template) => {
    const fallback = TEMPLATE_FALLBACK_TEXT[template.id];
    const label = resolveScriptUiText(
      translateRaw,
      template.labelKey,
      fallback?.labelEn ?? template.id,
      fallback?.labelZh ?? template.id,
      undefined,
      language,
    );
    const description = resolveScriptUiText(
      translateRaw,
      template.descriptionKey,
      fallback?.descriptionEn ?? "",
      fallback?.descriptionZh ?? "",
      undefined,
      language,
    );
    return {
      id: `template:${template.id}`,
      label,
      ...(description ? { description } : {}),
      ownerLabel: templateGroupLabel,
      local: false,
      builtin: true,
      template: true,
      steps: template.steps,
      parameters: template.parameters,
      sourceLanguage: language === "zh" ? "zh" : "en",
      shortcutId: `scripts.template.${template.id}`,
    };
  });
}

/** Clone a built-in template into the persisted local script library preserving bounds and steps. */
export function cloneTemplateToLibrary(
  item: ScriptWorkbenchItem,
  folderId = "",
  tree: ScriptLibraryTree = getScriptLibraryTree(),
): ScriptLibraryScript {
  const rawTemplateId = item.id.startsWith("template:")
    ? item.id.slice("template:".length)
    : item.id;
  const fork = createForkableScriptTemplate(rawTemplateId);
  const name = nextScriptName(tree, folderId, item.label);
  const created = createScriptLibraryScript(name, folderId);
  const steps = fork ? fork.steps : structuredClone(item.steps);
  const parameters = fork
    ? fork.parameters
    : item.parameters
      ? structuredClone(item.parameters)
      : undefined;
  return updateScriptLibraryScriptProgram(created.id, {
    steps,
    ...(parameters === undefined ? {} : { parameters }),
  });
}

/** Convert one registered standalone script into the shared display item. */
export function scriptWorkbenchItem(
  script: ScriptSnapshot,
  translateRaw: (key: string) => string,
  localLabel: string,
  builtinLabel: string,
  localTree?: ScriptLibraryTree,
): ScriptWorkbenchItem {
  const label = translateRaw(script.label);
  const local = script.builtin !== true && localScriptRecordId(script.id, localTree) !== null;
  return {
    id: script.id,
    label,
    ...(script.description ? { description: translateRaw(script.description) } : {}),
    ownerLabel: local ? localLabel : builtinLabel,
    local,
    builtin: script.builtin === true,
    ...(script.folderId === undefined ? {} : { folderId: script.folderId }),
    steps: script.steps,
    ...(script.parameters ? { parameters: script.parameters } : {}),
    ...(script.source ? { source: script.source } : {}),
    ...(script.translations ? { translations: script.translations } : {}),
    sourceLanguage: script.sourceLanguage,
    ...(script.nameKey === undefined ? {} : { nameKey: script.nameKey }),
    ...(script.descriptionKey === undefined ? {} : { descriptionKey: script.descriptionKey }),
    shortcutId: script.shortcutId,
  };
}

/** Return whether a workbench id names one user-created local script. */
export function localScriptRecordId(workbenchId: string, tree?: ScriptLibraryTree): string | null {
  if (!tree) {
    return null;
  }
  return tree.scripts.some((script) => script.id === workbenchId) ? workbenchId : null;
}

/** Find the persisted local script behind one workbench item. */
export function localLibraryScript(
  workbenchId: string,
  tree: ScriptLibraryTree,
): ScriptLibraryScript | undefined {
  return tree.scripts.find((script) => script.id === workbenchId);
}

/** One grouped folder section displayed by the Scripts tree. */
export interface ScriptTreeGroup {
  readonly id: string;
  /** Key persisted in the disclosure preference. */
  readonly expansionId: string;
  readonly label: string;
  readonly scripts: ScriptWorkbenchItem[];
  readonly local: boolean;
  readonly folderId?: string;
}

/** Stable expansion/group id for local scripts stored outside named folders. */
export const LOCAL_ROOT_GROUP_ID = "local-root";
/** Stable expansion/group id for read-only built-in and non-local scripts. */
export const BUILTIN_GROUP_ID = "builtin-scripts";
/** Stable expansion/group id for read-only reference templates. */
export const TEMPLATE_GROUP_ID = "reference-templates";

/** Build the visible local, built-in, and reference-template script groups matching the search query. */
export function buildScriptTreeGroups(
  items: readonly ScriptWorkbenchItem[],
  localTree: ScriptLibraryTree,
  normalizedQuery: string,
  myScriptsLabel: string,
  builtinLabel: string,
  templateLabel = builtinLabel,
): ScriptTreeGroup[] {
  const matches = (value: string): boolean =>
    normalizedQuery.length === 0 || value.toLocaleLowerCase().includes(normalizedQuery);
  const itemMatches = (item: ScriptWorkbenchItem): boolean =>
    matches(`${item.label} ${item.description ?? ""}`);
  const localItems = items.filter((item) => item.local);
  const groups: ScriptTreeGroup[] = [];
  const rootMatch = matches(myScriptsLabel);
  const rootScripts = localItems.filter(
    (item) => (item.folderId ?? "") === "" && (rootMatch || itemMatches(item)),
  );
  if (rootScripts.length > 0) {
    groups.push({
      id: LOCAL_ROOT_GROUP_ID,
      expansionId: LOCAL_ROOT_GROUP_ID,
      label: myScriptsLabel,
      scripts: rootScripts,
      local: true,
      folderId: "",
    });
  }
  for (const folder of localTree.folders) {
    const folderMatch = matches(folder.name);
    const scripts = localItems.filter(
      (item) => item.folderId === folder.id && (folderMatch || itemMatches(item)),
    );
    if (normalizedQuery.length === 0 || folderMatch || scripts.length > 0) {
      const id = `local-folder:${folder.id}`;
      groups.push({
        id,
        expansionId: id,
        label: folder.name,
        scripts,
        local: true,
        folderId: folder.id,
      });
    }
  }
  const builtinItems = items.filter((item) => !item.local && item.template !== true);
  if (builtinItems.length > 0) {
    const filtered = builtinItems.filter(itemMatches);
    if (normalizedQuery.length === 0 || filtered.length > 0) {
      groups.push({
        id: BUILTIN_GROUP_ID,
        expansionId: BUILTIN_GROUP_ID,
        label: builtinLabel,
        scripts: filtered,
        local: false,
      });
    }
  }
  const templateItems = items.filter((item) => item.template === true);
  if (templateItems.length > 0) {
    const filtered = templateItems.filter(itemMatches);
    if (normalizedQuery.length === 0 || filtered.length > 0) {
      groups.push({
        id: TEMPLATE_GROUP_ID,
        expansionId: TEMPLATE_GROUP_ID,
        label: templateLabel,
        scripts: filtered,
        local: false,
      });
    }
  }
  return groups;
}

/** Produce a default script name that does not collide with an existing sibling in the folder. */
export function nextScriptName(tree: ScriptLibraryTree, folderId: string, base: string): string {
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  const taken = new Set(
    tree.scripts
      .filter((script) => script.folderId === targetFolderId)
      .map((script) => script.name.trim().toLocaleLowerCase()),
  );
  if (!taken.has(base.trim().toLocaleLowerCase())) {
    return base;
  }
  let index = 2;
  while (taken.has(`${base} ${index}`.toLocaleLowerCase())) {
    index += 1;
  }
  return `${base} ${index}`;
}

/** Project every registered standalone script for list and detail lookup. */
export function listScriptWorkbenchItems(
  scripts: readonly ScriptSnapshot[],
  translateRaw: (key: string) => string,
  localLabel: string,
  builtinLabel: string,
  localTree?: ScriptLibraryTree,
): readonly ScriptWorkbenchItem[] {
  return scripts.map((script) =>
    scriptWorkbenchItem(script, translateRaw, localLabel, builtinLabel, localTree),
  );
}

/** Append deduplicated read-only built-in templates to registered workbench items. */
export function appendTemplateWorkbenchItems(
  registered: readonly ScriptWorkbenchItem[],
  translateRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  templateLabel: string,
  language?: string,
): readonly ScriptWorkbenchItem[] {
  const registeredIds = new Set(registered.map((item) => item.id));
  const templates = builtinTemplateWorkbenchItems(translateRaw, templateLabel, language).filter(
    (item) => !registeredIds.has(item.id) && !registeredIds.has(item.id.replace(/^template:/, "")),
  );
  return [...registered, ...templates];
}
