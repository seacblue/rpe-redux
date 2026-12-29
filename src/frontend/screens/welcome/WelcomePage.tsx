/**
 * The home screen.
 *
 * It composes the page header, the chart project, and the permanent detail
 * column. The detail column stays mounted through loading, empty, and failed
 * reads, so the two-column grid never collapses or snaps in after the first
 * read; it shows the borderless welcome panel until the user selects a chart.
 * Selection is owned here because the detail pane and the list are siblings,
 * while opening, exporting, and deleting stay with the page-level floating
 * actions.
 * Clicking the selected chart again clears it and restores the welcome panel.
 * Files dropped on the window are imported by the desktop lifecycle, which
 * broadcasts its drag state here for the drop overlay.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
} from "react";
import { useTranslation } from "../../../i18n/react.ts";
import { Icon } from "../../../design/components/icon/Icon.tsx";
import { FILE_DRAG_EVENT, type FileDragEventDetail } from "../../../core/shell/shellEventNames.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import { WelcomeSettings } from "./WelcomeSettings.tsx";
import { WelcomeJoin } from "./WelcomeJoin.tsx";
import { RpeImportReviewDialog } from "./RpeImportReviewDialog.tsx";
import { ProjectPanel } from "./projects/ProjectPanel.tsx";
import { ProjectDetail } from "./projects/ProjectDetail.tsx";
import { ProjectFloatingActions } from "./projects/ProjectActions.tsx";
import { buildProjectEntries, type ProjectEntry } from "./projects/projectEntries.ts";
import {
  projectDetailState,
  nextProjectSelection,
  resolveProjectSelection,
} from "./projects/projectDetailState.ts";
import { getHomeProjectCardsSnapshot, subscribeHomeProjectCards } from "./homeProjectCards.ts";
import {
  getEditorVisibility,
  subscribeToEditorVisibility,
} from "../../../core/edit/state/visibility.ts";
import { createNewChartFromMedia } from "../editor/workspace/document/lifecycle/service.ts";
import { mediaKindForFileName } from "../editor/chartMetadata/mediaFile.ts";

/** Wait briefly before replacing the full-window welcome backdrop during key repeat. */
const WELCOME_COVER_SETTLE_MS = 180;

/** Home screen composing the selected-chart card and the chart project. */
export function WelcomePage({ onCoverUrlChange }: { onCoverUrlChange: (url: string) => void }) {
  const { t } = useTranslation();
  const editorVisibility = useSyncExternalStore(
    subscribeToEditorVisibility,
    getEditorVisibility,
    getEditorVisibility,
  );
  const cards = useSyncExternalStore(
    subscribeHomeProjectCards,
    getHomeProjectCardsSnapshot,
    getHomeProjectCardsSnapshot,
  );
  const entries = useMemo(() => buildProjectEntries(cards), [cards]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selectedKeyRef = useRef<string | null>(null);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [handledRemoveFailure, setHandledRemoveFailure] = useState(0);
  const removeFailure = cards?.removeFailure ?? null;
  useLayoutEffect(() => {
    selectedKeyRef.current = selectedKey;
  }, [selectedKey]);
  if (removeFailure && removeFailure.nonce !== handledRemoveFailure) {
    // A refused delete leaves the chart in place. Put the selection back on it
    // so the failure has a visible target and the user can retry in place.
    setHandledRemoveFailure(removeFailure.nonce);
    const failedKey = `project:${removeFailure.projectId}`;
    setSelectedKey(failedKey);
    setArmedKey(null);
  }
  // Selection stays explicit: a populated project starts on the welcome panel
  // rather than an implied first chart. Preview audio also waits for an
  // explicit click so entering the home screen never starts sound on its own.
  const selected = useMemo(
    () => resolveProjectSelection(entries, selectedKey),
    [entries, selectedKey],
  );
  const detailState = projectDetailState(entries, selected);
  const previewArmed = selected !== null && armedKey === selected.key;
  /** Applies a list selection without recreating the callback on every chart. */
  const handleSelect = useCallback((key: string, preview: boolean) => {
    const nextKey = nextProjectSelection(selectedKeyRef.current, key, preview);
    selectedKeyRef.current = nextKey;
    setSelectedKey(nextKey);
    setArmedKey(nextKey !== null && preview ? nextKey : null);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(
      () => onCoverUrlChange(selected?.cover ?? ""),
      WELCOME_COVER_SETTLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [onCoverUrlChange, selected?.cover]);
  useEffect(() => {
    const onDragState = (event: Event): void => {
      const detail = (event as CustomEvent<FileDragEventDetail | string>).detail;
      const state = typeof detail === "string" ? detail : detail?.type;
      setDraggingFiles(state === "enter" || state === "over");
    };
    window.addEventListener(FILE_DRAG_EVENT, onDragState);
    return () => window.removeEventListener(FILE_DRAG_EVENT, onDragState);
  }, []);
  /** Accept browser file drags when the page is running without the desktop host. */
  const handleBrowserDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (isDesktop()) {
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDraggingFiles(true);
  }, []);
  /** Creates a chart from the first browser-dropped media file. */
  const handleBrowserDrop = useCallback((event: DragEvent<HTMLElement>) => {
    if (isDesktop()) {
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    setDraggingFiles(false);
    if (!file || !mediaKindForFileName(file.name)) {
      return;
    }
    void createNewChartFromMedia(file).catch((error: unknown) => {
      console.error("Could not create a chart from dropped media", error);
    });
  }, []);
  /** Opens the selected entry through the page-level floating action. */
  const openEntry = (entry: ProjectEntry) => {
    cards?.onOpenProject(entry.source.project.id);
  };
  /** Exports the selected entry to a user-chosen chart file. */
  const exportEntry = (entry: ProjectEntry) => {
    cards?.onExportProject(entry.source.project.id);
  };
  /** Asks for confirmation before removing the selected entry. */
  const deleteEntry = (entry: ProjectEntry) => {
    cards?.onDelete(entry.source.project);
  };
  return (
    <main
      id="home"
      className="redux-home-page"
      hidden={!editorVisibility.atHome}
      onDragOver={handleBrowserDragOver}
      onDragLeave={() => {
        if (!isDesktop()) {
          setDraggingFiles(false);
        }
      }}
      onDrop={handleBrowserDrop}
    >
      <div className="redux-welcome">
        <header className="redux-welcome-header">
          <div className="redux-welcome-actions">
            <WelcomeSettings />
          </div>
        </header>
        <div className="redux-welcome-join">
          <WelcomeJoin />
        </div>
        <div className="redux-welcome-columns" data-detail={detailState} data-layout="fixed">
          <ProjectPanel
            selectedKey={selected?.key ?? null}
            openingProjectId={cards?.openingProjectId ?? null}
            onSelect={handleSelect}
          />
          <div className="redux-welcome-side">
            <ProjectDetail
              entry={selected}
              entries={entries}
              loading={!cards || cards.phase === "loading"}
              visible={editorVisibility.atHome}
              preview={previewArmed}
            />
          </div>
        </div>
        <ProjectFloatingActions
          entry={selected}
          opening={Boolean(cards?.openingProjectId)}
          onOpen={openEntry}
          onExport={exportEntry}
          onDelete={deleteEntry}
        />
      </div>
      {draggingFiles && editorVisibility.atHome && (
        <div className="redux-welcome-drop" role="status" aria-live="polite">
          <div className="redux-welcome-drop-card">
            <span className="redux-welcome-drop-icon" aria-hidden="true">
              <Icon name="open" size={24} />
            </span>
            <strong>{t("workspace.welcome.drop.title")}</strong>
          </div>
        </div>
      )}
      <RpeImportReviewDialog />
    </main>
  );
}
