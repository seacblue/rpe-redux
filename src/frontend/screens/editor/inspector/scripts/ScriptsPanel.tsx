/**
 * Lists Extension scripts in the Scripts inspector with the workbench's
 * foldered single-line rows; opening a row selects it and expands the workbench.
 */
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { ExtensionScriptList } from "./ExtensionScriptList.tsx";
import { openScriptWorkbench } from "./scriptWorkbenchSelection.ts";

/** Inspector panel listing runnable Extension-provided scripts. */
export function ScriptsPanel() {
  const runtime = useEditorRuntime();
  return (
    <section className="redux-scripts-panel">
      <ExtensionScriptList
        selectedId={null}
        onOpen={(script) => openScriptWorkbench(script, runtime)}
      />
    </section>
  );
}
