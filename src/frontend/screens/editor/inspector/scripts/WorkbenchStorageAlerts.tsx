/**
 * Project-scoped storage hydration hook and explicit durability/error alert
 * banners shared by the Script Studio workbench and the runnable Scripts pane.
 */
import { useEffect, useSyncExternalStore } from "react";
import { editorProjectId } from "../../../../../core/edit/state/publishedValues.ts";
import type { WorkbenchStorageStatus } from "../../../../../core/global/library/workbenchScripts.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { hydrateWorkbenchScriptLibrary } from "./scriptLibrary.ts";

/** Hydrate durable workbench scripts whenever the active chart project changes. */
export function useWorkbenchProjectHydration(): void {
  const projectId = useSyncExternalStore(
    editorProjectId.subscribe,
    editorProjectId.get,
    editorProjectId.get,
  );
  useEffect(() => {
    void hydrateWorkbenchScriptLibrary({ projectId: projectId || undefined });
  }, [projectId]);
}

/** Surface explicit storage write failures or non-durable fallback notices. */
export function WorkbenchStorageAlerts({
  storageFailed,
  storageStatus,
}: {
  readonly storageFailed: boolean;
  readonly storageStatus: WorkbenchStorageStatus;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(storageFailed || Boolean(storageStatus.lastError)) && (
        <p role="alert" className="redux-script-library-alert">
          {t("workspace.scripts.studio.library.storageFailed")}
        </p>
      )}
      {!storageStatus.durable && (
        <p role="status" className="redux-script-library-alert">
          {t("workspace.scripts.studio.library.storageDegraded")}
        </p>
      )}
    </>
  );
}
