/**
 * Property face for the selected chart element.
 *
 * The line panel owns selection and mutations; this component keeps the large
 * conditional detail surface out of the panel composition file.
 */
import type { ReactNode } from "react";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import type { BlockArea } from "../../../../../core/global/chart/noise/blockArea.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import type { MediaElement } from "../../../../../core/global/chart/media/mediaElement.ts";
import type { MediaElementPatch } from "../../../../../core/edit/media/mediaElementEdits.ts";
import { t } from "../../../../../i18n/index.ts";
import { InspectorEmpty } from "../../../editor/inspector/InspectorEmpty.tsx";
import { LineFolderPanel } from "./LineFolderPanel.tsx";
import { ElementFolderPanel } from "./ElementFolderPanel.tsx";
import { MediaElementInspector } from "./MediaElementInspector.tsx";
import { NoiseAreaInspector } from "./NoiseAreaInspector.tsx";
import type { ChartElementKind } from "./LinePanel.tsx";
import type { ElementGroupKind } from "../../../../../core/global/chart/elementGroups.ts";

/** Props for the selected-element detail surface. */
export interface LinePanelPropertyFaceProps {
  elementKind: ChartElementKind;
  selectedMediaElement?: MediaElement;
  textures: readonly { name: string; url: string }[];
  onUpdateMediaElement(id: ChartObjectId, patch: MediaElementPatch): void;
  notify(message: string, kind?: string): void;
  selectedBlockArea?: BlockArea;
  activeBlockAreaKey: string | null;
  session: EditorSession;
  selectedBlockAreaIndex: number;
  folderGroup: number | null;
  folderLabel: string;
  elementFolderKind: ElementGroupKind | null;
  elementFolderGroup: number | null;
  elementFolderLabel: string;
  chart: Chart;
  onRenameGroup(group: number, name: string): boolean;
  onRenameElementFolder(kind: ElementGroupKind, group: number, name: string): boolean;
  lineProperties: ReactNode;
  combination: ReactNode;
  selectionKey: string;
}

/** Render the media, noise, folder, or judge-line property face. */
export function LinePanelPropertyFace({
  elementKind,
  selectedMediaElement,
  textures,
  onUpdateMediaElement,
  notify,
  selectedBlockArea,
  activeBlockAreaKey,
  session,
  selectedBlockAreaIndex,
  folderGroup,
  folderLabel,
  elementFolderKind,
  elementFolderGroup,
  elementFolderLabel,
  chart,
  onRenameGroup,
  onRenameElementFolder,
  lineProperties,
  combination,
  selectionKey,
}: LinePanelPropertyFaceProps): React.JSX.Element {
  if (elementKind === "mediaElements") {
    return selectedMediaElement ? (
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.mediaElement.inspectorTitle")}
        key={`media-element:${selectedMediaElement.id}`}
      >
        <MediaElementInspector
          element={selectedMediaElement}
          resources={textures}
          onUpdate={(patch) => {
            if (selectedMediaElement.id) {
              onUpdateMediaElement(selectedMediaElement.id, patch);
            }
          }}
          onEditOnStage={() => notify(t("editorPanels.mediaElement.editOnStage"), "info")}
        />
      </section>
    ) : elementFolderKind === "mediaElements" && elementFolderGroup !== null ? (
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.mediaElement.groupTitle")}
        key={`media-folder-properties:${elementFolderGroup}:${elementFolderLabel}`}
      >
        <ElementFolderPanel
          chart={chart}
          kind="mediaElements"
          group={elementFolderGroup}
          label={elementFolderLabel}
          onRename={(name) => onRenameElementFolder("mediaElements", elementFolderGroup, name)}
        />
      </section>
    ) : (
      <InspectorEmpty>{t("editorPanels.mediaElement.empty")}</InspectorEmpty>
    );
  }

  if (selectedBlockArea && activeBlockAreaKey !== null) {
    return (
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.noiseArea.inspectorTitle")}
        key={`noise-area:${activeBlockAreaKey}`}
      >
        <NoiseAreaInspector
          session={session}
          area={selectedBlockArea}
          areaIndex={selectedBlockAreaIndex}
          areaKey={activeBlockAreaKey}
          notify={notify}
        />
      </section>
    );
  }

  if (folderGroup !== null) {
    return (
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.linePanel.properties")}
        key={`folder-properties:${folderGroup}:${folderLabel}`}
      >
        <LineFolderPanel
          chart={chart}
          group={folderGroup}
          label={folderLabel}
          onRename={(name) => onRenameGroup(folderGroup, name)}
        />
      </section>
    );
  }

  if (elementFolderKind === "noiseAreas" && elementFolderGroup !== null) {
    return (
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.noiseArea.groupTitle")}
        key={`noise-folder-properties:${elementFolderGroup}:${elementFolderLabel}`}
      >
        <ElementFolderPanel
          chart={chart}
          kind="noiseAreas"
          group={elementFolderGroup}
          label={elementFolderLabel}
          onRename={(name) => onRenameElementFolder("noiseAreas", elementFolderGroup, name)}
        />
      </section>
    );
  }

  return (
    <>
      <section
        className="line-panel-properties"
        aria-label={t("editorPanels.linePanel.properties")}
        key={`properties:${selectionKey}:${session.lineIndex}`}
      >
        {lineProperties}
      </section>
      {combination}
    </>
  );
}
