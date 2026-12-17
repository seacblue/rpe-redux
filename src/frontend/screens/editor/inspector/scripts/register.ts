/**
 * Registers the single Extension Scripts inspector page, its read-only
 * workbench expansion, its tool/sidebar routes, and the global parameter host.
 *
 * The host is disposed together with the pane contributions, including under hot
 * reload.
 */
import { registerInspectorPanel } from "../controller.ts";
import { registerInspectorSidebar, registerInspectorTool } from "../inspectorShell.ts";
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
  component: ScriptWorkbenchPanel,
  layout: "custom",
  label: "editorPanels.scripts.title",
  icon: "extension",
  tutorial: INSPECTOR_TUTORIALS.scripts,
  workspaceMode: "scripts",
  manualExpansion: false,
  editsChart: true,
});
const scriptWorkbenchMode: WorkspaceModeDefinition = {
  id: "scripts",
  order: 70,
  label: "editorPanels.scripts.title",
  icon: "extension",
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
const unregister = () => {
  disposeParameterFormHost();
  disposeDivider();
  disposeSidebar();
  disposeTool();
  disposePanel();
  disposeMode();
};

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
