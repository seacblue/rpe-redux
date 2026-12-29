/** Registers the non-modal export Inspector page, toolbar command, and sidebar route. */
import { registerInspectorPanel } from "../controller.ts";
import { registerInspectorSidebar, registerInspectorTool } from "../inspectorShell.ts";
import { ExportPanel } from "./ExportPanel.tsx";

const disposePanel = registerInspectorPanel({
  id: "export",
  component: ExportPanel,
  label: "editor.dialogs.exportDialog.title",
  icon: "export",
  editsChart: false,
  layout: "custom",
});
const disposeTool = registerInspectorTool({
  id: "editor.export.open",
  panelId: "export",
  order: 35,
  label: "editor.dialogs.exportDialog.title",
  icon: "export",
});
const disposeSidebar = registerInspectorSidebar({
  id: "export",
  // Keep document export directly below the chart-rendering destination.
  order: 130,
  panelId: "export",
  icon: "export",
  label: "editor.dialogs.exportDialog.title",
  domId: "export-pane",
});

const unregister = () => {
  disposeSidebar();
  disposeTool();
  disposePanel();
};

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
