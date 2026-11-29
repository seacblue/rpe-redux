/** Registers the macro recorder as a sidebar pane and an expanded workspace mode. */
import {
  registerWorkspaceMode,
  type WorkspaceModeDefinition,
} from "../../../editor/workspace/container/workspaceModes.ts";
import { registerInspectorPanel } from "../../../editor/inspector/controller.ts";
import { registerInspectorSidebar } from "../../../editor/inspector/inspectorShell.ts";
import {
  getEditorVisibility,
  subscribeToEditorVisibility,
} from "../../../../../core/edit/state/visibility.ts";
import { MacroRecorderPanel } from "./MacroRecorderPanel.tsx";

const hasDocument = {
  get: () => getEditorVisibility().hasDocument,
  subscribe: subscribeToEditorVisibility,
};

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
  order: 60,
  panelId: "macro-recorder",
  icon: "clapperboard",
  label: "editorPanels.macroRecorder.title",
  domId: "macro-recorder-pane",
  visibility: hasDocument,
});

const disposeMode = registerWorkspaceMode(mode);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeMode();
    disposeSidebar();
    disposePanel();
  });
}
