/** Registers the macro recorder as a sidebar pane and an expanded workspace mode. */
import {
  registerWorkspaceMode,
  type WorkspaceModeDefinition,
} from "../../../editor/workspace/container/workspaceModes.ts";
import { registerInspectorPanel } from "../../../editor/inspector/controller.ts";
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

const disposeMode = registerWorkspaceMode(mode);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeMode();
    disposePanel();
  });
}
