/**
 * Registers the AI sessions inspector pane, its tool action, and its sidebar
 * entry. The pane groups external AI requests and operations by MCP session.
 */
import { registerInspectorPanel } from "../controller.ts";
import { registerInspectorSidebar, registerInspectorTool } from "../inspectorShell.ts";
import { AiSessionsPanel } from "./AiSessionsPanel.tsx";

const disposePanel = registerInspectorPanel({
  id: "ai",
  component: AiSessionsPanel,
  label: "workspace.ai.title",
  icon: "bot",
  editsChart: true,
});
const disposeTool = registerInspectorTool({
  panelId: "ai",
  id: "workspace.ai.open",
  label: "workspace.ai.title",
  icon: "bot",
  order: 295,
});
const disposeSidebar = registerInspectorSidebar({
  id: "ai",
  order: 93,
  panelId: "ai",
  icon: "bot",
  label: "workspace.ai.title",
  domId: "ai-sessions-pane",
});

const unregister = () => {
  disposeSidebar();
  disposeTool();
  disposePanel();
};

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
