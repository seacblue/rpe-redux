/** Registers the macro recorder as a sidebar pane, tool action, and expanded workspace mode. */
import {
  registerWorkspaceMode,
  type WorkspaceModeDefinition,
} from "../../../editor/workspace/container/workspaceModes.ts";
import { registerInspectorPanel } from "../../../editor/inspector/controller.ts";
import {
  registerInspectorSidebar,
  registerInspectorTool,
} from "../../../editor/inspector/inspectorShell.ts";
import { MacroRecorderPanel } from "./MacroRecorderPanel.tsx";

const mode: WorkspaceModeDefinition = {
  id: "macro-recorder",
  order: 60,
  label: "editorPanels.macroRecorder.title",
  icon: "clapperboard",
  requiresDocument: true,
};

const disposePanel = registerInspectorPanel({
  id: "macro-recorder",
  component: MacroRecorderPanel,
  layout: "split",
  label: "editorPanels.macroRecorder.title",
  icon: "clapperboard",
  workspaceMode: "macro-recorder",
});

const disposeSidebar = registerInspectorSidebar({
  id: "macro-recorder",
  order: 87,
  panelId: "macro-recorder",
  icon: "clapperboard",
  label: "editorPanels.macroRecorder.title",
  domId: "macro-recorder-pane",
});

const disposeTool = registerInspectorTool({
  panelId: "macro-recorder",
  id: "workspace.macroRecorder.open",
  label: "editorPanels.macroRecorder.title",
  icon: "clapperboard",
  order: 287,
});

const disposeMode = registerWorkspaceMode(mode);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeMode();
    disposeTool();
    disposeSidebar();
    disposePanel();
  });
}
