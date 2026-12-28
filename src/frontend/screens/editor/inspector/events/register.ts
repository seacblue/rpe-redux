/**
 * Owns the Inspector registration seam for the events pane.
 *
 * The view remains responsible for rendering; this module contributes the
 * panel to the discovered registry without adding a shell import.
 */
import { registerInspectorPanel } from "../controller.ts";
import { EventsPanel } from "./EventsPanel.tsx";
import { INSPECTOR_TUTORIALS } from "../tutorials.ts";
import { loadEventInspectorView } from "./eventInspector.ts";
import { loadShaderInspectorView } from "./shader/shaderInspector.ts";

// Start both view chunks with the pane registration. A selection then finds the
// component on hand and publishes in the same commit as the click, instead of
// painting the previous selection while a chunk arrives. A failed load stays
// silent here; the next selection retries it and reports the error.
void loadEventInspectorView().catch(() => {});
void loadShaderInspectorView().catch(() => {});

const unregister = registerInspectorPanel({
  id: "events",
  component: EventsPanel,
  label: "chrome.pane.events",
  icon: "sliders",
  tutorial: INSPECTOR_TUTORIALS.events,
  editsChart: true,
});

if (import.meta.hot) {
  import.meta.hot.dispose(unregister);
}
