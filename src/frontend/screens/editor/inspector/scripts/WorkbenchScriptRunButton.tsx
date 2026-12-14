/**
 * Run action buttons shared by the Script Studio workbench and the runnable
 * Scripts panel, routing workbench-local scripts and edited drafts through
 * `scriptRegistry.run(..., { programOverride })`.
 */
import { useEffect, useSyncExternalStore } from "react";
import { editorProjectId } from "../../../../../core/edit/state/publishedValues.ts";
import type { ExtensionScriptSnapshot } from "../../../../../core/extensions/scripts.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import type { WorkbenchStorageStatus } from "../../../../../core/global/library/workbenchScripts.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { rememberedOrDefaultParameterValues, requestParameterValues } from "./ParameterForm.tsx";
import {
  hydrateWorkbenchScriptLibrary,
  runRegisteredScriptWithWorkbenchDraft,
  runWorkbenchLocalScript,
  type LibraryScript,
} from "./scriptLibrary.ts";

/** Hydrate workbench scripts whenever the active chart project changes. */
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

/** Read the local script id used by the parameter preference store. */
export function localScriptId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Run one registered script, honoring active workbench draft overrides via `programOverride`. */
export function ScriptRunButton({
  script,
  draftSteps,
  onError,
  className = "redux-script-workbench-run",
}: {
  script: ExtensionScriptSnapshot;
  draftSteps?: readonly ExtensionScriptStep[];
  onError?: (reason: string | null) => void;
  className?: string;
}) {
  const { t, tRaw } = useTranslation();
  const run = async () => {
    onError?.(null);
    let result;
    if (!script.parameters) {
      result = await runRegisteredScriptWithWorkbenchDraft(script, undefined, { draftSteps });
    } else {
      const scriptId = localScriptId(script);
      const values = await requestParameterValues({
        owner: script.owner,
        scriptId,
        schema: script.parameters,
        translations: script.manifest.translations,
        initialValues: rememberedOrDefaultParameterValues(
          script.owner,
          scriptId,
          script.parameters,
        ),
        title: t("workspace.scripts.parameters.title", { script: tRaw(script.label) }),
      });
      if (!values) {
        return;
      }
      result = await runRegisteredScriptWithWorkbenchDraft(script, values, { draftSteps });
    }
    if (!result.ok) {
      onError?.(result.reason);
    }
  };
  return (
    <IconButton
      className={className}
      icon="playbackPlay"
      size="md"
      variant="ghost"
      label={t("workspace.scripts.run")}
      onClick={(event) => {
        event.stopPropagation();
        void run();
      }}
    />
  );
}

/** Run either a workbench-local script or a registered script draft from the studio header. */
export function WorkbenchHeaderRunButton({
  localScript,
  selectedScript,
  draftSteps,
  onError,
}: {
  localScript?: LibraryScript;
  selectedScript?: ExtensionScriptSnapshot;
  draftSteps?: readonly ExtensionScriptStep[];
  onError: (reason: string | null) => void;
}) {
  const { t } = useTranslation();
  if (localScript) {
    return (
      <IconButton
        icon="playbackPlay"
        size="small"
        variant="ghost"
        className="redux-script-library-run"
        data-workbench-run="local"
        label={t("workspace.scripts.studio.library.run")}
        onClick={() => {
          onError(null);
          void runWorkbenchLocalScript(localScript).then((result) => {
            if (!result.ok) {
              onError(result.reason);
            }
          });
        }}
      />
    );
  }
  if (!selectedScript) {
    return null;
  }
  return (
    <ScriptRunButton
      script={selectedScript}
      draftSteps={draftSteps}
      onError={onError}
      className="redux-script-library-run"
    />
  );
}

/** Surface explicit storage failures or non-durable fallback notices in the workbench. */
export function WorkbenchStorageAlerts({
  storageFailed,
  storageStatus,
}: {
  storageFailed: boolean;
  storageStatus: WorkbenchStorageStatus;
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
