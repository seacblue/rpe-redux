/**
 * Registers the runnable scripts pane, the separate script workbench, their
 * tools/sidebar routes, and the global parameter-dialog host.
 *
 * The host is disposed together with the pane contributions, including under hot
 * reload.
 */
import { openPane, registerInspectorPanel } from "../controller.ts";
import { registerInspectorSidebar, registerInspectorTool } from "../inspectorShell.ts";
import { ScriptStudioPanel, ScriptsPanel } from "./ScriptsPanel.tsx";
import { installParameterFormHost } from "./ParameterForm.tsx";
import { installMacroWorkbenchBridge } from "./scriptLibrary.ts";
import { registerSidebarDivider } from "../../../../../core/shell/registries/sidebar.ts";
import { INSPECTOR_TUTORIALS } from "../tutorials.ts";
import {
  registerWorkspaceMode,
  type WorkspaceModeDefinition,
} from "../../workspace/container/workspaceModes.ts";

// The parameter dialog is a global host owned by this pane's feature: a
// shortcut can run a script without this pane being mounted.
const disposeParameterFormHost = installParameterFormHost();
const disposeMacroWorkbenchBridge = installMacroWorkbenchBridge(() => {
  openPane("script-workbench");
});

const disposePanel = registerInspectorPanel({
  id: "scripts",
  component: ScriptsPanel,
  label: "editorPanels.scripts.title",
  icon: "extension",
  tutorial: INSPECTOR_TUTORIALS.scripts,
  editsChart: true,
});
const disposeWorkbenchPanel = registerInspectorPanel({
  id: "script-workbench",
  component: ScriptStudioPanel,
  layout: "custom",
  label: "workspace.scripts.studio.title",
  icon: "layout",
  editsChart: true,
  workspaceMode: "script-workbench",
});
const scriptWorkbenchMode: WorkspaceModeDefinition = {
  id: "script-workbench",
  order: 70,
  label: "workspace.scripts.studio.title",
  icon: "layout",
  requiresDocument: true,
};
const disposeMode = registerWorkspaceMode(scriptWorkbenchMode);
const disposeTool = registerInspectorTool({
  panelId: "scripts",
  id: "workspace.scripts.open",
  label: "editorPanels.scripts.title",
  icon: "extension",
  order: 280,
  separatorBefore: true,
});
const disposeWorkbenchTool = registerInspectorTool({
  panelId: "script-workbench",
  id: "workspace.scripts.studio.open",
  label: "workspace.scripts.studio.title",
  icon: "layout",
  order: 285,
  separatorBefore: true,
});
const disposeDivider = registerSidebarDivider({
  kind: "divider",
  id: "scripts.divider",
  order: 75,
});
const disposeSidebar = registerInspectorSidebar({
  id: "scripts",
  order: 80,
  panelId: "scripts",
  icon: "extension",
  label: "editorPanels.scripts.title",
  domId: "scripts-pane",
});
const disposeWorkbenchSidebar = registerInspectorSidebar({
  id: "script-workbench",
  order: 85,
  panelId: "script-workbench",
  icon: "layout",
  label: "workspace.scripts.studio.title",
  domId: "script-workbench-pane",
});

const unregister = () => {
  disposeMacroWorkbenchBridge();
  disposeParameterFormHost();
  disposeDivider();
  disposeWorkbenchSidebar();
  disposeWorkbenchTool();
  disposeWorkbenchPanel();
  disposeSidebar();
  disposeTool();
  disposePanel();
  disposeMode();
};

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
