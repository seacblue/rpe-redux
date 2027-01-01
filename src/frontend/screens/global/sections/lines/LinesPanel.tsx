/**
 * Mounts the judge-line list and its detail page for the current snapshot.
 *
 * The compact Inspector shows only one face at a time: the list is the default,
 * and a plain row click, a folder selection, or the multi-selection edit action
 * swaps the surface to its detail page. The expanded task reveals the list
 * column beside the detail column. The property face stays mounted while one
 * selected line is being edited, so a chart commit cannot interrupt a pointer
 * press on the next field; changing the selected line still remounts its
 * uncontrolled fields with fresh defaults. The list stays mounted across
 * commits: folder disclosure, the add-group form, and drag state must survive
 * adding, renaming, or moving lines.
 *
 * The selection itself is shared with the toolbar (`editor.lineSelection`); a
 * selected folder uses `editor.lineFolderGroup` instead and leaves the line
 * selection empty. Media selection uses a separate stable-id value. The modes
 * are mutually exclusive. A multi-line selection is only a set of lines; it does
 * not enable multi-line timeline editing. That switch stays in the multi-line
 * inspector.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { LinePanelView, type ChartElementKind } from "./LinePanel.tsx";
import type { LineInspectorView } from "./LinePanel.tsx";
import { useEditorRuntimeValue } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import type { LinePanelSnapshot } from "./model.ts";
import { lineTreeKey } from "./lineTreeModel.ts";
import {
  bindLineSelectionInvariant,
  setSelectedLineFolder,
  setSelectedLineIndices,
} from "./lineSelectionMode.ts";
import { lineGroupLabels } from "../../../editor/workspace/lineLabels.ts";
import { values } from "../../../../../core/state/values.ts";
import { editorMediaElementSelection } from "../../../../../core/edit/state/publishedValues.ts";
import { OPEN_LINE_PROPERTIES_EVENT } from "../../../../../core/shell/shellEventNames.ts";
import {
  blockAreaSelectionKey,
  clearBlockAreaSelection,
  resolveBlockAreaIndex,
  selectBlockArea,
  selectedBlockAreaId,
} from "../../../../../core/edit/noise/blockAreaSelection.ts";
import { viewControls } from "../../../editor/workspace/runtime/commands/viewControls.ts";
import type { GlobalView } from "../../globalView.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { elementGroupNames } from "../../../../../core/global/chart/elementGroups.ts";
import { useEditingFeature } from "../../../settings/editingCapabilities.ts";

type ElementFolderSelection = {
  readonly kind: "noiseAreas" | "mediaElements";
  readonly group: number;
};

const EMPTY_SELECTION: readonly number[] = Object.freeze([]);
const EMPTY_ID_SELECTION: ReadonlySet<string> = Object.freeze(new Set<string>());

/** The toolbar-owned selection, as indices into the current chart. */
function useSharedLineSelection(): readonly number[] {
  return useSyncExternalStore(
    useCallback((listener) => values.byId.subscribe("editor.lineSelection", listener), []),
    useCallback(
      () => values.byId.get<readonly number[]>("editor.lineSelection") ?? EMPTY_SELECTION,
      [],
    ),
    () => EMPTY_SELECTION,
  );
}

/** The selected folder in folder mode, or null while lines are selected. */
function useSharedLineFolderGroup(): number | null {
  return useSyncExternalStore(
    useCallback((listener) => values.byId.subscribe("editor.lineFolderGroup", listener), []),
    useCallback(() => values.byId.get<number | null>("editor.lineFolderGroup") ?? null, []),
    () => null,
  );
}

/** The selected top-level noise area key, or null while lines or folders are selected. */
function useSharedBlockAreaSelection(): string | null {
  return useSyncExternalStore(
    selectedBlockAreaId.subscribe,
    selectedBlockAreaId.get,
    selectedBlockAreaId.get,
  );
}

/** The media elements selected through the toolbar, or an empty selection. */
function useSharedMediaElementSelection(): readonly ChartObjectId[] {
  return useSyncExternalStore(
    editorMediaElementSelection.subscribe,
    editorMediaElementSelection.get,
    editorMediaElementSelection.get,
  );
}

/** Mounts the line list/detail page for the current snapshot and keeps the toolbar selection in sync. */
export function LinesPanel() {
  const activeInspector = useEditorRuntimeValue((runtime) => runtime.ui.activeInspector, "");
  const previousActiveInspector = useRef(activeInspector);
  const linePanel = useEditorRuntimeValue(
    (runtime) => runtime.ui.linePanel,
    null as LinePanelSnapshot | null,
  );
  const [lineView, setLineView] = useState<LineInspectorView>("lines");
  const [elementKind, setElementKind] = useState<ChartElementKind>("judgeLines");
  const mediaElementsEnabled = useEditingFeature("mediaElements");
  const layout: GlobalView = "list";
  const [collapsedLineGroups, setCollapsedLineGroups] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [collapsedNoiseFolders, setCollapsedNoiseFolders] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [collapsedMediaFolders, setCollapsedMediaFolders] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [noiseFolderGroup, setNoiseFolderGroup] = useState(0);
  const [mediaFolderGroup, setMediaFolderGroup] = useState(0);
  const [selectedElementFolder, setSelectedElementFolder] = useState<ElementFolderSelection | null>(
    null,
  );
  useEffect(() => {
    const previous = previousActiveInspector.current;
    previousActiveInspector.current = activeInspector;
    if (activeInspector === "lines" && previous !== "lines") {
      setLineView("lines");
    }
  }, [activeInspector]);
  const chart = linePanel?.props.session.chart;
  const lineIndex = linePanel?.props.session.lineIndex ?? 0;
  const lines = chart?.judgeLineList ?? [];
  const blockAreas = chart?.blockAreaList ?? [];
  const mediaElementsPresent = (chart?.mediaElementList?.length ?? 0) > 0;
  const mediaElementsAvailable = mediaElementsEnabled || mediaElementsPresent;
  const labels = lineGroupLabels(chart);
  const existing = new Set(lines.map((unused, index) => lineTreeKey(lines, index)));
  const primary = lineTreeKey(lines, lineIndex);
  const sharedSelection = useSharedLineSelection();
  const sharedFolderGroup = useSharedLineFolderGroup();
  const sharedBlockAreaId = useSharedBlockAreaSelection();
  const sharedMediaElementSelection = useSharedMediaElementSelection();
  const selectedMediaElementId = sharedMediaElementSelection[0] ?? null;
  const activeLineView =
    selectedMediaElementId && mediaElementsAvailable
      ? "properties"
      : mediaElementsAvailable
        ? lineView
        : "lines";
  const activeElementKind =
    selectedMediaElementId && mediaElementsAvailable
      ? "mediaElements"
      : mediaElementsAvailable
        ? elementKind
        : "judgeLines";
  const resolvedBlockAreaIndex =
    sharedBlockAreaId !== null ? resolveBlockAreaIndex(chart, sharedBlockAreaId) : -1;
  const selectedBlockAreaKey =
    resolvedBlockAreaIndex >= 0 && blockAreas[resolvedBlockAreaIndex]
      ? blockAreaSelectionKey(blockAreas[resolvedBlockAreaIndex], resolvedBlockAreaIndex)
      : null;
  useEffect(() => {
    if (mediaElementsAvailable) {
      return;
    }
    if (editorMediaElementSelection.get().length > 0) {
      editorMediaElementSelection.set([]);
    }
  }, [mediaElementsAvailable]);
  const selectedFromToolbar = new Set(
    sharedSelection
      .filter((index) => Number.isInteger(index) && index >= 0 && index < lines.length)
      .map((index) => lineTreeKey(lines, index)),
  );
  const present = new Set([...selectedFromToolbar].filter((id) => existing.has(id)));
  // Folder mode is only valid with an empty line selection, so the two modes
  // never describe different selections at the same time.
  const folderGroup =
    selectedBlockAreaKey !== null
      ? null
      : sharedFolderGroup !== null &&
          Number.isInteger(sharedFolderGroup) &&
          sharedFolderGroup >= 0 &&
          sharedFolderGroup < labels.length &&
          sharedSelection.length === 0
        ? sharedFolderGroup
        : null;
  // Selection is derived from stable line ids, not remounted form state. A
  // selection that no longer contains the active line collapses to that line.
  // Folder mode has no selected line, but the active line stays highlighted.
  const selectedLineIds =
    folderGroup !== null ? EMPTY_ID_SELECTION : present.has(primary) ? present : new Set([primary]);

  useEffect(() => {
    // Bind the selection-mode rule before any external writer can set a line
    // selection while the tree is open.
    bindLineSelectionInvariant();
    const showProperties = () => {
      clearBlockAreaSelection();
      setLineView("properties");
    };
    window.addEventListener(OPEN_LINE_PROPERTIES_EVENT, showProperties);
    return () => window.removeEventListener(OPEN_LINE_PROPERTIES_EVENT, showProperties);
  }, []);

  const toggleLineGroup = (name: string) => {
    setCollapsedLineGroups((previous) => {
      const next = new Set(previous);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const changeLineSelection = (ids: ReadonlySet<string>) => {
    clearBlockAreaSelection();
    // Read the session's current chart rather than the render snapshot: a drop
    // commits a reorder immediately before it reports the moved block, so the
    // stable ids must be resolved against the new indices.
    const currentLines = linePanel?.props.session.chart.judgeLineList ?? lines;
    const indexById = new Map(
      currentLines.map((unused, index) => [lineTreeKey(currentLines, index), index] as const),
    );
    const indices = [...ids]
      .map((id) => indexById.get(id))
      .filter((index): index is number => index !== undefined);
    setSelectedLineIndices(indices);
  };

  const selectFolder = (group: number | null) => {
    if (group !== null) {
      clearBlockAreaSelection();
    }
    setSelectedLineFolder(group);
  };

  const selectNoiseArea = (areaKey: string) => {
    setSelectedElementFolder(null);
    const session = linePanel?.props.session;
    if (session && (session.multiLineActive || session.multiLineNoiseIndices.length > 0)) {
      viewControls.setMultiLineNoiseSelection([], { tokens: [] });
    }
    if (!viewControls.openNoiseTimeline(areaKey, { multiLine: false })) {
      selectBlockArea(areaKey);
    }
    setLineView("properties");
  };

  const toggleFolder = (setter: Dispatch<SetStateAction<ReadonlySet<number>>>, group: number) => {
    setter((previous) => {
      const next = new Set(previous);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  };
  const toggleNoiseFolder = (group: number) => toggleFolder(setCollapsedNoiseFolders, group);
  const toggleMediaFolder = (group: number) => toggleFolder(setCollapsedMediaFolders, group);

  const changeElementKind = (kind: ChartElementKind) => {
    setSelectedElementFolder(null);
    setElementKind(kind);
    setLineView("lines");
    if (kind !== "mediaElements") {
      editorMediaElementSelection.set([]);
    }
    if (kind !== "noiseAreas") {
      clearBlockAreaSelection();
    }
  };
  const selectMediaElement = (id: ChartObjectId) => {
    setSelectedElementFolder(null);
    editorMediaElementSelection.set([id]);
  };
  const onMediaBack = () => {
    editorMediaElementSelection.set([]);
    setElementKind("mediaElements");
    setLineView("lines");
  };

  const addNoiseFolder = () => {
    const created = linePanel?.props.onCreateNoiseFolder();
    if (created !== null && created !== undefined) {
      setNoiseFolderGroup(created);
    }
  };
  const addMediaFolder = () => {
    const created = linePanel?.props.onCreateMediaFolder();
    if (created !== null && created !== undefined) {
      setMediaFolderGroup(created);
    }
  };
  const noiseFolderCount = elementGroupNames(chart, "noiseAreas").length;
  const mediaFolderCount = elementGroupNames(chart, "mediaElements").length;
  const activeNoiseFolderGroup = Math.min(noiseFolderGroup, Math.max(0, noiseFolderCount - 1));
  const activeMediaFolderGroup = Math.min(mediaFolderGroup, Math.max(0, mediaFolderCount - 1));

  if (!linePanel) {
    return null;
  }
  const selectLine = (index: number, scrollTop: number) => {
    setSelectedElementFolder(null);
    clearBlockAreaSelection();
    const session = linePanel.props.session;
    if (session.isMultiLineNoise) {
      viewControls.setMultiLineNoiseSelection([], { tokens: [] });
      session.setMultiLineEnabled(false, "events");
      viewControls.applyRegionVisibility();
    }
    linePanel.props.onSelectLine(index, scrollTop);
  };
  const selectElementFolder = (kind: ElementFolderSelection["kind"], group: number) => {
    setSelectedElementFolder({ kind, group });
    setSelectedLineFolder(null);
    clearBlockAreaSelection();
    editorMediaElementSelection.set([]);
    if (kind === "noiseAreas") {
      setNoiseFolderGroup(group);
    } else {
      setMediaFolderGroup(group);
    }
    setElementKind(kind);
    setLineView("properties");
  };
  return (
    <LinePanelView
      {...linePanel.props}
      onSelectLine={selectLine}
      snapshotRevision={linePanel.revision}
      selectedLineIds={selectedLineIds}
      selectedFolderGroup={folderGroup}
      selectedBlockAreaKey={selectedBlockAreaKey}
      selectedElementFolder={selectedElementFolder}
      collapsedLineGroups={collapsedLineGroups}
      collapsedNoiseFolders={collapsedNoiseFolders}
      collapsedMediaFolders={collapsedMediaFolders}
      onToggleLineGroup={toggleLineGroup}
      onToggleNoiseFolder={toggleNoiseFolder}
      onToggleMediaFolder={toggleMediaFolder}
      onLineSelectionChange={changeLineSelection}
      onSelectFolder={selectFolder}
      onSelectBlockArea={selectNoiseArea}
      lineView={activeLineView}
      onLineViewChange={setLineView}
      onMediaBack={onMediaBack}
      elementKind={activeElementKind}
      onElementKindChange={changeElementKind}
      selectedMediaElementId={selectedMediaElementId}
      onSelectMediaElement={selectMediaElement}
      mediaElementsAvailable={mediaElementsAvailable}
      noiseFolderGroup={activeNoiseFolderGroup}
      mediaFolderGroup={activeMediaFolderGroup}
      onSelectNoiseFolder={(group) => selectElementFolder("noiseAreas", group)}
      onSelectMediaFolder={(group) => selectElementFolder("mediaElements", group)}
      onAddNoiseFolder={addNoiseFolder}
      onAddMediaFolder={addMediaFolder}
      treeLayout={layout}
    />
  );
}
