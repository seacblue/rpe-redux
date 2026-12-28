/** Owns the fixed three-layer catalogue for the audited Redux facade. */
import type { ReduxApi } from "./index.ts";
import type { ExtensionCapability } from "../extensions/capabilities.ts";

/** The only public API layers, ordered from broadest to narrowest. */
export type ApiLayer = "global" | "plugin" | "script";

/** One audited root handle and the capability required to enter it. */
export interface ApiCatalogueEntry {
  readonly path: string;
  readonly requires: readonly ExtensionCapability[];
  /** When true, any listed capability opens the root rather than all of them. */
  readonly anyOf?: boolean;
}

/** The complete host facade used by internal code and development automation. */
export type GlobalApi = ReduxApi;

/** The fixed host handles that `gateExtensionApi` may expose to a package. */
export type PluginApi = Pick<
  ReduxApi,
  | "version"
  | "chart"
  | "beats"
  | "schema"
  | "transaction"
  | "selection"
  | "document"
  | "project"
  | "playback"
  | "toolbar"
  | "sidebar"
  | "contextMenu"
  | "settings"
  | "values"
  | "shortcuts"
  | "diagnostics"
  | "hitTest"
  | "preview"
  | "shader"
  | "theme"
  | "layout"
  | "help"
  | "extendFields"
> & {
  /** Return the capabilities granted to the current plugin owner. */
  readonly capabilities: () => readonly ExtensionCapability[];
};

/** The independent script surface; scripts cannot register plugins or inspect host administration. */
export type ScriptApi = Pick<
  PluginApi,
  "version" | "chart" | "beats" | "schema" | "selection" | "transaction"
>;

const readChart = ["chart.read"] as const satisfies readonly ExtensionCapability[];
const readSelection = ["selection.read"] as const satisfies readonly ExtensionCapability[];
const writeChart = ["chart.write"] as const satisfies readonly ExtensionCapability[];

/** Fixed script inventory. Keep this list aligned with the script execution contract. */
export const SCRIPT_API: readonly ApiCatalogueEntry[] = Object.freeze([
  { path: "version", requires: [] },
  { path: "chart", requires: readChart },
  { path: "beats", requires: readChart },
  { path: "schema", requires: readChart },
  { path: "selection", requires: readSelection },
  { path: "transaction", requires: writeChart },
]);

/** Fixed plugin inventory, including every script entry and only package-safe handles. */
export const PLUGIN_API: readonly ApiCatalogueEntry[] = Object.freeze([
  ...SCRIPT_API,
  { path: "document", requires: ["document.read"] },
  { path: "project", requires: ["project.read"] },
  { path: "playback", requires: ["playback.read"] },
  { path: "toolbar", requires: ["ui.toolbar"] },
  { path: "sidebar", requires: ["ui.sidebar"] },
  { path: "contextMenu", requires: ["ui.contextMenu"] },
  { path: "settings", requires: ["settings"] },
  { path: "values", requires: ["values"] },
  { path: "shortcuts", requires: ["shortcuts"] },
  { path: "diagnostics", requires: ["diagnostics"] },
  { path: "hitTest", requires: ["hitTest.read"] },
  { path: "preview", requires: ["preview.read"] },
  { path: "shader", requires: ["preview.shader"] },
  { path: "theme", requires: ["styles", "ui.theme"], anyOf: true },
  { path: "layout", requires: ["ui.layout"] },
  { path: "help", requires: ["ui.guide"] },
  { path: "extendFields", requires: ["chart.extend-fields"] },
]);

/** Fixed global inventory: the audited facade plus host-only script and Extension management. */
export const GLOBAL_API: readonly ApiCatalogueEntry[] = Object.freeze([
  ...PLUGIN_API,
  { path: "extensions", requires: ["services"] },
  { path: "scripts", requires: ["scripts"] },
]);

const catalogues: Readonly<Record<ApiLayer, readonly ApiCatalogueEntry[]>> = Object.freeze({
  global: GLOBAL_API,
  plugin: PLUGIN_API,
  script: SCRIPT_API,
});

/** Return the audited fixed catalogue for one layer. */
export function apiCatalogue(layer: ApiLayer): readonly ApiCatalogueEntry[] {
  return catalogues[layer];
}

/** Return the narrowest layer that owns a root or dotted method path. */
export function apiLayerForPath(path: string): ApiLayer | undefined {
  const root = path.split(".", 1)[0];
  if (SCRIPT_API.some((entry) => entry.path === root)) {
    return "script";
  }
  if (PLUGIN_API.some((entry) => entry.path === root)) {
    return "plugin";
  }
  if (GLOBAL_API.some((entry) => entry.path === root)) {
    return "global";
  }
  return undefined;
}

/** Verify SCRIPT_API ⊆ PLUGIN_API ⊆ GLOBAL_API and reject duplicate roots. */
export function assertApiLayerHierarchy(): void {
  const sets = new Map<ApiLayer, ReadonlySet<string>>(
    (Object.keys(catalogues) as ApiLayer[]).map((layer) => [
      layer,
      new Set(catalogues[layer].map((entry) => entry.path)),
    ]),
  );
  for (const [child, parent] of [
    ["script", "plugin"],
    ["plugin", "global"],
  ] as const) {
    for (const path of sets.get(child) ?? []) {
      if (!sets.get(parent)?.has(path)) {
        throw new Error(`API layer violation: ${child}.${path} is missing from ${parent}`);
      }
    }
  }
  for (const [layer, entries] of Object.entries(catalogues) as [
    ApiLayer,
    readonly ApiCatalogueEntry[],
  ][]) {
    const paths = new Set<string>();
    for (const entry of entries) {
      if (paths.has(entry.path)) {
        throw new Error(`Duplicate API catalogue entry: ${layer}.${entry.path}`);
      }
      paths.add(entry.path);
      if (!entry.requires.every((capability) => typeof capability === "string")) {
        throw new Error(`Invalid API capability: ${layer}.${entry.path}`);
      }
    }
  }
}

assertApiLayerHierarchy();
