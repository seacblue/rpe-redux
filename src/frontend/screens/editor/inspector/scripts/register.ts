/**
 * Registers the Extension scripts pane, the read-only script workbench, its
 * inspector tools/sidebar routes, and the global parameter-dialog host.
 *
 * The host is disposed together with the pane contributions, including under hot
 * reload.
 */
import { registerInspectorPanel } from "../controller.ts";
import { registerInspectorSidebar, registerInspectorTool } from "../inspectorShell.ts";
import { ScriptsPanel } from "./ScriptsPanel.tsx";
import { ScriptWorkbenchPanel } from "./ScriptWorkbenchPanel.tsx";
import { installParameterFormHost } from "./ParameterForm.tsx";
import { registerSidebarDivider } from "../../../../../core/shell/registries/sidebar.ts";
import { INSPECTOR_TUTORIALS } from "../tutorials.ts";
import {
  registerWorkspaceMode,
  type WorkspaceModeDefinition,
} from "../../workspace/container/workspaceModes.ts";

// The parameter dialog is a global host owned by this pane's feature: a
// shortcut can run a script without this pane being mounted.
const disposeParameterFormHost = installParameterFormHost();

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
  component: ScriptWorkbenchPanel,
  layout: "custom",
  label: "editorPanels.scripts.workbench.title",
  icon: "layout",
  workspaceMode: "script-workbench",
  editsChart: true,
});
const scriptWorkbenchMode: WorkspaceModeDefinition = {
  id: "script-workbench",
  order: 70,
  label: "editorPanels.scripts.workbench.title",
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
  id: "workspace.scripts.workbench",
  label: "editorPanels.scripts.workbench.title",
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
  label: "editorPanels.scripts.workbench.title",
  domId: "script-workbench-pane",
});

const unregister = () => {
  disposeParameterFormHost();
  disposeDivider();
  disposeWorkbenchSidebar();
  disposeSidebar();
  disposeWorkbenchTool();
  disposeTool();
  disposeWorkbenchPanel();
  disposePanel();
  disposeMode();
};

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
