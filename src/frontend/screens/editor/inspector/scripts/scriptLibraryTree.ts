/**
 * Persistent local folders and script entries for the Scripts inspector tree.
 *
 * The Extension registry remains the owner of runnable Extension scripts. This
 * store only owns user-created local tree structure, kept beside other script
 * values in the shared preferences document.
 */
import { PREFERENCE_SECTIONS, preferences } from "../../../../../core/state/preferences.ts";
import type { ExtensionParameterSchema } from "../../../../../core/scripts/parameters.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import { normalizeScriptParameterSchema } from "./scriptParameterModel.ts";

const LIBRARY_TREE_KEY = "scripts.libraryTree";

/** One user-created folder in the local Scripts tree. */
export interface ScriptLibraryFolder {
  readonly id: string;
  readonly name: string;
}

/** One user-created script entry; an empty folder id belongs to "My scripts". */
export interface ScriptLibraryScript {
  readonly id: string;
  readonly name: string;
  readonly folderId: string;
  readonly steps?: readonly ExtensionScriptStep[];
  readonly parameters?: ExtensionParameterSchema;
}

/** The persisted local Scripts tree. */
export interface ScriptLibraryTree {
  readonly folders: readonly ScriptLibraryFolder[];
  readonly scripts: readonly ScriptLibraryScript[];
}

/** Kind of user-created entry accepted by the local Scripts tree. */
export type ScriptLibraryEntryKind = "folder" | "script";

/** First reason a proposed local folder or script name cannot be created. */
export type ScriptLibraryNameIssue = "empty" | "duplicate";

const EMPTY_TREE: ScriptLibraryTree = Object.freeze({
  folders: Object.freeze([]),
  scripts: Object.freeze([]),
});

const listeners = new Set<() => void>();
let preferenceUnsubscribe: (() => void) | null = null;
let cachedSignature: string | undefined;
let cachedTree: ScriptLibraryTree = EMPTY_TREE;

/** Accept persisted step JSON only when every entry has a step operation tag. */
function normalizeStoredSteps(value: unknown): readonly ExtensionScriptStep[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  if (!value.every((entry) => isRecord(entry) && typeof entry.op === "string")) {
    return undefined;
  }
  return Object.freeze([...value] as ExtensionScriptStep[]);
}

/** Validate stored preference data and discard entries that cannot be displayed. */
function normalizeTree(value: unknown): ScriptLibraryTree {
  if (!isRecord(value)) {
    return EMPTY_TREE;
  }
  const folders: ScriptLibraryFolder[] = [];
  const folderIds = new Set<string>();
  if (Array.isArray(value.folders)) {
    for (const entry of value.folders) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        typeof entry.name !== "string" ||
        !entry.name.trim() ||
        folderIds.has(entry.id)
      ) {
        continue;
      }
      folderIds.add(entry.id);
      folders.push(Object.freeze({ id: entry.id, name: entry.name.trim() }));
    }
  }
  const scripts: ScriptLibraryScript[] = [];
  const scriptIds = new Set<string>();
  if (Array.isArray(value.scripts)) {
    for (const entry of value.scripts) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        typeof entry.name !== "string" ||
        !entry.name.trim() ||
        scriptIds.has(entry.id)
      ) {
        continue;
      }
      const storedFolderId = typeof entry.folderId === "string" ? entry.folderId : "";
      const folderId = folderIds.has(storedFolderId) ? storedFolderId : "";
      const steps = normalizeStoredSteps(entry.steps);
      const parameters = normalizeScriptParameterSchema(entry.parameters);
      scriptIds.add(entry.id);
      scripts.push(
        Object.freeze({
          id: entry.id,
          name: entry.name.trim(),
          folderId,
          ...(steps === undefined ? {} : { steps }),
          ...(parameters === undefined ? {} : { parameters }),
        }),
      );
    }
  }
  if (!folders.length && !scripts.length) {
    return EMPTY_TREE;
  }
  return Object.freeze({
    folders: Object.freeze(folders),
    scripts: Object.freeze(scripts),
  });
}

/** Read the current values-section object without replacing sibling keys. */
function readValuesSection(): Record<string, unknown> {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  return isRecord(stored) ? stored : {};
}

/** Rebuild the cached immutable snapshot when this one preference key changes. */
function refreshTree(): boolean {
  const raw = readValuesSection()[LIBRARY_TREE_KEY];
  const signature = JSON.stringify(raw ?? null);
  if (cachedSignature === signature) {
    return false;
  }
  cachedSignature = signature;
  cachedTree = normalizeTree(raw);
  return true;
}

/** Publish an explicit tree update without touching values-section siblings. */
function writeTree(tree: ScriptLibraryTree): void {
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...readValuesSection(),
    [LIBRARY_TREE_KEY]: tree,
  });
  refreshTree();
}

/** Create a collision-resistant local id, with a fallback for older WebViews. */
function createId(prefix: string): string {
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

/** Compare names case-insensitively after trimming. */
function sameName(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

/**
 * Return the first rule a folder or script name violates.
 *
 * The create prompt and both persistence operations call this helper so the
 * quiet incomplete appearance always agrees with the final commit check.
 */
export function scriptLibraryNameIssue(
  kind: ScriptLibraryEntryKind,
  name: string,
  folderId = "",
  tree = getScriptLibraryTree(),
): ScriptLibraryNameIssue | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "empty";
  }
  if (kind === "folder") {
    return tree.folders.some((folder) => sameName(folder.name, trimmed)) ? "duplicate" : null;
  }
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  return tree.scripts.some(
    (script) => script.folderId === targetFolderId && sameName(script.name, trimmed),
  )
    ? "duplicate"
    : null;
}

/** Return the latest immutable local Scripts tree snapshot. */
export function getScriptLibraryTree(): ScriptLibraryTree {
  refreshTree();
  return cachedTree;
}

/** Subscribe to additions and durable preference refreshes. */
export function subscribeScriptLibraryTree(listener: () => void): () => void {
  listeners.add(listener);
  if (!preferenceUnsubscribe) {
    preferenceUnsubscribe = preferences.subscribe(PREFERENCE_SECTIONS.values, () => {
      if (!refreshTree()) {
        return;
      }
      for (const current of [...listeners]) {
        current();
      }
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && preferenceUnsubscribe) {
      preferenceUnsubscribe();
      preferenceUnsubscribe = null;
    }
  };
}

/** Add a local folder and return the immutable entry written to storage. */
export function createScriptLibraryFolder(name: string): ScriptLibraryFolder {
  const trimmed = name.trim();
  const tree = getScriptLibraryTree();
  const issue = scriptLibraryNameIssue("folder", trimmed, "", tree);
  if (issue === "empty") {
    throw new Error("Script folder name is required");
  }
  if (issue === "duplicate") {
    throw new Error("A script folder with this name already exists");
  }
  const folder: ScriptLibraryFolder = Object.freeze({
    id: createId("folder"),
    name: trimmed,
  });
  writeTree({ ...tree, folders: [...tree.folders, folder] });
  return folder;
}

/** Add a local script to one folder, falling back to "My scripts". */
export function createScriptLibraryScript(name: string, folderId: string): ScriptLibraryScript {
  const trimmed = name.trim();
  const tree = getScriptLibraryTree();
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  const issue = scriptLibraryNameIssue("script", trimmed, folderId, tree);
  if (issue === "empty") {
    throw new Error("Script name is required");
  }
  if (issue === "duplicate") {
    throw new Error("A script with this name already exists in the folder");
  }
  const script: ScriptLibraryScript = Object.freeze({
    id: createId("script"),
    name: trimmed,
    folderId: targetFolderId,
  });
  writeTree({ ...tree, scripts: [...tree.scripts, script] });
  return script;
}

/**
 * Persist a local script's steps and/or parameter declarations in one tree write.
 *
 * Omitted patch fields stay unchanged; `parameters: null` clears the schema,
 * and an empty schema is stored as an absent declaration. Invalid step arrays
 * are rejected before the preferences document is touched.
 */
export function updateScriptLibraryScriptProgram(
  id: string,
  patch: {
    readonly steps?: readonly ExtensionScriptStep[];
    readonly parameters?: ExtensionParameterSchema | null;
  },
): ScriptLibraryScript {
  const tree = getScriptLibraryTree();
  const index = tree.scripts.findIndex((script) => script.id === id);
  if (index < 0) {
    throw new Error("Script library entry was not found");
  }
  const current = tree.scripts[index];
  const steps = patch.steps === undefined ? current.steps : normalizeStoredSteps(patch.steps);
  if (patch.steps !== undefined && steps === undefined) {
    throw new Error("Script steps must contain only step records");
  }
  const parameters =
    patch.parameters === undefined
      ? current.parameters
      : patch.parameters === null
        ? undefined
        : normalizeScriptParameterSchema(patch.parameters);
  const next: ScriptLibraryScript = Object.freeze({
    id: current.id,
    name: current.name,
    folderId: current.folderId,
    ...(steps === undefined ? {} : { steps }),
    ...(parameters === undefined ? {} : { parameters }),
  });
  const scripts = [...tree.scripts];
  scripts[index] = next;
  writeTree({ ...tree, scripts });
  return next;
}
