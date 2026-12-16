/** Multi-line pane with an expression field, line list, and timeline window. */
import { flushSync } from "react-dom";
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
import type { Timeline } from "../../workspace/timeline/surface/timeline.ts";
import { readTimelineNoteMarqueeColors } from "../../canvas/palette.ts";
import { t } from "../../../../../i18n/index.ts";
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
} from "../../../../../core/edit/state/publishedValues.ts";
import { parseLineSelectionInput } from "../../../../../core/edit/state/lineSelectionInput.ts";
import {
  addGroupSelection,
  addLineSelection,
  formatLineSelectionTokens,
  resolveLineSelection,
  subtractLineSelection,
  tokensForSelection,
  tokensFromLines,
} from "../../../../../core/edit/state/lineSelectionTokens.ts";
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
import { LineSelectionGroupHeader } from "../../lineSelection/LineSelectionGroupHeader.tsx";
import {
  resolveMarqueeFocusLine,
  type MarqueePreview,
} from "../../toolbar/lineSelectionMarquee.ts";
import { useListMarquee } from "../../lineSelection/useListMarquee.ts";
import {
  createListSelectionState,
  type ListSelectionModifiers,
  type ListSelectionState,
} from "../../../../../design/patterns/list/listSelection.ts";
import type { MultiLinePanelState } from "./model.ts";
type MultiLineTimeline = Pick<Timeline, "changed" | "cancelPlacement">;
interface MultiLinePanelOptions {
  state: MultiLinePanelState;
  render?: () => void;
  timeline?: MultiLineTimeline | null;
}
export interface MultiLinePanelProps {
  session: EditorSession;
  timeline: MultiLineTimeline | null;
  renderSession: () => void;
}
// This surface edits the existing mutable editor session and timeline models.
/**
 * The editor engine owns the session and timeline. This view only renders the
 * stable multi-line panel structure and sends user actions back to that engine.
 */
export function MultiLinePanelView({ session, timeline, renderSession }: MultiLinePanelProps) {
  const multiLineWindowWidth = useSyncExternalStore(
    displayValues.multiLineWindowWidth.subscribe,
    displayValues.multiLineWindowWidth.get,
    displayValues.multiLineWindowWidth.get,
  );
  const multiLineMergeNotes = useSyncExternalStore(
    displayValues.multiLineMergeNotes.subscribe,
    displayValues.multiLineMergeNotes.get,
    displayValues.multiLineMergeNotes.get,
  );
  const multiLineNoteLineNumbers = useSyncExternalStore(
    displayValues.multiLineNoteLineNumbers.subscribe,
    displayValues.multiLineNoteLineNumbers.get,
    displayValues.multiLineNoteLineNumbers.get,
  );
  const windowWidthValue = clampMultiLineWindowWidth(Number(multiLineWindowWidth));
  const lineOptions = useSyncExternalStore(
    editorLineOptions.subscribe,
    editorLineOptions.get,
    editorLineOptions.get,
  );
  const lineGroupNames = useSyncExternalStore(
    editorLineGroups.subscribe,
    editorLineGroups.get,
    editorLineGroups.get,
  );
  const lineSelection = useSyncExternalStore(
    editorLineSelection.subscribe,
    editorLineSelection.get,
    editorLineSelection.get,
  );
  const lineValue = useSyncExternalStore(editorLine.subscribe, editorLine.get, editorLine.get);
  const currentLine = Number.isInteger(Number(lineValue)) ? Number(lineValue) : 0;
  const lineItems = buildMultiLineLineBarItems(lineOptions, lineSelection, currentLine, (index) =>
    t("editorPanels.multiLine.lineFallback", { number: index }),
  );
  const selectedSet = useMemo(() => {
    const next = new Set(lineSelection);
    if (!next.size && Number.isInteger(currentLine)) {
      next.add(currentLine);
    }
    return next;
  }, [currentLine, lineSelection]);
  const selectionRef = useRef(selectedSet);
  const selectionStateRef = useRef<ListSelectionState<number> | null>(null);
  const lineListRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<number, HTMLElement>());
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
  // One tab stop for every number, sized by the widest line index.
  const indexColumn = useMemo(() => {
    const highest = lineOptions.reduce((maximum, option) => Math.max(maximum, option.index), 0);
    return `${Math.max(1, String(highest).length)}ch`;
  }, [lineOptions]);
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
  const authoredTokens = tokensForSelection(
    session.multiLineTokens,
    session.multiLineIndices,
    available,
    selectionGroups,
  );
  const lineText =
    formatLineSelectionTokens(authoredTokens, selectionGroups) || String(session.lineIndex);
  /** Applies a parsed line-selection expression to the session. */
  const commitLines = (raw: string, input: HTMLInputElement) => {
    const parsed = parseLineSelectionInput(raw, available, selectionGroups);
    if (!parsed) {
      input.value = lineText;
      return;
    }
    // Keep the active line when it remains selected; otherwise focus the last
    // line in the expression, matching the field's compact display.
    const focus =
      parsed.current ??
      (parsed.lines.includes(session.lineIndex)
        ? session.lineIndex
        : (parsed.lines.at(-1) ?? session.lineIndex));
    selectionStateRef.current = createListSelectionState(available, parsed.lines, focus);
    session.setMultiLineSelection(parsed.lines, { tokens: parsed.tokens });
    editorLine.set(String(focus));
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
  const marquee = useListMarquee({ containerRef: lineListRef, rowRefs });
  const { rect: marqueeRect, preview: marqueePreview, touched: marqueeTouched } = marquee;
  const applyMarqueeSelection = (preview: MarqueePreview, modifiers: ListSelectionModifiers) => {
    const baseTokens = tokensForSelection(
      session.multiLineTokens,
      session.multiLineIndices,
      available,
      selectionGroups,
    );
    const tokens =
      preview.mode === "add"
        ? addLineSelection(baseTokens, preview.lines, available, selectionGroups)
        : preview.mode === "remove"
          ? subtractLineSelection(baseTokens, preview.lines, available, selectionGroups)
          : tokensFromLines([...preview.selection]);
    const next = resolveLineSelection(tokens, available, selectionGroups);
    const currentNow = Number(editorLine.get());
    const state =
      selectionStateRef.current ??
      createListSelectionState(available, [...selectionRef.current], currentNow);
    const requested = Number.isInteger(preview.focus) ? preview.focus : currentNow;
    const safe = next.length ? next : [requested];
    const safeTokens = next.length ? tokens : tokensFromLines(safe);
    const focused = modifiers.shiftKey
      ? resolveMarqueeFocusLine(currentNow, preview.lines, currentNow)
      : (state.focus ?? currentNow);
    const firstLine = modifiers.shiftKey
      ? focused
      : (safe[0] ?? state.firstLine ?? state.focus ?? currentNow);
    selectionStateRef.current = {
      selection: safe,
      firstLine,
      focus: focused,
    };
    selectionRef.current = new Set(safe);
    session.setMultiLineSelection(safe, { tokens: safeTokens });
    editorLine.set(String(focused));
    renderSession();
  };
  const beginMarquee = (event: ReactPointerEvent<HTMLElement>, index: number): boolean =>
    marquee.begin(event, index, selectionRef.current, {
      onPreview: applyMarqueeSelection,
      onClick: commitLineClick,
    });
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
        label={t("editorPanels.multiLine.lines")}
        control={(id) => (
          <Input
            id={id}
            key={lineText}
            data-multi-line-lines="true"
            defaultValue={lineText}
            placeholder={t("editorPanels.multiLine.linesPlaceholder")}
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
      {lineItems.length > 0 ? (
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
            if (!(target instanceof HTMLElement) || !target.closest("[data-line-index]")) {
              beginMarquee(event, -1);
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
          {lineGroups.map((group) => {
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
              <section className="line-selection-group" key={group.name || "default"}>
                <LineSelectionGroupHeader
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
                />
                {!folded && group.entries.length > 0 && (
                  <div className="line-selection-children">
                    {group.entries.map((item) => {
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
                          className={`line-selection-row multi-line-line-row${changing && !removing ? " is-marquee-preview" : ""}${removing ? " is-marquee-remove" : ""}`}
                          selected={previewing ? committed && !changing : item.selected}
                          current={item.current}
                          aria-pressed={previewing ? previewed : item.selected}
                          aria-current={item.current ? "true" : undefined}
                          data-line-index={item.index}
                          onPointerDown={(event) => handleLinePointerDown(event, item.index)}
                          onClick={(event) => handleLineClick(event, item.index)}
                        >
                          <span className="line-selection-index">{item.index}</span>
                          <span className="line-selection-name">{item.name}</span>
                        </ListRow>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : null}
      <Segmented
        className="multi-line-mode-field"
        label={t("editorPanels.multiLine.mode")}
        value={session.multiLineMode}
        options={[
          { value: "notes", label: t("editorPanels.multiLine.notes") },
          { value: "events", label: t("editorPanels.multiLine.events") },
        ]}
        onChange={(mode) => {
          session.setMultiLineMode(mode);
          renderSession();
        }}
      />
      <MultiLineEventTracks session={session} timeline={timeline} renderSession={renderSession} />
      <FieldRows>
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiLine.mergeNotes")}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={multiLineMergeNotes}
              disabled={session.multiLineMode !== "notes"}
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
              disabled={session.multiLineMode !== "notes" || !multiLineMergeNotes}
              onChange={(event) => {
                displayValues.multiLineNoteLineNumbers.set(event.currentTarget.checked);
                renderSession();
              }}
            />
          )}
        />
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
    </>
  );
}
/** Publishes the multi-line form snapshot for the host to mount. */
export class MultiLinePanel {
  private readonly state: MultiLinePanelState;
  private readonly getSession: () => EditorSession;
  private readonly renderSession: () => void;
  private readonly timeline: MultiLineTimeline | null;
  private renderVersion = 0;
  private disposed = false;
  /** Binds the panel to the live session and its render callback. */
  constructor(getSession: () => EditorSession, options: MultiLinePanelOptions) {
    this.state = options.state;
    this.getSession = getSession;
    this.renderSession = options.render ?? (() => {});
    this.timeline = options.timeline ?? null;
  }
  /** Publishes a new snapshot revision for the current session. */
  render(): void {
    if (this.disposed) {
      return;
    }
    const session = this.getSession();
    if (!session) {
      return;
    }
    this.renderVersion += 1;
    this.state.set({
      revision: this.renderVersion,
      props: {
        session,
        timeline: this.timeline,
        renderSession: this.renderSession,
      },
    });
  }
  /** Clears the snapshot and rejects later renders. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    flushSync(() => this.state.set(null));
  }
}
