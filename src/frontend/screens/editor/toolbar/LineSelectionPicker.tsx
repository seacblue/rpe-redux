/**
 * Toolbar judge-line selector with folder groups.
 *
 * A plain click replaces the selection, Ctrl/Cmd-click toggles one line, and
 * Shift-click extends a range from firstLine and moves focus to the click. Any left drag previews a
 * marquee that commits on release. A folder row batch toggles its lines; its
 * disclosure only folds. Folder disclosure persists; selection is document
 * state and never becomes empty.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../../../../design/components/button/IconButton.tsx";
import { ListRow } from "../../../../design/components/list/ListRow.tsx";
import { Segmented } from "../../../../design/components/segmented/Segmented.tsx";
import { useAnchoredPopover } from "../../../../design/patterns/useAnchoredPopover.ts";
import { usePresence } from "../../../../design/patterns/usePresence.ts";
import { useTranslation } from "../../../../i18n/react.ts";
import { values } from "../../../../core/state/values.ts";
import type {
  EditorLineOption,
  EditorMediaElementOption,
  EditorNoiseOption,
} from "../../../../core/edit/state/publishedValues.ts";
import {
  editorMediaElementOptions,
  editorMediaElementSelection,
} from "../../../../core/edit/state/publishedValues.ts";
import {
  clearBlockAreaSelection,
  selectBlockArea,
  selectedBlockAreaId,
} from "../../../../core/edit/noise/blockAreaSelection.ts";
import { readTimelineNoteMarqueeColors } from "../canvas/palette.ts";
import { setSelectedLineIndices } from "../../global/sections/lines/lineSelectionMode.ts";
import { LineSelectionFolder } from "../lineSelection/LineSelectionFolder.tsx";
import {
  NoiseSelectionFolder,
  type NoiseSelectionItem,
} from "../lineSelection/NoiseSelectionFolder.tsx";
import { groupLineEntries, type LineGroupEntries } from "../lineSelection/lineGroupEntries.ts";
import {
  setLineSelectionCollapsedFolders,
  useLineSelectionPreferences,
} from "../lineSelection/preferences.ts";
import { useListMarquee } from "../lineSelection/useListMarquee.ts";
import { toggleGroupSelection } from "./lineSelectionGroupSelection.ts";
import { lineBarSelectionAfterClick } from "../multiLine/multiLineLineBar.ts";
import { viewControls } from "../workspace/runtime/commands/viewControls.ts";
import {
  addGroupSelection,
  addLineSelection,
  addNoiseSelection,
  isNoiseSelectionToken,
  resolveLineSelection,
  resolveNoiseSelection,
  subtractLineSelection,
  subtractNoiseSelection,
  tokensForSelection,
  tokensFromLines,
  tokensFromNoiseIndices,
  type LineSelectionGroup,
  type LineSelectionToken,
} from "../../../../core/edit/state/lineSelectionTokens.ts";
import { resolveMarqueeFocusLine, type MarqueePreview } from "./lineSelectionMarquee.ts";
import { openInspector } from "../inspector/controller.ts";
import { useEditingFeature } from "../../settings/editingCapabilities.ts";
import { MediaSelectionList } from "./MediaSelectionList.tsx";
import type {
  ListSelectionModifiers,
  ListSelectionState,
} from "../../../../design/patterns/list/listSelection.ts";

type RowKeys = ListSelectionModifiers;

type LineGroup = LineGroupEntries<EditorLineOption>;
type SelectionTarget = "lines" | "noise" | "media";

const EMPTY_OPTIONS: readonly EditorLineOption[] = Object.freeze([]);
const EMPTY_GROUP_NAMES: readonly string[] = Object.freeze([]);
const EMPTY_SELECTION: readonly number[] = Object.freeze([]);
const EMPTY_TOKENS: readonly LineSelectionToken[] = Object.freeze([]);
const EMPTY_NOISE_OPTIONS: readonly EditorNoiseOption[] = Object.freeze([]);
const NOISE_FOLDER_FOLD_KEY = "__noise_areas__";
const LINE_SELECTION_POPOVER_DURATION = 180;

/** Toolbar judge-line selector with folders, shift-toggle, and marquee selection. */
export function LineSelectionPicker({
  inputRef,
}: {
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();
  const lineSelection = useLineSelectionPreferences();
  const collapsed = useMemo(
    () => new Set(lineSelection.collapsedFolders),
    [lineSelection.collapsedFolders],
  );
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<number, HTMLElement>());
  const noiseRowRefs = useRef(new Map<number, HTMLElement>());
  const mediaRowRefs = useRef(new Map<string, HTMLElement>());
  const initialScrollIndex = useRef<number | null>(null);
  const selectionStateRef = useRef<ListSelectionState<number> | null>(null);
  const noiseAnchorRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const presence = usePresence(open, LINE_SELECTION_POPOVER_DURATION);
  const [uiScale, setUiScale] = useState("1");
  const anchorElement = useRef<HTMLElement | null>(null);
  const options = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.lineOptions", listener),
    () => values.byId.get<readonly EditorLineOption[]>("editor.lineOptions") ?? EMPTY_OPTIONS,
    () => values.byId.get<readonly EditorLineOption[]>("editor.lineOptions") ?? EMPTY_OPTIONS,
  );
  const groupNames = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.lineGroups", listener),
    () => values.byId.get<readonly string[]>("editor.lineGroups") ?? EMPTY_GROUP_NAMES,
    () => values.byId.get<readonly string[]>("editor.lineGroups") ?? EMPTY_GROUP_NAMES,
  );
  const selected = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.lineSelection", listener),
    () => values.byId.get<readonly number[]>("editor.lineSelection") ?? EMPTY_SELECTION,
    () => values.byId.get<readonly number[]>("editor.lineSelection") ?? EMPTY_SELECTION,
  );
  const tokens = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.lineTokens", listener),
    () => values.byId.get<readonly LineSelectionToken[]>("editor.lineTokens") ?? EMPTY_TOKENS,
    () => values.byId.get<readonly LineSelectionToken[]>("editor.lineTokens") ?? EMPTY_TOKENS,
  );
  const noiseOptions = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.noiseOptions", listener),
    () =>
      values.byId.get<readonly EditorNoiseOption[]>("editor.noiseOptions") ?? EMPTY_NOISE_OPTIONS,
    () =>
      values.byId.get<readonly EditorNoiseOption[]>("editor.noiseOptions") ?? EMPTY_NOISE_OPTIONS,
  );
  const noiseSelection = useSyncExternalStore(
    (listener) => values.byId.subscribe("editor.multiLineNoiseIndices", listener),
    () => values.byId.get<readonly number[]>("editor.multiLineNoiseIndices") ?? EMPTY_SELECTION,
    () => values.byId.get<readonly number[]>("editor.multiLineNoiseIndices") ?? EMPTY_SELECTION,
  );
  const mediaOptions = useSyncExternalStore(
    editorMediaElementOptions.subscribe,
    editorMediaElementOptions.get,
    editorMediaElementOptions.get,
  );
  const mediaSelection = useSyncExternalStore(
    editorMediaElementSelection.subscribe,
    editorMediaElementSelection.get,
    editorMediaElementSelection.get,
  );
  const mediaElementsEnabled = useEditingFeature("mediaElements");
  const mediaTargetAvailable = mediaElementsEnabled || mediaOptions.length > 0;
  const activeNoiseKey = useSyncExternalStore(
    selectedBlockAreaId.subscribe,
    selectedBlockAreaId.get,
    selectedBlockAreaId.get,
  );
  const currentNoiseIndex = useMemo(() => {
    if (!activeNoiseKey) {
      return null;
    }
    const found = noiseOptions.find((option) => option.key === activeNoiseKey);
    return found ? found.index : null;
  }, [activeNoiseKey, noiseOptions]);
  const selectedNoiseSet = useMemo(() => {
    const next = new Set(noiseSelection);
    if (!next.size && currentNoiseIndex !== null) {
      next.add(currentNoiseIndex);
    }
    return next;
  }, [currentNoiseIndex, noiseSelection]);
  const [selectionTarget, setSelectionTarget] = useState<SelectionTarget>("lines");
  const activeSelectionTarget =
    selectionTarget === "media" && !mediaTargetAvailable ? "lines" : selectionTarget;
  const current = Number(
    useSyncExternalStore(
      (listener) => values.byId.subscribe("editor.line", listener),
      () => values.byId.get<string>("editor.line") ?? "0",
      () => values.byId.get<string>("editor.line") ?? "0",
    ),
  );
  const selectedSet = useMemo(() => {
    const next = new Set(selected);
    if (!next.size && Number.isInteger(current)) {
      next.add(current);
    }
    return next;
  }, [current, selected]);
  const selectionRef = useRef(selectedSet);
  useEffect(() => {
    selectionRef.current = selectedSet;
  }, [selectedSet]);
  const noiseSelectionRef = useRef(selectedNoiseSet);
  useEffect(() => {
    noiseSelectionRef.current = selectedNoiseSet;
  }, [selectedNoiseSet]);

  const marquee = useListMarquee({ containerRef: list, rowRefs, noiseRowRefs });
  const {
    rect: marqueeRect,
    preview: marqueePreview,
    touched: marqueeTouched,
    noisePreview: marqueeNoisePreview,
    noiseTouched: marqueeNoiseTouched,
  } = marquee;

  const groups = useMemo(() => groupLineEntries(options, groupNames), [groupNames, options]);
  const available = useMemo(() => options.map((option) => option.index), [options]);
  // Folder rows and the typed grammar share one membership view.
  const selectionGroups = useMemo<readonly LineSelectionGroup[]>(
    () =>
      groups.map((group) => ({
        index: group.index,
        name: group.name,
        label: group.name || t("chrome.toolbar.lineSelectionDefaultGroup"),
        indices: group.entries.map((entry) => entry.index),
      })),
    [groups, t],
  );
  // Keep every visible row on one tab stop sized to the longest label in the
  // picker. Include each target's visible prefix because noise and media rows
  // render `#i` and `$i` rather than a bare numeric index.
  const indexColumn = useMemo(() => {
    const widths =
      activeSelectionTarget === "noise"
        ? noiseOptions.map((item) => `#${item.index}`.length)
        : activeSelectionTarget === "media"
          ? mediaOptions.map((item) => `$${item.index}`.length)
          : options.map((option) => String(option.index).length);
    return `${Math.max(1, ...widths)}ch`;
  }, [activeSelectionTarget, mediaOptions, noiseOptions, options]);

  /** Open the popover anchored to the line input and remember the current row. */
  const show = () => {
    // Align the popover with the input it belongs to, not with the chevron that
    // opens it: the list then reads as the field's own dropdown.
    const target = inputRef?.current ?? button.current;
    if (!target) {
      return;
    }
    const currentNow = Number(values.byId.get<string>("editor.line") ?? 0);
    const focus = Number.isInteger(currentNow) ? currentNow : 0;
    selectionStateRef.current = {
      selection: [...selectionRef.current],
      firstLine: focus,
      focus,
    };
    initialScrollIndex.current = Number.isFinite(currentNow) ? currentNow : null;
    anchorElement.current = target;
    setUiScale(getComputedStyle(target).getPropertyValue("--ui-scale").trim() || "1");
    setOpen(true);
  };
  const popover = useAnchoredPopover({
    // Wait for the presence wrapper to mount the portal before measuring. The
    // hook's layout effect cannot observe a ref that is attached one render
    // later, so opening against `open` alone leaves the first panel at 0,0.
    open: open && presence.mounted,
    anchor: anchorElement,
    panel: popup,
    onClose: () => {
      marquee.stop();
      setOpen(false);
    },
    focusTarget: button,
    toggle: button,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    // Focus and scroll after the portal has laid out. The current line lands at
    // 30% of the visible list.
    const frame = requestAnimationFrame(() => {
      const container = list.current;
      if (!container) {
        return;
      }
      let row: HTMLElement | null;
      let first: HTMLElement | undefined;
      if (activeSelectionTarget === "noise") {
        row =
          currentNoiseIndex === null ? null : (noiseRowRefs.current.get(currentNoiseIndex) ?? null);
        first = noiseRowRefs.current.values().next().value;
      } else if (activeSelectionTarget === "media") {
        const selectedId = mediaSelection[0] ?? null;
        row = selectedId === null ? null : (mediaRowRefs.current.get(selectedId) ?? null);
        first = mediaRowRefs.current.values().next().value;
      } else {
        row =
          initialScrollIndex.current === null
            ? null
            : (rowRefs.current.get(initialScrollIndex.current) ?? null);
        first = rowRefs.current.values().next().value;
      }
      const focusTarget = row ?? first;
      focusTarget?.focus({ preventScroll: true });
      if (!row) {
        return;
      }
      const listRect = container.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const offset = rowRect.top - listRect.top + container.scrollTop;
      const maximum = container.scrollHeight - container.clientHeight;
      container.scrollTop = Math.max(0, Math.min(maximum, offset - container.clientHeight * 0.3));
    });
    return () => cancelAnimationFrame(frame);
  }, [activeSelectionTarget, currentNoiseIndex, mediaSelection, open]);

  /** Commit a selection and make sure the current line is one of its members. */
  const applySelection = (
    next: ReadonlySet<number>,
    focus: number,
    nextTokens?: readonly LineSelectionToken[],
  ) => {
    const resolved = nextTokens
      ? resolveLineSelection(nextTokens, available, selectionGroups)
      : [...next].filter((value) => Number.isInteger(value));
    const currentNow = Number(values.byId.get<string>("editor.line") ?? focus);
    const requested = Number.isInteger(focus) ? focus : currentNow;
    const safe = resolved.length ? resolved : [requested];
    const safeTokens = resolved.length
      ? (nextTokens ?? tokensFromLines(safe))
      : tokensFromLines(safe);
    const focused = safe.includes(requested) ? requested : (safe[0] ?? currentNow);
    selectionRef.current = new Set(safe);
    // Switching back to judge lines leaves single-noise timeline view cleanly.
    clearBlockAreaSelection();
    // Tokens first so the selection subscriber reads the authored expression.
    values.byId.set<readonly LineSelectionToken[]>("editor.lineTokens", safeTokens);
    setSelectedLineIndices(safe);
    values.byId.set<string>("editor.line", String(focused));
  };

  /** Open one noise area's 6-track timeline, or multi-select with Ctrl/Shift. */
  const pickNoise = (item: NoiseSelectionItem, modifiers: RowKeys) => {
    const isToggle = Boolean(modifiers.ctrlKey || modifiers.metaKey);
    const isRange = Boolean(modifiers.shiftKey);
    if (!isToggle && !isRange) {
      noiseAnchorRef.current = item.index;
      viewControls.setMultiLineNoiseSelection([], { tokens: [] });
      viewControls.openNoiseTimeline(item.key, { multiLine: false });
      marquee.stop();
      setOpen(false);
      return;
    }
    const availableNoise = noiseOptions.map((option) => option.index);
    const currentSet = new Set(noiseSelection);
    if (isRange) {
      const anchor = noiseAnchorRef.current ?? currentNoiseIndex ?? item.index;
      const start = Math.min(anchor, item.index);
      const end = Math.max(anchor, item.index);
      const next = availableNoise.filter((index) => index >= start && index <= end);
      viewControls.setMultiLineNoiseSelection(next, {
        tokens: tokensFromNoiseIndices(next),
        enable: next.length > 0,
      });
      return;
    }
    if (currentSet.has(item.index)) {
      currentSet.delete(item.index);
    } else {
      currentSet.add(item.index);
    }
    noiseAnchorRef.current = item.index;
    const next = availableNoise.filter((index) => currentSet.has(index));
    viewControls.setMultiLineNoiseSelection(next, {
      tokens: tokensFromNoiseIndices(next),
      enable: next.length > 0,
    });
  };

  /** Select one placed media element and reveal its Inspector properties. */
  const pickMedia = (item: EditorMediaElementOption) => {
    editorMediaElementSelection.set([item.id]);
    openInspector("lines");
    marquee.stop();
    setOpen(false);
  };

  /** Ctrl-click on the noise folder header: select all noise areas or clear filter. */
  const toggleSelectAllNoise = () => {
    const allIndices = noiseOptions.map((option) => option.index);
    if (!allIndices.length) {
      return;
    }
    const allPicked = allIndices.every((index) => noiseSelection.includes(index));
    if (allPicked) {
      viewControls.setMultiLineNoiseSelection([], { tokens: [] });
      clearBlockAreaSelection();
      return;
    }
    viewControls.setMultiLineNoiseSelection(allIndices, {
      tokens: [{ kind: "noiseAll" }],
      enable: true,
    });
  };

  /** Apply one pointer click using plain, Ctrl/Cmd, and Shift list semantics. */
  const pick = (index: number, keys: RowKeys) => {
    const baseSelection = [...selectionRef.current];
    const currentNow = Number(values.byId.get<string>("editor.line") ?? current);
    const state =
      selectionStateRef.current ??
      ({
        selection: baseSelection,
        firstLine: currentNow,
        focus: currentNow,
      } satisfies ListSelectionState<number>);
    const latestTokens =
      values.byId.get<readonly LineSelectionToken[]>("editor.lineTokens") ?? tokens;
    const baseTokens = tokensForSelection(latestTokens, baseSelection, available, selectionGroups);
    const next = lineBarSelectionAfterClick(
      currentNow,
      baseSelection,
      index,
      keys,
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
    applySelection(new Set(next.selection), next.current, next.tokens);
  };

  /** Toggle one folder's disclosure and persist the collapsed set. */
  const toggleGroup = (name: string) => {
    const next = new Set(collapsed);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
    }
    setLineSelectionCollapsedFolders(next);
  };

  /**
   * Toggle every line in one folder. Adding strips those lines from the
   * authored tokens and appends the folder name; removing splices its members
   * out where they stand.
   */
  const selectGroup = (group: LineGroup) => {
    const latestSelection = values.byId.get<readonly number[]>("editor.lineSelection") ?? selected;
    const latestTokens =
      values.byId.get<readonly LineSelectionToken[]>("editor.lineTokens") ?? tokens;
    const baseSelection = latestSelection.length ? [...latestSelection] : [...selectedSet];
    const currentSelection = new Set(baseSelection);
    const indices = group.entries.map((entry) => entry.index);
    const all = indices.length > 0 && indices.every((index) => currentSelection.has(index));
    const result = toggleGroupSelection(currentSelection, indices, current);
    const baseTokens = tokensForSelection(latestTokens, baseSelection, available, selectionGroups);
    const descriptor = selectionGroups.find((candidate) => candidate.index === group.index) ?? {
      index: group.index,
      name: group.name,
      label: group.name || t("chrome.toolbar.lineSelectionDefaultGroup"),
      indices,
    };
    const nextTokens = all
      ? subtractLineSelection(baseTokens, indices, available, selectionGroups)
      : addGroupSelection(baseTokens, descriptor, available, selectionGroups);
    const resolved = resolveLineSelection(nextTokens, available, selectionGroups);
    const safe = resolved.length ? resolved : [result.focus];
    const safeTokens = resolved.length ? nextTokens : tokensFromLines(safe);
    applySelection(new Set(safe), result.focus, safeTokens);
  };

  const applyNoiseMarquee = (
    preview: MarqueePreview,
    _modifiers: RowKeys,
    context?: { readonly crossKind: boolean },
  ) => {
    const availableNoise = noiseOptions.map((option) => option.index);
    const baseTokens = tokensFromNoiseIndices([...noiseSelectionRef.current]);
    const nextTokens =
      preview.mode === "add"
        ? addNoiseSelection(baseTokens, preview.lines, availableNoise).filter(isNoiseSelectionToken)
        : preview.mode === "remove"
          ? subtractNoiseSelection(baseTokens, preview.lines, availableNoise).filter(
              isNoiseSelectionToken,
            )
          : tokensFromNoiseIndices(availableNoise.filter((index) => preview.selection.has(index)));
    const nextIndices = resolveNoiseSelection(nextTokens, availableNoise);
    noiseSelectionRef.current = new Set(nextIndices);
    const currentMode = values.byId.get<string>("editor.multiLineMode") ?? "notes";
    const enableNoise = nextIndices.length > 0 && (!context?.crossKind || currentMode === "noise");
    if (enableNoise && nextIndices.length === 1) {
      const target = noiseOptions.find((option) => option.index === nextIndices[0]);
      if (target) {
        selectBlockArea(target.key);
      }
    } else {
      clearBlockAreaSelection();
    }
    viewControls.setMultiLineNoiseSelection(nextIndices, {
      tokens: nextTokens,
      enable: enableNoise,
    });
  };

  const createMarqueeHandlers = () => ({
    onPreview: (preview: MarqueePreview, modifiers: RowKeys) => {
      const baseTokens = tokensForSelection(
        tokens,
        [...selectionRef.current],
        available,
        selectionGroups,
      );
      const nextTokens =
        preview.mode === "add"
          ? addLineSelection(baseTokens, preview.lines, available, selectionGroups)
          : preview.mode === "remove"
            ? subtractLineSelection(baseTokens, preview.lines, available, selectionGroups)
            : tokensFromLines([...preview.selection]);
      const resolved = resolveLineSelection(nextTokens, available, selectionGroups);
      const safe = resolved.length ? resolved : [preview.focus];
      const safeTokens = resolved.length ? nextTokens : tokensFromLines(safe);
      const currentNow = Number(values.byId.get<string>("editor.line") ?? preview.focus);
      const state =
        selectionStateRef.current ??
        ({
          selection: [...selectionRef.current],
          firstLine: currentNow,
          focus: currentNow,
        } satisfies ListSelectionState<number>);
      const firstLine = modifiers.shiftKey
        ? resolveMarqueeFocusLine(currentNow, preview.lines, currentNow)
        : (safe[0] ?? state.firstLine ?? state.focus ?? currentNow);
      const focused = modifiers.shiftKey ? firstLine : (state.focus ?? currentNow);
      selectionStateRef.current = {
        selection: safe,
        firstLine,
        focus: focused,
      };
      applySelection(new Set(safe), focused, safeTokens);
    },
    onClick: pick,
    committedNoise: noiseSelectionRef.current,
    onNoisePreview: applyNoiseMarquee,
    onNoiseClick: (noiseIndex: number, modifiers: RowKeys) => {
      const item = noiseOptions.find((option) => option.index === noiseIndex);
      if (item) {
        pickNoise(item, modifiers);
      }
    },
  });

  const beginMarquee = (event: ReactPointerEvent<HTMLElement>, index: number) => {
    marquee.begin(event, index, selectionRef.current, createMarqueeHandlers());
  };

  const beginNoiseMarquee = (event: ReactPointerEvent<HTMLElement>, noiseIndex: number) => {
    marquee.beginNoise(
      event,
      noiseIndex,
      noiseSelectionRef.current,
      selectionRef.current,
      createMarqueeHandlers(),
    );
  };

  return (
    <>
      <IconButton
        ref={button}
        icon="chevronDown"
        size={20}
        variant="plain"
        className="line-picker-toggle"
        label={t("chrome.toolbar.lineSelection")}
        data-tip-desc={t("chrome.toolbar.lineSelectionHint")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            marquee.stop();
            setOpen(false);
          } else {
            show();
          }
        }}
      />
      {presence.mounted &&
        createPortal(
          <div
            ref={popup}
            className="line-selection-popover"
            role="dialog"
            aria-label={t("chrome.toolbar.lineSelection")}
            style={
              {
                ...popover.style,
                "--ui-scale": uiScale,
                "--line-selection-index-width": indexColumn,
              } as CSSProperties
            }
            data-placement={popover.side}
            data-line-selection-popover
            data-closing={presence.closing ? "true" : undefined}
          >
            <Segmented
              className="line-selection-target-switch"
              ariaLabel={t("editorPanels.multiLine.selectionTarget")}
              value={activeSelectionTarget}
              options={[
                {
                  value: "lines",
                  label: t("editorPanels.multiLine.lines"),
                },
                {
                  value: "noise",
                  label: t("editorPanels.multiLine.noise"),
                },
                ...(mediaTargetAvailable
                  ? [
                      {
                        value: "media" as const,
                        label: t("editorPanels.linePanel.elementKind.mediaElements"),
                      },
                    ]
                  : []),
              ]}
              onChange={(target) => {
                marquee.stop();
                setSelectionTarget(target);
              }}
            />
            <div
              ref={list}
              className="line-selection-list"
              role="group"
              aria-label={t("chrome.toolbar.lineSelection")}
              onPointerDownCapture={(event) => {
                // Shift is a range-selection modifier: pressing it inside the
                // list must not move focus onto a folder or row. The row and
                // group handlers still own the actual selection behavior.
                if (event.shiftKey) {
                  event.preventDefault();
                }
              }}
              onPointerDown={(event) => {
                const target = event.target;
                if (
                  !(target instanceof HTMLElement) ||
                  (!target.closest("[data-line-index]") &&
                    !target.closest("[data-noise-index]") &&
                    !target.closest("[data-media-element-id]") &&
                    !target.closest(".line-folder-header"))
                ) {
                  if (activeSelectionTarget === "lines") {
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
              {activeSelectionTarget === "lines" &&
                groups.map((group) => {
                  const activeSet = marqueePreview ?? selectedSet;
                  const picked = group.entries.filter((entry) => activeSet.has(entry.index)).length;
                  const all = group.entries.length > 0 && picked === group.entries.length;
                  const name = group.name || t("chrome.toolbar.lineSelectionDefaultGroup");
                  const folded = collapsed.has(group.name);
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
                      onToggle={() => toggleGroup(group.name)}
                      onSelect={() => selectGroup(group)}
                    >
                      {!folded &&
                        group.entries.length > 0 &&
                        group.entries.map((entry) => {
                          const previewing = marqueePreview !== null;
                          const previewed = marqueePreview?.has(entry.index) ?? false;
                          const committed = selectedSet.has(entry.index);
                          const touched = marqueeTouched?.has(entry.index) ?? false;
                          // Only rows whose committed state would change get the
                          // dashed preview edge. Already-selected rows stay solid
                          // and untouched rows keep their normal surface.
                          const changing = previewing && touched && previewed !== committed;
                          const removing = changing && committed;
                          return (
                            <ListRow
                              as="button"
                              type="button"
                              ref={(row) => {
                                if (row) {
                                  rowRefs.current.set(entry.index, row);
                                } else {
                                  rowRefs.current.delete(entry.index);
                                }
                              }}
                              selected={previewing ? committed && !changing : committed}
                              current={entry.index === current}
                              className={`line-row line-selection-item${changing && !removing ? " is-marquee-preview" : ""}${removing ? " is-marquee-remove" : ""}`}
                              key={entry.index}
                              data-line-index={entry.index}
                              aria-pressed={previewing ? previewed : committed}
                              aria-current={entry.index === current ? "true" : undefined}
                              onPointerDown={(event) => beginMarquee(event, entry.index)}
                              onClick={(event) => {
                                if (marquee.consumeSuppressedClick()) {
                                  return;
                                }
                                pick(entry.index, event);
                              }}
                            >
                              <span className="line-list-index line-selection-index">
                                {entry.index}
                              </span>
                              <span className="line-list-name line-selection-name">
                                {entry.name}
                              </span>
                            </ListRow>
                          );
                        })}
                    </LineSelectionFolder>
                  );
                })}
              {activeSelectionTarget === "noise" && (
                <NoiseSelectionFolder
                  items={noiseOptions}
                  folded={collapsed.has(NOISE_FOLDER_FOLD_KEY)}
                  selectedIndices={selectedNoiseSet}
                  currentIndex={currentNoiseIndex}
                  rowHint={t("chrome.toolbar.noiseOpenHint")}
                  rowRefs={noiseRowRefs}
                  marqueePreview={marqueeNoisePreview}
                  marqueeTouched={marqueeNoiseTouched}
                  onRowPointerDown={(event, item) => beginNoiseMarquee(event, item.index)}
                  consumeSuppressedClick={() => marquee.consumeSuppressedClick()}
                  onToggle={() => toggleGroup(NOISE_FOLDER_FOLD_KEY)}
                  onToggleSelectAll={toggleSelectAllNoise}
                  onSelectItem={pickNoise}
                />
              )}
              {activeSelectionTarget === "media" && (
                <MediaSelectionList
                  options={mediaOptions}
                  selection={mediaSelection}
                  rowRefs={mediaRowRefs}
                  onSelect={(id) => {
                    const item = mediaOptions.find((option) => option.id === id);
                    if (item) {
                      pickMedia(item);
                    }
                  }}
                />
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
