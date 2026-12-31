/** Multi-line pane with an expression field, line list, and timeline window. */
import {
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { SliderField } from "../../../../../design/components/slider/SliderField.tsx";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { readTimelineNoteMarqueeColors } from "../../canvas/palette.ts";
import { formatNoiseAreaLabel } from "../../../../../core/global/chart/noise/blockAreaTracks.ts";
import { getLanguage, t } from "../../../../../i18n/index.ts";
import {
  clampMultiLineWindowWidth,
  MULTI_LINE_WINDOW_WIDTH_MAX,
  MULTI_LINE_WINDOW_WIDTH_MIN,
} from "../../../../../core/edit/timeline/timelineCoordinates.ts";
import { displayValues } from "../../../settings/editorDisplaySettings.ts";
import { MultiLineEventTracks } from "./MultiLineEventTracks.tsx";
import {
  editorLine,
  editorLineGroups,
  editorLineOptions,
  editorLineSelection,
  editorMultiLineNoiseIndices,
} from "../../../../../core/edit/state/publishedValues.ts";
import {
  clearBlockAreaSelection,
  resolveBlockAreaIndex,
  selectBlockArea,
  selectedBlockAreaId,
} from "../../../../../core/edit/noise/blockAreaSelection.ts";
import { parseLineSelectionInput } from "../../../../../core/edit/state/lineSelectionInput.ts";
import {
  addGroupSelection,
  isNoiseSelectionToken,
  noiseTokensForSelection,
  resolveLineSelection,
  subtractLineSelection,
  tokensForSelection,
  tokensFromLines,
} from "../../../../../core/edit/state/lineSelectionTokens.ts";
import {
  buildNoiseSelectionItems,
  formatMultiLineFieldText,
  nextMultiLineLinesAfterMarquee,
  nextMultiLineNoiseAfterClick,
  nextMultiLineNoiseAfterMarquee,
  planMultiLineInputNoiseUpdate,
} from "./multiLineNoiseSelection.ts";
import { viewControls } from "../../workspace/runtime/commands/viewControls.ts";
import {
  buildMultiLineLineBarItems,
  lineBarSelectionAfterClick,
} from "../../multiLine/multiLineLineBar.ts";
import {
  setLineSelectionCollapsedFolders,
  useLineSelectionPreferences,
} from "../../lineSelection/preferences.ts";
import { groupLineEntries } from "../../lineSelection/lineGroupEntries.ts";
import { toggleGroupSelection } from "../../toolbar/lineSelectionGroupSelection.ts";
import { LineSelectionFolder } from "../../lineSelection/LineSelectionFolder.tsx";
import {
  NoiseSelectionFolder,
  type NoiseSelectionItem,
} from "../../lineSelection/NoiseSelectionFolder.tsx";
import { type MarqueePreview } from "../../toolbar/lineSelectionMarquee.ts";
import { useListMarquee } from "../../lineSelection/useListMarquee.ts";
import {
  createListSelectionState,
  type ListSelectionModifiers,
  type ListSelectionState,
} from "../../../../../design/patterns/list/listSelection.ts";
export { MultiLinePanel } from "./MultiLinePanelRuntime.ts";
import type { MultiLineTimeline } from "./MultiLinePanelRuntime.ts";
const NOISE_FOLDER_FOLD_KEY = "__noise_areas__";
type MultiLineSelectionTarget = "lines" | "noise";

export interface MultiLinePanelProps {
  session: EditorSession;
  timeline: MultiLineTimeline | null;
  renderSession: () => void;
}
/** Subscribe to one observable value cell with identical client/server snapshots. */
function useCellValue<T>(cell: { subscribe(listener: () => void): () => void; get(): T }): T {
  return useSyncExternalStore(cell.subscribe, cell.get, cell.get);
}

// This surface edits the existing mutable editor session and timeline models.
/**
 * The editor engine owns the session and timeline. This view only renders the
 * stable multi-line panel structure and sends user actions back to that engine.
 */
export function MultiLinePanelView({ session, timeline, renderSession }: MultiLinePanelProps) {
  const multiLineWindowWidth = useCellValue(displayValues.multiLineWindowWidth);
  const multiLineMergeNotes = useCellValue(displayValues.multiLineMergeNotes);
  const multiLineNoteLineNumbers = useCellValue(displayValues.multiLineNoteLineNumbers);
  const windowWidthValue = clampMultiLineWindowWidth(Number(multiLineWindowWidth));
  const lineOptions = useCellValue(editorLineOptions);
  const lineGroupNames = useCellValue(editorLineGroups);
  const lineSelection = useCellValue(editorLineSelection);
  const lineValue = useCellValue(editorLine);
  const publishedNoiseSelection = useCellValue(editorMultiLineNoiseIndices);
  const activeNoiseKey = useCellValue(selectedBlockAreaId);
  const currentLine = Number.isInteger(Number(lineValue)) ? Number(lineValue) : 0;
  const lineItems = buildMultiLineLineBarItems(lineOptions, lineSelection, currentLine, (index) =>
    t("editorPanels.multiLine.lineFallback", { number: index }),
  );
  const fallbackNoiseName =
    getLanguage() === "zh"
      ? t("editorPanels.noiseArea.groupTitle")
      : t("editorPanels.noiseArea.inspectorTitle");
  const noiseItems = buildNoiseSelectionItems(session.chart, (oneBasedIndex) =>
    formatNoiseAreaLabel(null, oneBasedIndex - 1, {
      fallbackName: fallbackNoiseName,
      includeIndex: false,
    }),
  );
  const availableNoise = noiseItems.map((item) => item.index);
  const resolvedNoiseIndex = resolveBlockAreaIndex(session.chart, activeNoiseKey);
  const activeNoiseIndex = resolvedNoiseIndex >= 0 ? resolvedNoiseIndex : null;
  const effectiveNoiseSelection =
    session.multiLineNoiseIndices.length > 0
      ? session.multiLineNoiseIndices
      : publishedNoiseSelection.filter((index) => index >= 0 && index < noiseItems.length);
  const selectedNoiseSet = useMemo(
    () => new Set(effectiveNoiseSelection),
    [effectiveNoiseSelection],
  );
  const selectionTarget: MultiLineSelectionTarget =
    session.multiLineMode === "noise" ? "noise" : "lines";
  const noiseAnchorRef = useRef<number | null>(null);
  const selectedSet = useMemo(() => {
    const next = new Set(lineSelection);
    if (!next.size && Number.isInteger(currentLine)) {
      next.add(currentLine);
    }
    return next;
  }, [currentLine, lineSelection]);
  const selectionRef = useRef(selectedSet);
  const noiseSelectionRef = useRef(selectedNoiseSet);
  const selectionStateRef = useRef<ListSelectionState<number> | null>(null);
  const lineListRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<number, HTMLElement>());
  const noiseRowRefs = useRef(new Map<number, HTMLElement>());
  const selectionPreferences = useLineSelectionPreferences();
  const collapsedGroups = useMemo(
    () => new Set(selectionPreferences.collapsedFolders),
    [selectionPreferences.collapsedFolders],
  );
  const lineGroups = useMemo(
    () => groupLineEntries(lineItems, lineGroupNames),
    [lineGroupNames, lineItems],
  );
  // The parser and the folder rows share one membership view: the lines shown
  // under a folder are exactly the lines its name adds.
  const selectionGroups = useMemo(
    () =>
      lineGroups.map((group) => ({
        index: group.index,
        name: group.name,
        label: group.name || t("chrome.toolbar.lineSelectionDefaultGroup"),
        indices: group.entries.map((entry) => entry.index),
      })),
    [lineGroups],
  );
  // Keep the embedded selector's number column only as wide as the labels it
  // actually renders. Noise rows include their visible `#` prefix in the same
  // column, so neither row type needs to overflow or reserve a three-character
  // gutter for small charts.
  const lineWidth = lineOptions.reduce(
    (maximum, option) => Math.max(maximum, String(option.index).length),
    0,
  );
  const noiseWidth = noiseItems.reduce(
    (maximum, item) => Math.max(maximum, `#${item.index}`.length),
    0,
  );
  const indexColumn = `${Math.max(1, lineWidth, noiseWidth)}ch`;
  const lines = session.chart.judgeLineList;
  const available = useMemo(
    () => Array.from({ length: lines?.length ?? 0 }, (unused, index) => index),
    [lines],
  );
  useEffect(() => {
    selectionRef.current = selectedSet;
    const state = selectionStateRef.current;
    selectionStateRef.current = state
      ? { ...state, selection: [...selectedSet] }
      : createListSelectionState(available, [...selectedSet], currentLine);
  }, [available, currentLine, selectedSet]);
  useEffect(() => {
    noiseSelectionRef.current = selectedNoiseSet;
  }, [selectedNoiseSet]);
  const authoredTokens = tokensForSelection(
    session.multiLineTokens,
    session.multiLineIndices,
    available,
    selectionGroups,
  ).filter((token) => !isNoiseSelectionToken(token));
  const authoredNoiseTokens = noiseTokensForSelection(
    session.multiLineNoiseTokens,
    effectiveNoiseSelection,
    availableNoise,
  );
  const lineText =
    selectionTarget === "noise" && effectiveNoiseSelection.length === 0
      ? ""
      : formatMultiLineFieldText({
          lineTokens: selectionTarget === "lines" ? authoredTokens : [],
          lineIndices: selectionTarget === "lines" ? session.multiLineIndices : [],
          activeLine: session.lineIndex,
          groups: selectionGroups,
          noiseTokens: selectionTarget === "noise" ? authoredNoiseTokens : [],
          noiseIndices: selectionTarget === "noise" ? effectiveNoiseSelection : [],
          activeNoiseIndex,
        });
  /** Switches the shared selector between judge-line events and native noise areas. */
  const changeSelectionTarget = (target: MultiLineSelectionTarget) => {
    if (target === "noise") {
      session.setMultiLineEnabled(true, "noise");
      if (effectiveNoiseSelection.length > 0) {
        viewControls.setMultiLineNoiseSelection(effectiveNoiseSelection, {
          tokens: session.multiLineNoiseTokens,
          enable: true,
        });
      }
    } else {
      if (session.multiLineIndices.length < 2) {
        clearBlockAreaSelection();
      }
      session.setMultiLineMode("events");
    }
    timeline?.cancelPlacement();
    timeline?.changed();
    renderSession();
  };
  /** Applies a parsed expression for the currently selected target kind. */
  const commitLines = (raw: string, input: HTMLInputElement) => {
    const parsed = parseLineSelectionInput(raw, available, selectionGroups, availableNoise);
    if (!parsed) {
      input.value = lineText;
      return;
    }
    const hasLines = parsed.lines.length > 0;
    const hasNoise = parsed.noiseIndices.length > 0;
    if (
      (selectionTarget === "lines" && (!hasLines || hasNoise)) ||
      (selectionTarget === "noise" && (!hasNoise || hasLines))
    ) {
      input.value = lineText;
      return;
    }
    if (hasLines) {
      const lineOnlyTokens = parsed.tokens.filter((token) => !isNoiseSelectionToken(token));
      // Keep the active line when it remains selected; otherwise focus the last
      // line in the expression, matching the field's compact display.
      const focus =
        parsed.current ??
        (parsed.lines.includes(session.lineIndex)
          ? session.lineIndex
          : (parsed.lines.at(-1) ?? session.lineIndex));
      selectionStateRef.current = createListSelectionState(available, parsed.lines, focus);
      session.setMultiLineSelection(parsed.lines, { tokens: lineOnlyTokens });
      editorLine.set(String(focus));
    }
    const noisePlan = planMultiLineInputNoiseUpdate({
      hasLines,
      noiseIndices: parsed.noiseIndices,
      noiseTokens: parsed.noiseTokens,
      noiseCurrent: parsed.noiseCurrent,
      currentMode: session.multiLineMode,
      items: noiseItems,
    });
    if (noisePlan.focusKey) {
      selectBlockArea(noisePlan.focusKey);
    } else if (hasNoise || session.multiLineMode !== "noise") {
      clearBlockAreaSelection();
    }
    if (selectionTarget === "noise") {
      session.setMultiLineNoiseIndices(noisePlan.indices, {
        tokens: noisePlan.tokens,
        enable: true,
      });
      viewControls.setMultiLineNoiseSelection(noisePlan.indices, {
        tokens: noisePlan.tokens,
        enable: true,
      });
    }
    timeline?.changed();
    renderSession();
  };
  /** Applies one noise-row click in the multi-line list while preserving judge-line tokens. */
  const commitNoiseClick = (item: NoiseSelectionItem, modifiers: ListSelectionModifiers = {}) => {
    const result = nextMultiLineNoiseAfterClick({
      item,
      modifiers,
      currentTokens: session.multiLineNoiseTokens,
      currentSelection: effectiveNoiseSelection,
      availableNoise,
      items: noiseItems,
      anchor: noiseAnchorRef.current,
      activeNoiseIndex,
    });
    noiseAnchorRef.current = result.nextAnchor;
    if (selectionTarget === "noise" && result.focusKey) {
      selectBlockArea(result.focusKey);
    } else {
      clearBlockAreaSelection();
    }
    session.setMultiLineNoiseIndices(result.indices, {
      tokens: result.tokens,
      enable: selectionTarget === "noise",
    });
    timeline?.changed();
    renderSession();
  };
  /** Ctrl-click on the noise group title: toggle `#all` or clear the noise filter. */
  const commitNoiseGroupToggle = () => {
    if (!availableNoise.length) {
      return;
    }
    const allSelected = availableNoise.every((index) => selectedNoiseSet.has(index));
    clearBlockAreaSelection();
    session.setMultiLineNoiseIndices(allSelected ? [] : availableNoise, {
      tokens: allSelected ? [] : [{ kind: "noiseAll" }],
      enable: selectionTarget === "noise",
    });
    timeline?.changed();
    renderSession();
  };
  /** Applies one line-list click using firstLine as the range origin and focus as the endpoint. */
  const commitLineClick = (index: number, modifiers: ListSelectionModifiers = {}) => {
    const current = Number(editorLine.get());
    const active = Number.isInteger(current) ? current : 0;
    const state =
      selectionStateRef.current ??
      createListSelectionState(available, [...selectionRef.current], active);
    const baseTokens = tokensForSelection(
      session.multiLineTokens,
      session.multiLineIndices,
      available,
      selectionGroups,
    );
    const next = lineBarSelectionAfterClick(
      active,
      session.multiLineIndices,
      index,
      modifiers,
      baseTokens,
      available,
      selectionGroups,
      state.firstLine,
    );
    selectionStateRef.current = {
      selection: next.selection,
      firstLine: next.firstLine,
      focus: next.focus,
    };
    if (next.selection.length === 1 && session.multiLineMode !== "noise") {
      clearBlockAreaSelection();
    }
    session.setMultiLineSelection(next.selection, { tokens: next.tokens });
    editorLine.set(String(next.current));
    renderSession();
  };
  /** Applies one folder-row click: add the folder, or remove its members in place. */
  const commitGroupClick = (groupIndex: number, groupName: string, indices: readonly number[]) => {
    const current = Number(editorLine.get());
    const currentSelection = new Set(session.multiLineIndices);
    const active = Number.isInteger(current) ? current : 0;
    const all = indices.length > 0 && indices.every((index) => currentSelection.has(index));
    const result = toggleGroupSelection(currentSelection, indices, active);
    const baseTokens = tokensForSelection(
      session.multiLineTokens,
      session.multiLineIndices,
      available,
      selectionGroups,
    );
    const tokens = all
      ? subtractLineSelection(baseTokens, indices, available, selectionGroups)
      : addGroupSelection(
          baseTokens,
          selectionGroups.find((group) => group.index === groupIndex) ?? {
            index: groupIndex,
            name: groupName,
            label: groupName || t("chrome.toolbar.lineSelectionDefaultGroup"),
            indices,
          },
          available,
          selectionGroups,
        );
    const next = resolveLineSelection(tokens, available, selectionGroups);
    const safe = next.length ? next : [result.focus];
    const safeTokens = next.length ? tokens : tokensFromLines(safe);
    session.setMultiLineSelection(safe, { tokens: safeTokens });
    editorLine.set(String(result.focus));
    selectionStateRef.current = createListSelectionState(available, safe, result.focus);
    renderSession();
  };
  const marquee = useListMarquee({ containerRef: lineListRef, rowRefs, noiseRowRefs });
  const {
    rect: marqueeRect,
    preview: marqueePreview,
    touched: marqueeTouched,
    noisePreview: marqueeNoisePreview,
    noiseTouched: marqueeNoiseTouched,
  } = marquee;
  const applyMarqueeSelection = (preview: MarqueePreview, modifiers: ListSelectionModifiers) => {
    const currentNow = Number(editorLine.get());
    const state =
      selectionStateRef.current ??
      createListSelectionState(available, [...selectionRef.current], currentNow);
    const result = nextMultiLineLinesAfterMarquee({
      preview,
      modifiers,
      currentTokens: session.multiLineTokens,
      currentSelection: session.multiLineIndices,
      available,
      groups: selectionGroups,
      currentLine: currentNow,
      state,
    });
    selectionStateRef.current = {
      selection: result.selection,
      firstLine: result.firstLine,
      focus: result.focus,
    };
    selectionRef.current = new Set(result.selection);
    session.setMultiLineSelection(result.selection, { tokens: result.tokens });
    editorLine.set(String(result.focus));
    renderSession();
  };
  const applyNoiseMarqueeSelection = (preview: MarqueePreview) => {
    const result = nextMultiLineNoiseAfterMarquee({
      preview,
      currentTokens: session.multiLineNoiseTokens,
      currentSelection: [...noiseSelectionRef.current],
      availableNoise,
      items: noiseItems,
    });
    noiseSelectionRef.current = new Set(result.indices);
    if (selectionTarget === "noise" && result.focusKey) {
      selectBlockArea(result.focusKey);
    } else {
      clearBlockAreaSelection();
    }
    session.setMultiLineNoiseIndices(result.indices, {
      tokens: result.tokens,
      enable: selectionTarget === "noise",
    });
    timeline?.changed();
    renderSession();
  };
  const createMarqueeHandlers = () => ({
    onPreview: applyMarqueeSelection,
    onClick: commitLineClick,
    committedNoise: noiseSelectionRef.current,
    onNoisePreview: applyNoiseMarqueeSelection,
    onNoiseClick: (noiseIndex: number, modifiers: ListSelectionModifiers) => {
      const item = noiseItems.find((candidate) => candidate.index === noiseIndex);
      if (item) {
        commitNoiseClick(item, modifiers);
      }
    },
  });
  const beginMarquee = (event: ReactPointerEvent<HTMLElement>, index: number): boolean =>
    marquee.begin(event, index, selectionRef.current, createMarqueeHandlers());
  const beginNoiseMarquee = (event: ReactPointerEvent<HTMLElement>, index: number): boolean =>
    marquee.beginNoise(
      event,
      index,
      noiseSelectionRef.current,
      selectionRef.current,
      createMarqueeHandlers(),
    );
  /** Folds or unfolds one folder, sharing the toolbar picker's persisted state. */
  const toggleGroupFold = (name: string) => {
    const next = new Set(collapsedGroups);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
    }
    setLineSelectionCollapsedFolders(next);
  };
  const pointerHandledIndexRef = useRef<number | null>(null);
  const handleLinePointerDown = (event: ReactPointerEvent<HTMLElement>, index: number) => {
    if (event.button !== 0) {
      return;
    }
    if (beginMarquee(event, index)) {
      return;
    }
    pointerHandledIndexRef.current = index;
    event.currentTarget.focus();
    commitLineClick(index, {
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
    });
  };
  const handleLineClick = (event: ReactMouseEvent<HTMLElement>, index: number) => {
    if (event.detail > 0 && marquee.consumeSuppressedClick()) {
      pointerHandledIndexRef.current = null;
      return;
    }
    const handledIndex = pointerHandledIndexRef.current;
    pointerHandledIndexRef.current = null;
    if (handledIndex === index && event.detail > 0) {
      return;
    }
    commitLineClick(index, {
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
    });
  };
  /** Writes the multi-line window width and refreshes the timeline during a drag. */
  const applyWindowWidth = (raw: number) => {
    const next = clampMultiLineWindowWidth(raw);
    if (String(next) !== multiLineWindowWidth) {
      displayValues.multiLineWindowWidth.set(String(next));
    }
  };
  return (
    <>
      <FieldRow
        layout="inline"
        density="compact"
        className="multi-line-lines-field"
        label={
          selectionTarget === "lines"
            ? t("editorPanels.multiLine.judgeLines")
            : t("editorPanels.multiLine.noiseFields")
        }
        control={(id) => (
          <Input
            id={id}
            key={lineText}
            data-multi-line-lines="true"
            defaultValue={lineText}
            placeholder={
              selectionTarget === "lines"
                ? t("editorPanels.multiLine.linesPlaceholder")
                : t("editorPanels.multiLine.noiseFieldsPlaceholder")
            }
            onBlur={(event) => commitLines(event.currentTarget.value, event.currentTarget)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        )}
      />
      <Segmented
        className="multi-line-selection-target-field"
        label={t("editorPanels.multiLine.selectionTarget")}
        value={selectionTarget}
        options={[
          { value: "lines", label: t("editorPanels.multiLine.judgeLines") },
          { value: "noise", label: t("editorPanels.multiLine.noiseFields") },
        ]}
        onChange={changeSelectionTarget}
      />
      {(selectionTarget === "lines" ? lineItems.length : noiseItems.length) > 0 ? (
        <div
          className="multi-line-line-list"
          ref={lineListRef}
          role="group"
          aria-label={t("editorPanels.multiLine.lineBar")}
          data-multi-line-line-list="true"
          style={{ "--line-selection-index-width": indexColumn } as CSSProperties}
          onPointerDownCapture={(event) => {
            if (!event.shiftKey) {
              return;
            }
            event.preventDefault();
          }}
          onPointerDown={(event) => {
            const target = event.target;
            if (
              !(target instanceof HTMLElement) ||
              (!target.closest("[data-line-index]") &&
                !target.closest("[data-noise-index]") &&
                !target.closest(".line-folder-header"))
            ) {
              if (selectionTarget === "lines") {
                beginMarquee(event, -1);
              }
            }
          }}
        >
          {marqueeRect && (
            <span
              className="line-selection-marquee"
              style={
                {
                  top: marqueeRect.top,
                  left: marqueeRect.left,
                  width: marqueeRect.width,
                  height: marqueeRect.height,
                  "--line-selection-marquee-fill": readTimelineNoteMarqueeColors().fill,
                  "--line-selection-marquee-stroke": readTimelineNoteMarqueeColors().stroke,
                } as CSSProperties
              }
              aria-hidden="true"
            />
          )}
          {selectionTarget === "lines" &&
            lineGroups.map((group) => {
              const name = group.name || t("chrome.toolbar.lineSelectionDefaultGroup");
              const folded = collapsedGroups.has(group.name);
              const activeSelection = marqueePreview ?? selectedSet;
              const picked = group.entries.filter((item) => activeSelection.has(item.index)).length;
              const all = group.entries.length > 0 && picked === group.entries.length;
              const groupAction = t(
                all
                  ? "chrome.toolbar.lineSelectionGroupClearAll"
                  : "chrome.toolbar.lineSelectionGroupSelectAll",
                { name },
              );
              return (
                <LineSelectionFolder
                  key={group.name || "default"}
                  name={name}
                  folded={folded}
                  all={all}
                  picked={picked}
                  groupAction={groupAction}
                  onToggle={() => toggleGroupFold(group.name)}
                  onSelect={() =>
                    commitGroupClick(
                      group.index,
                      group.name,
                      group.entries.map((item) => item.index),
                    )
                  }
                >
                  {!folded &&
                    group.entries.length > 0 &&
                    group.entries.map((item) => {
                      const previewing = marqueePreview !== null;
                      const previewed = marqueePreview?.has(item.index) ?? false;
                      const committed = selectedSet.has(item.index);
                      const touched = marqueeTouched?.has(item.index) ?? false;
                      const changing = previewing && touched && previewed !== committed;
                      const removing = changing && committed;
                      return (
                        <ListRow
                          as="button"
                          type="button"
                          ref={(row) => {
                            if (row) {
                              rowRefs.current.set(item.index, row);
                            } else {
                              rowRefs.current.delete(item.index);
                            }
                          }}
                          key={item.index}
                          className={`line-row line-selection-item multi-line-line-row${changing && !removing ? " is-marquee-preview" : ""}${removing ? " is-marquee-remove" : ""}`}
                          selected={previewing ? committed && !changing : item.selected}
                          current={item.current}
                          aria-pressed={previewing ? previewed : item.selected}
                          aria-current={item.current ? "true" : undefined}
                          data-line-index={item.index}
                          onPointerDown={(event) => handleLinePointerDown(event, item.index)}
                          onClick={(event) => handleLineClick(event, item.index)}
                        >
                          <span className="line-list-index line-selection-index">{item.index}</span>
                          <span className="line-list-name line-selection-name">{item.name}</span>
                        </ListRow>
                      );
                    })}
                </LineSelectionFolder>
              );
            })}
          {selectionTarget === "noise" && (
            <NoiseSelectionFolder
              items={noiseItems}
              folded={collapsedGroups.has(NOISE_FOLDER_FOLD_KEY)}
              selectedIndices={selectedNoiseSet}
              currentIndex={activeNoiseIndex}
              rowRefs={noiseRowRefs}
              marqueePreview={marqueeNoisePreview}
              marqueeTouched={marqueeNoiseTouched}
              onRowPointerDown={(event, item) => {
                if (event.button === 0) {
                  beginNoiseMarquee(event, item.index);
                }
              }}
              consumeSuppressedClick={() => marquee.consumeSuppressedClick()}
              onToggle={() => toggleGroupFold(NOISE_FOLDER_FOLD_KEY)}
              onToggleSelectAll={commitNoiseGroupToggle}
              onSelectItem={commitNoiseClick}
            />
          )}
        </div>
      ) : null}
      <Segmented
        className="multi-line-mode-field"
        label={t("editorPanels.multiLine.mode")}
        value={session.multiLineMode === "noise" ? "events" : session.multiLineMode}
        options={[
          { value: "notes", label: t("editorPanels.multiLine.notes") },
          { value: "events", label: t("editorPanels.multiLine.events") },
        ]}
        onChange={(mode) => {
          if (session.multiLineIndices.length < 2) {
            clearBlockAreaSelection();
          }
          session.setMultiLineMode(mode);
          timeline?.cancelPlacement();
          timeline?.changed();
          renderSession();
        }}
      />
      <MultiLineEventTracks session={session} timeline={timeline} renderSession={renderSession} />
      {session.multiLineMode === "notes" || (timeline && session.multiLineActive) ? (
        <FieldRows>
          {session.multiLineMode === "notes" ? (
            <>
              <FieldRow
                layout="inline"
                density="compact"
                label={t("editorPanels.multiLine.mergeNotes")}
                control={(id) => (
                  <Input
                    id={id}
                    type="checkbox"
                    checked={multiLineMergeNotes}
                    onChange={(event) => {
                      const enabled = event.currentTarget.checked;
                      displayValues.multiLineMergeNotes.set(enabled);
                      session.setMultiLineMerge(enabled);
                      renderSession();
                    }}
                  />
                )}
              />
              <FieldRow
                layout="inline"
                density="compact"
                label={t("settings.field.multi-line-note-line-numbers.label")}
                control={(id) => (
                  <Input
                    id={id}
                    type="checkbox"
                    checked={multiLineNoteLineNumbers}
                    disabled={!multiLineMergeNotes}
                    onChange={(event) => {
                      displayValues.multiLineNoteLineNumbers.set(event.currentTarget.checked);
                      renderSession();
                    }}
                  />
                )}
              />
            </>
          ) : null}
          {timeline && session.multiLineActive ? (
            <FieldRow
              layout="inline"
              density="compact"
              label={t("settings.field.multi-line-window-width.label")}
              control={(id) => (
                <SliderField
                  id={id}
                  min={MULTI_LINE_WINDOW_WIDTH_MIN}
                  max={MULTI_LINE_WINDOW_WIDTH_MAX}
                  step={0.01}
                  value={windowWidthValue}
                  disabled={session.multiLineMode === "notes" && multiLineMergeNotes}
                  aria-label={t("settings.field.multi-line-window-width.label")}
                  onChange={(event) => applyWindowWidth(Number(event.currentTarget.value))}
                />
              )}
            />
          ) : null}
        </FieldRows>
      ) : null}
    </>
  );
}
