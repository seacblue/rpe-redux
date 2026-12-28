/**
 * Owns the editor's cross-surface input bindings.
 *
 * This is a runtime subsystem, not a bag of callbacks: it installs the value,
 * menu, toolbar, clipboard, and keyboard bindings as one disposable unit.  The
 * mount root supplies the live editor services explicitly; replaceable document
 * state is represented by getters at this seam.
 */
import type { AudioTransport } from "../../../../../../core/media/audio.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type { EditorPlayback } from "../../../../../../core/edit/playback/transport.ts";
import type { ResourceScope } from "../../../../../../core/utils/resourceScope.ts";
import type { Preview } from "../../preview/scene/preview.ts";
import type { Timeline } from "../../timeline/surface/timeline.ts";
import type { LineSwitcher } from "../../timeline/lineSwitcher/lineSwitcher.ts";
import type { AudioAnalysis } from "../../timeline/audioAnalysis/audioAnalysis.ts";
import type { EditorKeyboardBindingDependencies } from "../../../../../platform/shortcuts/editorKeyboard.ts";
import { LINE_JUMP_SHORTCUT_ID } from "../../../../../../core/edit/shortcuts/shortcutCatalog.ts";
import type {
  PrefixSequenceSubmission,
  PrefixSequenceTokenReader,
} from "../../../../../../core/shortcuts/prefixSequence.ts";
import type { CanvasShortcutTarget } from "../../../../../platform/shortcuts/canvasShortcuts.ts";
import type { EditorSettingsBindings } from "../../../../settings/editorRuntime.ts";
import type { HistoryTravelOptions } from "../../../../../../core/edit/operations/editing.ts";
import {
  editorLine,
  editorLineInput,
  editorLineSelection,
  editorLineTokens,
  editorPreviewRatio,
  editorRealtimePreviewEnabled,
} from "../../../../../../core/edit/state/publishedValues.ts";
import { lineSelectionGroups } from "../../../../../../core/edit/state/lineSelectionInput.ts";
import {
  formatLineSelectionExpression,
  resolveLineSelection,
  sameLineOrder,
  tokensForSelection,
} from "../../../../../../core/edit/state/lineSelectionTokens.ts";
import { multiLineEntryMode } from "../../../../../../core/edit/multiLine/multiLineEdit.ts";
import { displayValues } from "../../../../settings/editorDisplaySettings.ts";
import { values } from "../../../../../../core/state/values.ts";
import {
  clipboardEndBeat,
  clipboardStartBeat,
} from "../../../../../../core/edit/clipboard/operations.ts";
import { beatValue } from "../../../../../../core/global/chart/timing/beat.ts";
import {
  bindPlaybackControls,
  bindEditorPlaybackValues,
} from "../../../../../../core/edit/bindings/playbackSettings.ts";
import {
  connectEditing,
  createHistoryTravel,
} from "../../../../../../core/edit/operations/editing.ts";
import {
  bindTimelineControlInputs,
  toggleTimelineSnap,
} from "../../../toolbar/timelineControls.ts";
import { bindParentLineControl } from "../../../toolbar/parentLineControls.ts";
import { registerEditorKeyboardBindings } from "../../../../../platform/shortcuts/editorKeyboard.ts";
import { samplingActive, startSamplingForSelection } from "../../../sampling/samplingSession.ts";
import { claimCurveDraftShortcut } from "../../../curveEvents/undo.ts";
import { curvePreviewMode } from "../../../curveEvents/mode.ts";
import { deleteCurveSelectionAction } from "../../../curveEvents/store.ts";
import { createEditorSettingsBindings } from "../../../../settings/editorRuntime.ts";
import { connectViewControls, viewControls } from "../commands/viewControls.ts";
import { transport } from "../commands/transport.ts";
import { createClipboardCommands } from "./clipboardCommands.ts";
import { selectEventLayer } from "../../timeline/layers/layerButtons.ts";
import { registerLineActions } from "../../../../global/sections/lines/lineActions.ts";
import {
  setProgressSeekHandler,
  type ProgressState,
} from "../../../../../chrome/transport/chartProgressState.ts";
import type { WorkspaceInputDispatcher } from "../input/workspaceInputDispatcher.ts";

type CurveEditorBinding = {
  updatePanel(): void;
  capture(endAnchor: boolean): void;
  resetDraft(): void;
};

type LineInfoBinding = {
  hide(): void;
  toggle(): void;
};

type BatchControlsBinding = {
  active?: unknown;
};

interface EditorBindingRuntime {
  scope: ResourceScope;
  getSession(): EditorSession;
  persistEditor(): void;
  invalidate(): void;
  atHome(): boolean;
  hasDocument(): boolean;
  canvasTarget(event: Event): CanvasShortcutTarget | null;
  activeCanvasTarget(): CanvasShortcutTarget | null;
  clearCanvasTarget(): void;
  currentBeat(): number;
  seekBeat(beat: number, pause?: boolean): void;
  save(): Promise<unknown>;
  reportError(error: unknown): void;
  notify: HistoryTravelOptions["notify"];
  /** Commit a passive judge-line prefix gesture. */
  lineJump(submission: PrefixSequenceSubmission): void;
  lineJumpToken?: PrefixSequenceTokenReader;
  /** Cancel a pending timeline zoom before settings replace its scale. */
  cancelTimelineZoom?: () => void;
  inputDispatcher: WorkspaceInputDispatcher;
}

interface EditorBindingTimeline {
  timeline: Timeline;
  audioAnalysis: AudioAnalysis;
  lineSwitcher: Pick<LineSwitcher, "step">;
  eventInteraction: EditorKeyboardBindingDependencies["eventInteraction"];
  progress: ProgressState;
}

interface EditorBindingPlayback {
  audio: EditorSettingsBindings["audio"] & Pick<AudioTransport, "setRate">;
  hitSounds: EditorSettingsBindings["hitSounds"];
  realtimePreview: Preview;
  playback: Pick<EditorPlayback, "seek">;
  togglePlayback(): Promise<unknown>;
}

interface EditorBindingEditing {
  linePanel: {
    commit(label: string, chart: Chart, index?: number): void;
    render(): void;
  };
  curveEditor: CurveEditorBinding;
  batchControls: BatchControlsBinding;
  lineInfo: LineInfoBinding;
  selectionClipboard: Parameters<typeof createClipboardCommands>[0]["selectionClipboard"];
  openMultiLinePanel(): void;
  showLineInfo(): void;
  resetCamera(): void;
  toggleGameUi(): void;
  closePane(): void;
}

/** Services and feature handles needed to install the editor's input bindings. */
export interface EditorBindingDependencies {
  runtime: EditorBindingRuntime;
  timeline: EditorBindingTimeline;
  playback: EditorBindingPlayback;
  editing: EditorBindingEditing;
}

/** Install all editor input surfaces and return the settings applier. */
export function bindEditorInteractions(groups: EditorBindingDependencies) {
  // Flatten once here; the public seam stays grouped by capability.
  const deps = { ...groups.runtime, ...groups.timeline, ...groups.playback, ...groups.editing };
  const setRealtimePreviewEnabled = (enabled: boolean) => {
    editorRealtimePreviewEnabled.set(enabled);
  };
  deps.scope.add(
    bindTimelineControlInputs({
      timeline: deps.timeline,
      getSession: deps.getSession,
      updateCurvePanel: deps.curveEditor.updatePanel,
      persistEditor: deps.persistEditor,
      invalidate: deps.invalidate,
      cancelTimelineZoom: deps.cancelTimelineZoom,
    }),
  );
  deps.scope.add(
    bindParentLineControl({
      getSession: deps.getSession,
      commit: (label, chart, index) => deps.linePanel.commit(label, chart, index),
      render: () => deps.linePanel.render(),
    }),
  );
  // The field is the one place the toolbar shows the line set; multi-line
  // selections are written in their compact form with the active line
  // (`0-2,5 (3)`).
  const lineGroups = () => {
    const chart = deps.getSession().chart;
    return lineSelectionGroups(chart);
  };
  const lineAvailability = () => {
    const length = deps.getSession().chart.judgeLineList?.length ?? 0;
    return Array.from({ length }, (unused, index) => index);
  };
  const syncLineInput = () => {
    const selection = editorLineSelection.get();
    if (selection.length <= 1) {
      editorLineInput.set(editorLine.get());
      return;
    }
    const groups = lineGroups();
    const tokens = tokensForSelection(
      editorLineTokens.get(),
      selection,
      lineAvailability(),
      groups,
    );
    editorLineInput.set(
      formatLineSelectionExpression(tokens, selection, Number(editorLine.get()), groups),
    );
  };
  deps.scope.add(
    editorLine.subscribeKey(() => {
      syncLineInput();
      const index = Number(editorLine.get());
      const session = deps.getSession();
      if (index === session.lineIndex) {
        return;
      }
      // The active line is navigation. It is independent of the shared line
      // list: Ctrl+wheel, the overview and the field only move this number.
      deps.timeline.cancelPlacement();
      session.selectLine(index);
    }),
  );
  deps.scope.add(
    editorLineSelection.subscribeKey(() => {
      syncLineInput();
      const session = deps.getSession();
      const next = editorLineSelection.get();
      const groups = lineGroups();
      const available = lineAvailability();
      const tokens = editorLineTokens.get();
      const tokenLines = resolveLineSelection(tokens, available, groups);
      const sameIndices =
        next.length === session.multiLineIndices.length &&
        next.every((index, position) => index === session.multiLineIndices[position]);
      const sameTokens =
        sameLineOrder(tokenLines, next) &&
        JSON.stringify(tokens) === JSON.stringify(session.multiLineTokens);
      if (sameIndices && sameTokens) {
        return;
      }
      const wasActive = session.multiLineActive;
      // A list of two or more lines is the multi-line mode. The first time the
      // set grows, choose the field the workspace is actually showing so the
      // selected lines appear where the user is working.
      session.setMultiLineSelection(next, sameLineOrder(tokenLines, next) ? { tokens } : {});
      if (!wasActive && session.multiLineActive) {
        // Open on the field being edited; only an exclusive region switch picks
        // the field for the user. The call also moves the session focus onto the
        // field multi-line editing is about to show.
        const mode = multiLineEntryMode(
          { notes: displayValues.showNotes.get(), events: displayValues.showEvents.get() },
          session.focus,
        );
        session.setMultiLineMode(mode);
      }
      deps.invalidate();
    }),
  );
  deps.scope.add(
    editorRealtimePreviewEnabled.subscribeKey(() => {
      const enabled = editorRealtimePreviewEnabled.get();
      // The switch and the painted surface are not the same thing: with both
      // authoring regions hidden the preview remains the workspace fallback even
      // while its own switch stays off.
      deps.realtimePreview.visible =
        enabled || (!displayValues.showNotes.get() && !displayValues.showEvents.get());
      displayValues.previewEnabled.set(enabled);
      viewControls.applyRegionVisibility();
      deps.persistEditor();
      deps.invalidate();
    }),
  );
  deps.scope.add(bindEditorPlaybackValues({ audio: deps.audio, invalidate: deps.invalidate }));
  deps.scope.add(setProgressSeekHandler(deps.progress, (seconds) => deps.playback.seek(seconds)));
  deps.scope.add(
    bindPlaybackControls({
      // Keep the transport as the receiver: the playback owners are class
      // instances, so passing their prototype methods unbound throws when a
      // settings write (for example an RPE migration) reaches the listener.
      setVolume: (value) => deps.audio.setVolume(value),
      setHitSoundVolume: (kind, value) => deps.hitSounds.setSoundVolume?.(kind, value),
      setRealtimeAlpha: (value) => {
        deps.realtimePreview.opacity = value;
      },
      invalidate: deps.invalidate,
    }),
  );
  const historyTravel = createHistoryTravel({
    getSession: deps.getSession,
    cancelPlacement: () => deps.timeline.cancelPlacement(),
    notify: deps.notify,
    jumpToEdit: (range) => {
      if (values.byId.get<boolean>("timeline-undo-jump") !== true) {
        return;
      }
      deps.seekBeat(range.start);
      deps.invalidate();
    },
  });
  const settingsBindings = createEditorSettingsBindings({
    getSession: deps.getSession,
    audio: deps.audio,
    hitSounds: deps.hitSounds,
    realtimePreview: deps.realtimePreview,
    timeline: deps.timeline,
    audioAnalysis: deps.audioAnalysis,
    cancelTimelineZoom: groups.runtime.cancelTimelineZoom,
    invalidate: deps.invalidate,
    addCleanup: (cleanup) => deps.scope.add(cleanup),
  });
  const { copySelection, copySelectionAllLayers, deleteSelection, cutSelection, pasteSelection } =
    createClipboardCommands({
      selectionClipboard: deps.selectionClipboard,
    });
  deps.scope.add(
    connectEditing({
      historyTravel,
      copy: copySelection,
      cut: cutSelection,
      paste: pasteSelection,
      remove: deleteSelection,
    }),
  );
  deps.scope.add(
    registerLineActions({
      getSession: deps.getSession,
      hasDocument: deps.hasDocument,
      commit: (label, chart, index) => deps.linePanel.commit(label, chart, index),
    }),
  );
  registerEditorKeyboardBindings({
    scope: deps.scope,
    batchControlsActive: () => Boolean(deps.batchControls.active),
    canvasTarget: deps.canvasTarget,
    activeCanvasTarget: deps.activeCanvasTarget,
    clearCanvasTarget: deps.clearCanvasTarget,
    curveModeActive: () => curvePreviewMode.get(),
    samplingActive,
    hideLineInfo: deps.lineInfo.hide,
    invalidate: deps.invalidate,
    claimDraftShortcut: claimCurveDraftShortcut,
    getSession: deps.getSession,
    timeline: deps.timeline,
    inputDispatcher: deps.inputDispatcher,
    eventInteraction: deps.eventInteraction,
    save: deps.save,
    travel: (direction) => historyTravel.travel(direction),
    copySelection,
    copySelectionAllLayers,
    cutSelection,
    pasteSelection,
    jumpToClipboard: (edge) => {
      const session = deps.getSession();
      const beat = edge === "start" ? clipboardStartBeat(session) : clipboardEndBeat(session);
      if (!beat) {
        return false;
      }
      deps.seekBeat(beatValue(beat));
      return true;
    },
    clearClipboard: () => deps.selectionClipboard.clearClipboard(),
    selectEventLayer: (layer) => selectEventLayer(deps.timeline, deps.getSession(), layer),
    togglePlayback: deps.togglePlayback,
    startPlayback: () => {
      transport.startPlayback();
      return Promise.resolve();
    },
    stopPlayback: () => transport.stopPlayback(),
    stopPlaybackStay: () => transport.stopPlaybackStay(),
    replayPlayback: () => {
      transport.replayPlayback();
      return Promise.resolve();
    },
    toggleNoteSnap: () => toggleTimelineSnap("x"),
    toggleTimeSnap: () => toggleTimelineSnap("y"),
    showLineInfo: deps.showLineInfo,
    sampleSelection: () => startSamplingForSelection(deps.getSession()),
    resetCamera: deps.resetCamera,
    toggleGameUi: deps.toggleGameUi,
    togglePreviewOnly: () => viewControls.togglePreviewOnly(),
    beginPreviewAudition: (restoreTime) =>
      transport.beginAudition({ previewOnly: true, restoreTime }),
    endPreviewAudition: () => transport.endAudition(),
    openMultiLinePanel: deps.openMultiLinePanel,
    captureCurve: deps.curveEditor.capture,
    deleteSelection,
    deleteCurveSelection: deleteCurveSelectionAction,
    currentBeat: deps.currentBeat,
    seekBeat: deps.seekBeat,
    stepLine: (direction) => deps.lineSwitcher.step(direction) !== false,
    reportError: deps.reportError,
    prefixSequenceShortcut: {
      id: LINE_JUMP_SHORTCUT_ID,
      submit: deps.lineJump,
      tokenOf: deps.lineJumpToken,
    },
  });
  deps.scope.add(
    connectViewControls({
      realtimePreview: deps.realtimePreview,
      applyDisplaySettings: () => settingsBindings.applySettings(),
      persist: deps.persistEditor,
      invalidate: deps.invalidate,
      getSession: deps.getSession,
      setRealtimePreviewEnabled,
    }),
  );
  deps.scope.add(
    editorPreviewRatio.subscribeKey(() => viewControls.setPreviewRatio(editorPreviewRatio.get())),
  );
  return settingsBindings;
}
