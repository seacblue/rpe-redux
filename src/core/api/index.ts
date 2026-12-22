/**
 * Owns the host facade assembled from the owning registries and editor services.
 *
 * Internal features register through those owners. Packaged Extensions receive
 * a capability-gated view through one owner-scoped Redux facade; the full facade is installed
 * as `window.redux` only by the development server, debug builds, and attached
 * automation. This module is the compatibility boundary for that surface.
 *
 * Minimal browser usage:
 * ```js
 * window.redux.values.getHandle("editor.rate").get();
 * window.redux.playback.play(12);
 * console.log(window.redux.playback.state().value);
 * ```
 *
 * Adding a handle is an API compatibility decision: an additive change keeps
 * the application version, while a change to an existing shape or meaning is a
 * breaking change and raises the application MAJOR version.
 */
import { contextMenu as contextMenuApi } from "./contextMenu.ts";
import { project as projectApi } from "./project.ts";
import { settings as settingsApi } from "./settings.ts";
import { shortcuts as shortcutsApi } from "./shortcuts.ts";
import { sidebar as sidebarApi } from "./sidebar.ts";
import { toolbar as toolbarApi } from "./toolbar.ts";
import { values as valuesApi } from "./values.ts";
import { playback as playbackFacade } from "./playback.ts";
import { selection as selectionApi } from "./selection.ts";
import { document as documentApi } from "./document.ts";
import { chart as chartApi } from "./chart.ts";
import { beats as beatsApi } from "./beats.ts";
import { transaction as transactionApi } from "./transaction.ts";
import { diagnostics as diagnosticsApi } from "./diagnostics.ts";
import { extensions as extensionsApi } from "./extensions.ts";
import { hitTest as hitTestApi } from "./hitTest.ts";
import { previewWithMedia as previewApi } from "./preview.ts";
import { theme as themeApi } from "./theme.ts";
import { help as helpApi } from "./help.ts";
import { extendFieldsApi } from "./extendFields.ts";
import { layout as layoutApi } from "./layout.ts";
import { scripts as scriptsApi } from "./scripts.ts";
import { connectScriptsApi } from "./scripts.ts";
import { schema as schemaApi } from "./schema.ts";
import { shader as shaderApi } from "./shader.ts";
import { BUILD_APP_VERSION } from "../platform/buildInfo.ts";
import { guardDevFacade } from "../dev/apiGuard.ts";

export {
  GLOBAL_API,
  PLUGIN_API,
  SCRIPT_API,
  apiCatalogue,
  apiLayerForPath,
  assertApiLayerHierarchy,
  type ApiCatalogueEntry,
  type ApiLayer,
  type GlobalApi,
  type PluginApi,
  type ScriptApi,
} from "./layers.ts";

export const settings = settingsApi;
export const shortcuts = shortcutsApi;
export const toolbar = toolbarApi;
export const sidebar = sidebarApi;
export const contextMenu = contextMenuApi;
export const values = valuesApi;
export const playback = playbackFacade;
export const project = projectApi;
export const selection = selectionApi;
export const document = documentApi;
export const chart = chartApi;
export const beats = beatsApi;
export const transaction = transactionApi;
export const diagnostics = diagnosticsApi;
export const extensions = extensionsApi;
export const hitTest = hitTestApi;
export const preview = previewApi;
export const theme = themeApi;
export const help = helpApi;
export const extendFields = extendFieldsApi;
export const layout = layoutApi;
export const scripts = scriptsApi;
export const schema = schemaApi;
export const shader = shaderApi;

/** The complete host facade shared by every public handle. */
export const redux = Object.freeze({
  /** The application version; the only version this contract exposes. */
  get version(): string {
    return BUILD_APP_VERSION;
  },
  settings,
  shortcuts,
  toolbar,
  sidebar,
  contextMenu,
  values,
  playback,
  project,
  selection,
  document,
  chart,
  beats,
  transaction,
  diagnostics,
  extensions,
  hitTest,
  preview,
  theme,
  help,
  extendFields,
  layout,
  scripts,
  schema,
  shader,
});

/** The complete public facade type; feature contracts stay with their handles. */
export type ReduxApi = typeof redux;
connectScriptsApi(() => redux);

declare global {
  interface Window {
    redux?: ReduxApi;
  }
}

/** Install the stable plugin-facing API on the browser window. */
export function installReduxApi(target: Window = window): void {
  // The global handle exists only for the browser dev server and the debug
  // build that smoke/automation starts. Packaged Extensions use their gated
  // context API, and release builds receive no global.
  const debugBuild =
    import.meta.env?.DEV === true ||
    (globalThis as { __REDUX_TEST_API__?: unknown }).__REDUX_TEST_API__ === true;
  if (!debugBuild) {
    return;
  }
  // The property is installed once and is neither writable nor configurable, so
  // every consumer keeps seeing the same host contract.
  if (Object.hasOwn(target, "redux")) {
    return;
  }
  Object.defineProperty(target, "redux", {
    configurable: false,
    enumerable: true,
    writable: false,
    // The global exists only in development and debug builds, so the developer
    // guard stays off the released path. It rebuilds the frozen facade rather
    // than proxying it, because wrapped values would violate Proxy invariants.
    value: guardDevFacade(redux),
  });
}
