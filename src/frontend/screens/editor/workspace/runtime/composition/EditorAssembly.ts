/**
 * Composes the live editor runtime from document, playback, preview, timeline,
 * inspector, and shell providers.
 *
 * This is the composition root: it supplies providers with the current session
 * and feature-local surfaces, connects core APIs, and registers teardown in one scope.
 * Feature modules own behavior; this file defines no other state store or React tree.
 */
/* eslint-disable max-lines -- the composition root wires feature modules; behavior lives in them. */
import {
  collaborationPreparing,
  collaborationRoom,
  collaborationRoomDocument,
} from "../../../../../../core/collaboration/ui.ts";
import { createTimelineEventAction } from "../../timeline/events/eventActions.ts";
import { createTimelineMarkers, createTimelineOverview } from "../providers/TimelineProvider.tsx";
import { createPlaybackRuntime } from "../providers/PlaybackProvider.tsx";
import { createPreviewRuntime } from "../providers/PreviewProvider.tsx";
import { createTimelineRuntime } from "../providers/TimelineProvider.tsx";
import { createInspectorRuntime } from "../providers/InspectorProvider.tsx";
import { createDocumentRuntime } from "../providers/DocumentProvider.tsx";
import { appendAutomaticSnapshot } from "../../document/save/snapshots.ts";
import type { EditorSurfaces } from "./editorSurfaces.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type { AssetMap } from "../../../../../../core/global/document/types.ts";
import { disposeProperties } from "../../../inspector/notes/noteInspector.ts";
import { requestActionChoice, requestExitChoice } from "../../../../../overlays/modals/prompts.ts";
import { MODAL_PRIORITY } from "../../../../../overlays/modals/modalQueue.ts";
import { registerEditorShortcuts } from "../../../../../../core/edit/shortcuts/shortcutCatalog.ts";
import { shortcutRegistry } from "../../../../../../core/shortcuts/registry.ts";
import { getLanguage, t } from "../../../../../../i18n/index.ts";
import { openInspector, closeInspector } from "../../../inspector/controller.ts";
import { nudgeBeat, type Beat } from "../../../../../../core/global/chart/timing/beat.ts";
import { createEditorHomeRuntime } from "../../../../welcome/editorHome.ts";
import { createNewChartFromMedia } from "../../document/lifecycle/service.ts";
import { CHART_BROWSER_FILE_ACCEPT, CHART_FILE_ACCEPT } from "../../document/open/chartFiles.ts";
import { pickFiles } from "../../../../../platform/filePicker.ts";
import {
  droppedAssetFileToFile,
  readDroppedAssetFiles,
} from "../../../../../platform/desktop/droppedAssetFiles.ts";
import { mediaKindForFileName } from "../../../chartMetadata/mediaFile.ts";
import { connectPeImport } from "../../../../welcome/peImportService.ts";
import { connectRpeImport } from "../../../../welcome/rpeImportService.ts";
import { connectExternalImport } from "../../../../welcome/externalImportService.ts";
import { bindWorkspaceNavigation } from "../commands/workspaceNavigation.ts";
import { isSavedResult, planAppClose } from "../commands/leaveEditor.ts";
import { collaborationRoomExit } from "../../collaboration/roomExit.ts";
import {
  getEditorRegionSnapshot,
  showsAuthoringRegion,
  viewControls,
} from "../commands/viewControls.ts";
import { EditorEditClock } from "../../../../../../core/edit/state/editClock.ts";
import type { TimerHandle } from "../../../../../../core/edit/session/autosave.ts";
import { EditorChartInfoPresenter } from "../../../../../chrome/statusbar/chartInfoPresenter.ts";
import {
  bindBrowserLifecycle,
  bindDesktopLifecycle,
} from "../../../../../platform/desktopLifecycle.ts";
import { bindEditorWindowEvents } from "../../../../../platform/windowEvents.ts";
import { preferences } from "../../../../../../core/state/preferences.ts";
import { getDrawerState } from "../../../../../chrome/drawer/drawerPanes.ts";
import { getWorkspaceModeState } from "../../container/workspaceModes.ts";
import { bindCurveActions } from "../../../inspector/curveNotes/actions.ts";
import { bindTrajectoryAction } from "../../../inspector/trajectory/actions.ts";
import { bindAnalysisActions } from "../../../../settings/audio/analysisActions.ts";
import { connectTransport } from "../commands/transport.ts";
import {
  persistEditorSettings,
  readEditorRefreshRate,
} from "../../../../settings/editorDisplaySettings.ts";
import { bindTimelineNavigation } from "../../timeline/interaction/timelineNavigation.ts";
import { stageWheelAction } from "../../timeline/interaction/stageWheelOwnership.ts";
import { freeCameraState } from "../../stage/freeCamera/freeCamera.ts";
import { curvePreviewMode } from "../../../curveEvents/mode.ts";
import { samplingSession } from "../../../sampling/samplingSession.ts";
import { noiseTransformSession } from "../../../../../../core/edit/noise/noiseTransformSession.ts";
import {
  TimelineZoomAnimator,
  timelineZoomFactor,
} from "../../timeline/interaction/timelineZoom.ts";
import { bindTimelineMarkerResize } from "../../../../../chrome/transport/timelineMarkerResize.ts";
import { TimelineMarkers } from "../../../../../chrome/transport/TimelineMarkers.tsx";
import {
  getEditorVisibility,
  setEditorVisibility,
} from "../../../../../../core/edit/state/visibility.ts";
import { leaveMultiLineEditing } from "../../../../../../core/edit/multiLine/multiLineEdit.ts";
import { compensatedAudioOffsetSeconds } from "../../../../../../core/edit/playback/positionClock.ts";
import { displayValues } from "../../../../settings/editorDisplaySettings.ts";
import { values } from "../../../../../../core/state/values.ts";
import {
  editorLine,
  editorLineSelection,
  editorMultiLineNoiseIndices,
  editorMultiLineNoiseTracks,
  editorNoiseOptions,
  editorNoiseTimelineActive,
  editorScale,
  editorScaleLive,
  type EditorNoiseOption,
} from "../../../../../../core/edit/state/publishedValues.ts";
import { multiLineTimelineArea } from "../../../../../../core/edit/session/session.ts";
import {
  blockAreaSelectionKey,
  selectedBlockAreaId,
} from "../../../../../../core/edit/noise/blockAreaSelection.ts";
import { formatNoiseAreaLabel } from "../../../../../../core/global/chart/noise/blockAreaTracks.ts";
import { isBlockAreaInverted } from "../../../../../../core/global/chart/noise/blockArea.ts";
import { connectHitTestApi } from "../../../../../../core/edit/hitTest/api.ts";
import { connectPreviewApi } from "../../../../../../core/edit/preview/api.ts";
import {
  evaluatePreviewFrameData,
  type PreviewFrameDataResult,
  type PreviewFrameDataSpec,
} from "../../../../../../core/edit/preview/frameData.ts";
import { createMemorySceneAdapter } from "../../../../../../core/global/chart/runtime/sceneAdapter.ts";
import { connectLayoutApi } from "../../../../../../core/edit/layout/api.ts";
import {
  IMPORT_AND_OPEN_CHART_EVENT,
  IMPORT_CHART_EVENT,
} from "../../../../../../core/shell/shellEventNames.ts";

import { isDesktop } from "../../../../../../core/platform/environment.ts";
import { TauriDocumentStore } from "../../../../../../core/platform/desktop/documentStore.ts";
import { ResourceScope } from "../../../../../../core/utils/resourceScope.ts";
import type { EditorCandidate } from "../../../../../../core/global/document/types.ts";
import type { LoadTask } from "../../../../../../core/global/document/loading.ts";
import type { DocumentRef } from "../../../../../../core/global/documentStore/types.ts";
import { createEditorFrameRuntime } from "../frame/frameRuntime.ts";
import { createEditorSessionRenderer } from "../bridge/sessionRenderer.ts";
import { sessionPublicationKey } from "../bridge/sessionPublicationKey.ts";
import { serializeChartOffThread } from "../../document/save/chartSerializeOffThread.ts";
import {
  bindCurrentDocumentAssets,
  bindCurrentDocumentStore,
} from "../../../../../platform/documentStoreHandle.ts";
import { bindEditorPlayback } from "../../preview/playback/playbackBindings.ts";
import { bindEditorSelection } from "../bindings/selectionBindings.ts";
import { createEditorFeedback } from "../session/feedback.ts";
import { clearToasts } from "../../../../../../design/patterns/ToastHost.tsx";
import { getChartInfoExpanded } from "../../../../../chrome/statusbar/chartInfoPresenter.ts";
import {
  getClipboardPermissionSnapshot,
  subscribeClipboardPermission,
} from "../../../../../platform/clipboardPermission.ts";
import { bindEditorInteractions } from "../bindings/editorBindings.ts";
import { canvasShortcutTarget } from "../input/canvasShortcutTarget.ts";
import type { CanvasShortcutTarget } from "../../../../../platform/shortcuts/canvasShortcuts.ts";
import type { PrefixSequenceSubmission } from "../../../../../../core/shortcuts/prefixSequence.ts";
import { shortcutKey } from "../../../../../../core/shortcuts/keyMatching.ts";
import type { ShortcutEventLike } from "../../../../../../core/shortcuts/types.ts";
import { bindEditorLanguageRefresh } from "../bindings/languageRefresh.ts";
import { createHitTestPicker, createPreviewGeometryReader } from "../bindings/hitTestBindings.ts";
import { createTemporalAnalysisHost } from "../bindings/temporalAnalysisBindings.ts";
import { connectTemporalAnalysisApi } from "../../../../../../core/edit/analysis/api.ts";
import { createPreviewApiHost } from "../bindings/previewBindings.ts";
import { createLayoutApiHost } from "../bindings/layoutBindings.ts";
import { bindPreviewSelection } from "../../preview/interaction/previewSelection.ts";
import { createPreviewFrameCapture } from "../../preview/frame/frameCapture.ts";
import { createEditorRuntime, type EditorRuntime } from "./EditorRuntime.tsx";
import { disarmOffsetAlign, offsetAlignArmed } from "../../../inspector/bpm/offsetAlign.ts";
import { alignedOffsetMs, offsetAlignBeatAt } from "../../../inspector/bpm/offsetAlignMath.ts";
import { chartWithOffsetDraft } from "../../../../../../core/global/chart/editing/drafts.ts";
import { createEditorUiState } from "./editorUiState.ts";
import type { EditorSessionRuntime } from "../providers/SessionProvider.tsx";
import {
  bindRouteDocumentActions,
  getBootRoute,
  markBootSettled,
  resetBootSettled,
} from "../../../../../contracts/appRoute.ts";

/** Read either physical digit block as the token used by line jump. */
function lineJumpDigitToken(event: ShortcutEventLike): string | null {
  const key = shortcutKey(event);
  return /^(?:DIGIT|NUMPAD)[0-9]$/.test(key) ? key : null;
}

/** Decode a collected physical digit sequence into a zero-based line index. */
function decodeLineJumpTokens(
  tokens: readonly string[],
): { kind: "number"; value: number } | { kind: "invalid" } {
  if (!tokens.length || tokens.some((token) => !/^(?:DIGIT|NUMPAD)[0-9]$/.test(token))) {
    return { kind: "invalid" };
  }
  const value = Number(tokens.map((token) => token.slice(-1)).join(""));
  return Number.isSafeInteger(value) ? { kind: "number", value } : { kind: "invalid" };
}

registerEditorShortcuts();

/** Optional host hooks injected into one mounted editor assembly. */
export interface EditorAssemblyOptions {
  /** Overrides structured chart frame-data sampling when supplied by a host or test. */
  readonly captureFrameData?: (
    request: PreviewFrameDataSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameDataResult>;
}

/** Builds the editor's services, bindings, and providers for one mounted session. */
export function createEditorAssembly(
  surfaces: EditorSurfaces,
  session: EditorSessionRuntime,
  options: EditorAssemblyOptions = {},
): { runtime: EditorRuntime } {
  resetBootSettled();
  // Profiles written by an older RPE hotkey import kept only the keyboard half
  // of a migrated command. Durable preferences are attached before the editor
  // mounts, so this is the first point that can read and repair such a profile.
  shortcutRegistry.repairPointerGestures();
  const documents = isDesktop() ? new TauriDocumentStore(serializeChartOffThread) : null;
  const scope = new ResourceScope();
  scope.add(bindCurrentDocumentStore(documents));
  const ui = createEditorUiState();
  const runtimeValues = {
    scrollSpeed: values.getHandle<string | undefined>("scroll-speed"),
    autosaveEnabled: values.getHandle<boolean>("autosave-enabled"),
    autosaveSeconds: values.getHandle<string | undefined>("autosave-seconds"),
  };
  const frameRuntime = createEditorFrameRuntime();
  const { invalidate } = frameRuntime;
  // Canvas colours are not CSS: the timeline and preview keep their own palette
  // cache, so a theme switch schedules one more editor frame after the document
  // properties change.
  scope.listen(window, "redux-theme", () => invalidate());
  // CSS resizes every canvas layer together, but the imperative renderer only
  // paints dirty frames. Repaint the complete editor surface after a window
  // resize so backing stores, viewport geometry, and size-dependent content all
  // observe the same layout.
  scope.listen(window, "resize", invalidate);
  scope.add(() => disposeProperties(ui.notes));
  scope.add(() => ui.events.clear());
  scope.add(() => ui.curve.fields.set(null));
  // The multi-line Inspector page is the mode's own surface: closing it leaves
  // multi-line editing, so the page and the workspace cannot disagree. A later
  // J press restores the remembered line list.
  let multiLinePaneOpen = ui.activeInspector.get() === "multi-line";
  scope.add(
    ui.activeInspector.subscribe(() => {
      const next = ui.activeInspector.get();
      if (multiLinePaneOpen && next === "") {
        // Switching panes closes the previous pane and opens the next in one
        // turn; only a close that stays closed should leave multi-line editing.
        queueMicrotask(() => {
          if (ui.activeInspector.get() === "" && session.current.multiLineActive) {
            leaveMultiLineEditing(session.current);
          }
        });
      }
      multiLinePaneOpen = next === "multi-line";
    }),
  );
  const documentState = {
    /** Assets decoded for the open chart, keyed by chart resource name. */
    assets: new Map() as AssetMap,
    /** Folder metadata used by the asset inspector. */
    assetFolders: new Set<string>(),
    /** Whether an asset mutation still needs persistence. */
    assetDirty: false,
    /** Display name used when no Project document supplies one. */
    chartName: "chart.json",
    /** Project record associated with the current document, if any. */
    projectDocument: null as DocumentRef | null,
    /** Last draft kept for the unsaved-document recovery path. */
    lastDraftDocument: undefined as Chart | undefined,
    markAssetDirty() {
      documentState.assetDirty = true;
    },
  };
  const tempo = session.tempo;
  const feedback = createEditorFeedback();
  const { notify, failureMessage, reportError } = feedback;
  const atHome = () => getEditorVisibility().atHome;
  const hasDocument = () => getEditorVisibility().hasDocument;
  setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
  /** Records the chart last written to the recovery store. */
  function setLastDraftDocument(chart: Chart): void {
    documentState.lastDraftDocument = chart;
  }
  /** Publishes whether a document is installed for the frame and navigation gates. */
  function setHasDocument(value: boolean): void {
    setEditorVisibility({ ...getEditorVisibility(), hasDocument: value });
  }
  const sessionRendererRef: { current?: ReturnType<typeof createEditorSessionRenderer> } = {};
  /**
   * The runtime is created last, but pick handlers registered earlier need it.
   *
   * They only read it while handling a click or a teardown, both of which happen
   * after assembly has finished.
   */
  const runtimeRef: { current: EditorRuntime | null } = { current: null };
  let sessionRenderMode: "document" | "selection" | null = null;
  /**
   * Authoring context the last full publication put on screen.
   *
   * A selection publication that also changes this context still needs a full
   * publication to refresh the panels that selection alone does not repaint.
   */
  let lastPublishedNoiseAreas: readonly unknown[] | undefined;
  let lastPublishedNoiseOptionsRevision = -1;
  /** Keep toolbar/panel noise options, index filter, and active flag in sync with the session. */
  function publishNoiseTimelineState(): void {
    const activeSession = session.current;
    const areas = activeSession.chart.blockAreaList ?? [];
    if (
      areas !== lastPublishedNoiseAreas ||
      activeSession.contentRevision !== lastPublishedNoiseOptionsRevision
    ) {
      lastPublishedNoiseAreas = areas;
      lastPublishedNoiseOptionsRevision = activeSession.contentRevision;
      const fallbackNoiseName =
        getLanguage() === "zh"
          ? t("editorPanels.noiseArea.groupTitle")
          : t("editorPanels.noiseArea.inspectorTitle");
      const options: EditorNoiseOption[] = areas.map((area, index) => {
        const name = formatNoiseAreaLabel(area, index, {
          fallbackName: fallbackNoiseName,
          includeIndex: false,
        });
        return {
          index,
          key: blockAreaSelectionKey(area, index),
          name,
          label: formatNoiseAreaLabel(area, index, { fallbackName: fallbackNoiseName }),
          color: area.color,
          isInvert: isBlockAreaInverted(area),
        };
      });
      editorNoiseOptions.set(options);
    }
    const previousIndices = editorMultiLineNoiseIndices.get();
    const nextIndices = activeSession.multiLineNoiseIndices;
    if (
      previousIndices.length !== nextIndices.length ||
      previousIndices.some((value, index) => value !== nextIndices[index])
    ) {
      editorMultiLineNoiseIndices.set([...nextIndices]);
    }
    const noiseActive = activeSession.noiseMode === "single" || activeSession.noiseMode === "multi";
    if (editorNoiseTimelineActive.get() !== noiseActive) {
      editorNoiseTimelineActive.set(noiseActive);
    }
  }
  let publishedPublicationKey = "";
  /** Repaints the session-derived readouts and panel contents synchronously. */
  function renderSession() {
    publishNoiseTimelineState();
    const timing = sessionRendererRef.current?.render();
    if (timing) {
      publishedPublicationKey = sessionPublicationKey(session.current);
    }
    // Republishing here covers the effects that settle outside a history entry
    // — a save marking its baseline, or an asset commit.
    publishDirty();
  }
  let sessionRenderFrame: TimerHandle | null = null;
  /** Paint the latest coalesced session mode on the next animation frame. */
  function runSessionRender(): void {
    publishNoiseTimelineState();
    let mode = sessionRenderMode;
    sessionRenderMode = null;
    // A context change that coalesced into a selection publication still has to
    // republish the visible editor state, or it keeps the previous context.
    if (
      mode === "selection" &&
      sessionPublicationKey(session.current) !== publishedPublicationKey
    ) {
      mode = "document";
    }
    const timing =
      mode === "selection"
        ? sessionRendererRef.current?.renderSelection()
        : sessionRendererRef.current?.render();
    if (mode !== "selection" && timing) {
      publishedPublicationKey = sessionPublicationKey(session.current);
    }
    // Publish the dirty/read-only chrome state with the same coalesced update.
    publishDirty();
    const probe = (
      globalThis as typeof globalThis & {
        __reduxSessionRenderTimingProbe?: (sample: {
          durationMs: number;
          dataMs: number;
          readoutsMs: number;
          panelsMs: number;
          selectionMs: number;
          invalidateMs: number;
        }) => void;
      }
    ).__reduxSessionRenderTimingProbe;
    if (timing) {
      probe?.(timing);
    }
  }
  /** Coalesce the latest session publication into one animation frame. */
  function scheduleSessionCallback(): void {
    sessionRenderFrame = requestAnimationFrame(() => {
      sessionRenderFrame = null;
      runSessionRender();
    });
  }
  /**
   * Coalesces session repaints into one frame and schedules a draw.
   *
   * The document installer reattaches this callback to every replacement
   * session, so the coalesced render keeps the title and status bars following
   * the session that currently owns the chart.
   */
  function scheduleSessionRender(): void {
    invalidate();
    sessionRenderMode = "document";
    if (sessionRenderFrame !== null) {
      return;
    }
    scheduleSessionCallback();
  }
  /** Coalesces selection-only repaints without rerunning document preparation. */
  function scheduleSelectionRender(): void {
    invalidate();
    if (sessionRenderMode !== "document") {
      sessionRenderMode = "selection";
    }
    if (sessionRenderFrame !== null) {
      return;
    }
    scheduleSessionCallback();
  }
  scope.add(() => {
    if (sessionRenderFrame !== null) {
      cancelAnimationFrame(sessionRenderFrame as number);
      sessionRenderFrame = null;
    }
  });
  /** Opens the named inspector pane, or closes the active one for an empty name. */
  function activatePane(name: string) {
    if (name) {
      openInspector(name, ui.activeInspector);
    } else {
      closeInspector(ui.activeInspector);
    }
  }
  /** Closes the active inspector pane. */
  function closePane() {
    activatePane("");
  }
  const editClock = new EditorEditClock();
  scope.listen(window, "blur", () => editClock.pause());
  scope.listen(window, "focus", () => editClock.pause());
  scope.listen(document, "visibilitychange", () => editClock.pause());
  const compensationMilliseconds = () => {
    const stored = values.byId.get<unknown>("audio-visual-lead");
    const value = typeof stored === "number" ? stored : Number(stored);
    return Number.isFinite(value) ? value : 0;
  };
  /** Return the authored chart-to-audio offset stored by the document. */
  const authoredOffsetSeconds = () => Number(session.current.chart.META.offset ?? 0) / 1000;
  /** Return the authored offset used by visible waveform and playhead surfaces. */
  const waveformOffsetSeconds = authoredOffsetSeconds;
  /** Return the internal audio offset after applying the user compensation. */
  const offsetSeconds = () =>
    compensatedAudioOffsetSeconds(authoredOffsetSeconds(), compensationMilliseconds() / 1000);
  const previewRuntime = createPreviewRuntime({
    preview: surfaces.preview,
    session,
    ui,
    invalidate,
    notify,
    atHome,
    offsetSeconds: authoredOffsetSeconds,
    tempo: tempo.get,
  });
  const {
    audio,
    hitSounds,
    realtimePreview,
    lineInfo,
    timelineActivity,
    images,
    skin,
    timelineThumbnail,
  } = previewRuntime;
  // AI frame requests sample their own detached preview so they never seek the
  // live transport or disturb the workspace underlay.
  const frameCapture = createPreviewFrameCapture({
    preview: realtimePreview,
    skin,
    images,
    chart: () => session.current.chart,
    session: () => session.current,
    tempo: tempo.get,
    duration: () => audio.duration,
  });
  scope.add(() => frameCapture.dispose());
  /** Renders one validated chart frame for the API and the HTTP bridge. */
  const captureFrame = (
    request: Parameters<typeof frameCapture.capture>[0],
    signal?: AbortSignal,
  ) => {
    if (!hasDocument()) {
      throw new Error("No chart document is open");
    }
    return frameCapture.capture(request, signal);
  };
  const frameDataScene = createMemorySceneAdapter();
  scope.add(() => frameDataScene.clear());
  const customFrameDataSampler = options.captureFrameData;
  /** Samples structured chart frame data headlessly for the preview API and MCP bridge. */
  const captureFrameData = async (request: PreviewFrameDataSpec, signal?: AbortSignal) => {
    if (!hasDocument()) {
      throw Object.assign(new Error("No chart document is open"), { code: "unavailable" });
    }
    if (customFrameDataSampler) {
      return customFrameDataSampler(request, signal);
    }
    return evaluatePreviewFrameData(request, {
      chart: session.current.chart,
      session: session.current,
      tempo: tempo.get(),
      scene: frameDataScene,
      signal,
    });
  };

  let timelineMarkerController: TimelineMarkers | null = null;
  /** Edits one event of the given type at the current beat by default. */
  function editEvent(type: string, index: number | null, beat = currentBeat()) {
    editTimelineEvent(type, index, beat);
  }
  const timelineRuntime = createTimelineRuntime({
    shell: surfaces.timeline,
    spectrumCanvas: surfaces.transport.scrubberSpectrum,
    scope,
    session,
    tempo: tempo.get,
    preview: previewRuntime,
    ui,
    invalidate,
    notify,
    reportError,
    persistEditor,
    offsetSeconds,
    waveformOffsetSeconds,
    chartSeconds: previewRuntime.position.chartSeconds,
    editEvent,
    openTimelineContextMenu,
    selectOverviewLine,
    selectStepLine: selectActiveLine,
    atHome,
    hasDocument,
  });
  const {
    timeline,
    layerButtons,
    audioAnalysis,
    scrubberSpectrum,
    eventInteraction,
    batchControls,
    selectionOverlay,
    lineSwitcher,
    selectionClipboard,
    inputDispatcher,
  } = timelineRuntime;
  const temporalAnalysis = createTemporalAnalysisHost({
    preview: realtimePreview,
    timeline,
  });
  scope.add(() => temporalAnalysis.dispose());
  scope.add(connectTemporalAnalysisApi(temporalAnalysis));
  // Hit-test geometry is demand-driven: `getCollisionGeometry()` performs one
  // complete preview pass and caches it by draw revision.
  scope.add(
    connectHitTestApi({
      pick: createHitTestPicker({ preview: realtimePreview, timeline }),
      queryAt: temporalAnalysis.queryAt,
      getPreviewGeometry: createPreviewGeometryReader({ preview: realtimePreview }),
    }),
  );
  // Live object geometry is demand-driven too: subscribing turns collection on
  // for normal preview paints, so one snapshot follows each rendered frame.
  scope.add(
    connectPreviewApi(
      createPreviewApiHost({
        preview: realtimePreview,
        captureFrame,
        captureFrameData,
        captureFrameForChart: (chart, request) => {
          if (!hasDocument()) {
            return Promise.reject(new Error("No open document"));
          }
          return frameCapture.captureChart(chart, request);
        },
      }),
    ),
  );
  scope.add(connectLayoutApi(createLayoutApiHost()));
  const inspectorRuntime = createInspectorRuntime({
    scope,
    inspector: surfaces.inspector.inspector,
    trajectoryOverlay: surfaces.inspector.trajectoryOverlay,
    ui,
    session,
    timeline,
    tempo,
    document: documentState,
    images,
    documents,
    invalidate,
    notify,
    reportError,
    renderSession,
    persistEditor,
  });
  const { multiEdit, trajectoryPanel, multiLinePanel, linePanel, assetLibrary, curveEditor } =
    inspectorRuntime;
  batchControls.onCommit = () => multiEdit.clearPreview();
  let stopSystemSync = selectionClipboard.startSystemSync();
  let lastClipboardPermission = getClipboardPermissionSnapshot().status;
  const stopClipboardPermission = subscribeClipboardPermission(() => {
    const next = getClipboardPermissionSnapshot().status;
    if (next === lastClipboardPermission) {
      return;
    }
    const previous = lastClipboardPermission;
    lastClipboardPermission = next;
    if (next === "granted" && previous !== "granted") {
      stopSystemSync();
      stopSystemSync = selectionClipboard.startSystemSync();
    } else if (next === "denied" && previous === "granted") {
      stopSystemSync();
    }
  });
  scope.add(() => {
    stopClipboardPermission();
    stopSystemSync();
  });
  scope.add(
    bindAnalysisActions({
      audioAnalysis,
      waveformOffsetSeconds,
      reportError,
    }),
  );
  scope.add(bindCurveActions(curveEditor));
  scope.add(bindTrajectoryAction(() => trajectoryPanel.open()));
  // The document runtime is created after playback because it consumes the
  // autosave clock, so browser backups resolve through this late-bound seam.
  let projectBackup: ((onProgress?: (value: number) => void) => Promise<unknown>) | null = null;
  const playbackRuntime = createPlaybackRuntime({
    session,
    preview: previewRuntime,
    timeline,
    documents,
    ...(documents
      ? {}
      : {
          backup: (onProgress?: (value: number) => void) => {
            if (!projectBackup) {
              throw new Error(t("editor.app.notice.desktopOnlyBackup"));
            }
            return projectBackup(onProgress);
          },
        }),
    // A Project document also appends one node per automatic backup, so the
    // restore dialog can return to any autosaved point. A native file has no
    // project and returns null.
    branch: (chart: Chart, editSeconds: number) =>
      appendAutomaticSnapshot(documentState.projectDocument?.id ?? null, chart, editSeconds),
    assets: () => documentState.assets,
    setLastDraftDocument,
    notify,
    failureMessage,
    invalidate,
    offsetSeconds,
    tempo: tempo.get,
  });
  const {
    chartSeconds,
    drawSeconds,
    currentBeat,
    playback,
    playbackMetrics,
    autoSave,
    seekBeat,
    togglePlayback,
  } = playbackRuntime;
  scope.add(playbackRuntime.dispose);
  // Aligning the offset to a timeline line captures one press on a grid line.
  // The picked line's chart time becomes the time the unchanged audio clock
  // should sit on, so the new offset is `audio − chart`; the transport is never
  // seeked, and a press that misses every line leaves the pick armed.
  timeline.gestures.offsetPick = (vertical, lineIndex) => {
    if (!offsetAlignArmed.get()) {
      return false;
    }
    const viewport = timeline.viewport;
    const height = surfaces.timeline.notes.clientHeight;
    // The visible lines are the snapped grid rows between the canvas bottom and
    // top; the press has to land on one of them, not merely near in beat space.
    const beat = offsetAlignBeatAt(
      vertical,
      viewport.snappedBeat(height),
      viewport.snappedBeat(0),
      viewport.division,
      (candidate) => viewport.vertical(candidate, height),
    );
    if (beat === null) {
      return false;
    }
    const aligned = alignedOffsetMs(audio.time, tempo.get().seconds(beat));
    const nextOffsetMs = aligned === null ? null : aligned + compensationMilliseconds();
    // Disarm first: a refused commit must not leave the pick swallowing presses.
    disarmOffsetAlign(runtimeRef.current);
    if (nextOffsetMs === null) {
      return false;
    }
    const current = session.current;
    try {
      current.commitChart(
        t("editorPanels.inspector.form.bpm.offsetCommit"),
        chartWithOffsetDraft(current.chart, String(nextOffsetMs)),
        current.selectionState(),
        undefined,
        { normalized: true },
      );
      playbackRuntime.resync();
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  };
  timeline.gestures.offsetPickCancel = () => disarmOffsetAlign(runtimeRef.current);
  scope.add(() => {
    timeline.gestures.offsetPick = null;
    timeline.gestures.offsetPickCancel = undefined;
    disarmOffsetAlign(runtimeRef.current);
  });
  createTimelineMarkers({
    root: surfaces.transport.timelineMarkers,
    scrubber: surfaces.transport.scrubber,
    notesCanvas: surfaces.timeline.notes,
    timeline,
    audio,
    timelineActivity,
    session,
    offsetSeconds,
    playback: playbackRuntime,
    trajectoryPanel,
    ui,
    setController: (controller: TimelineMarkers) => {
      timelineMarkerController = controller;
    },
  });
  const timelineOverview = createTimelineOverview({
    densityCanvas: surfaces.timeline.noteDensity,
    historyCanvas: surfaces.timeline.history,
    scope,
    timeline,
    timelineActivity,
    timelineThumbnail,
    audio,
    session,
    tempo,
    chartSeconds,
    offsetSeconds,
    playback: playbackRuntime,
    ui,
    densityBarsEnabled: () => values.byId.get<boolean>("timeline-density-bars-enabled"),
    hoverPreviewEnabled: () => values.byId.get<boolean>("timeline-hover-preview-enabled"),
    visibility: { hasDocument, atHome },
  });
  // Alt+wheel writes the scale continuously; persisting it re-applies every
  // editor setting, so writes are coalesced when the gesture pauses.
  let scalePersistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Persists the current timeline scale once the zoom gesture settles. */
  const scheduleScalePersist = () => {
    if (scalePersistTimer !== null) {
      clearTimeout(scalePersistTimer);
    }
    scalePersistTimer = setTimeout(() => {
      scalePersistTimer = null;
      persistEditor();
    }, 180);
  };
  scope.add(() => {
    if (scalePersistTimer === null) {
      return;
    }
    clearTimeout(scalePersistTimer);
    scalePersistTimer = null;
    persistEditor();
  });
  const zoomAnimator = new TimelineZoomAnimator(
    timeline.viewport,
    // A frame repaints the canvases and moves the rail's thumb. The registry value
    // is not written here: every toolbar row subscribes to it, and republishing per
    // frame is what made the thumb arrive in a couple of jumps. The rail watches a
    // live cell instead, and the settled callback publishes the durable one.
    () => {
      invalidate();
      editorScaleLive.set(String(timeline.viewport.scale));
    },
    () => {
      editorScaleLive.set(String(timeline.viewport.scale));
      editorScale.set(String(timeline.viewport.scale));
      scheduleScalePersist();
    },
    () => audio.playing || playback.pending,
  );
  scope.add(() => zoomAnimator.cancel());
  const zoomTimelineVertically = (event: WheelEvent, _direction: -1 | 1): boolean => {
    const target = event.target;
    if (!(target instanceof Node) || !surfaces.timeline.stage.contains(target)) {
      return false;
    }
    const notes = timeline.notesCanvas;
    const events = timeline.eventsCanvas;
    const canvas =
      target instanceof HTMLCanvasElement && (target === notes || target === events)
        ? target
        : notes.clientWidth > 0
          ? notes
          : events.clientWidth > 0
            ? events
            : null;
    if (!canvas || !event.deltaY) {
      return false;
    }
    const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 100;
    // The wheel's own magnitude is the zoom amount. Rebuilding it from the bound
    // action's direction would make every notch the same size, so a slow trackpad
    // gesture and a full detent would move the scale by one identical step and the
    // value would jump instead of following the hand.
    return zoomAnimator.request(timelineZoomFactor(delta));
  };
  const scrollMultiLineHorizontally = (event: WheelEvent, direction: -1 | 1): boolean => {
    const target = event.target;
    const sessionState = session.current;
    const area =
      target === timeline.notesCanvas
        ? "notes"
        : target === timeline.eventsCanvas
          ? "events"
          : null;
    const activeArea = multiLineTimelineArea(sessionState.multiLineMode);
    if (!area || area !== activeArea || !sessionState.multiLineActive) {
      return false;
    }
    const canvas = area === "notes" ? timeline.notesCanvas : timeline.eventsCanvas;
    if (timeline.viewport.panelCount(area) <= 1 || !event.deltaY || canvas.clientWidth <= 0) {
      return false;
    }
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    const distance = Math.abs(event.deltaY) * unit;
    if (!distance) {
      return false;
    }
    // `panMultiLine` consumes a pointer-style delta, so its positive value
    // moves the content left. The binding direction is the requested viewport
    // direction and remains stable if the user rebinds the wheel tokens.
    timeline.viewport.panMultiLine(canvas.clientWidth, -direction * distance, area);
    return true;
  };
  const timelineNavigation = bindTimelineNavigation({
    timeline,
    session: () => session.current,
    seekByBeats: playbackRuntime.seekByBeats,
    wheelSettings: () => ({
      scrollSpeed: Number(runtimeValues.scrollSpeed.get() ?? 5),
      scrollAcceleration: displayValues.scrollAcceleration.get(),
    }),
    lineSwitcher,
    zoomVertical: zoomTimelineVertically,
    multiLineScroll: scrollMultiLineHorizontally,
  });
  const baseTimelineWheel = timeline.gestures.onWheel;
  timeline.gestures.onWheel = (event: WheelEvent): boolean => {
    const sessionState = session.current;
    if (
      sessionState.multiLineActive &&
      !event.ctrlKey &&
      !event.altKey &&
      Math.abs(event.deltaX) > 0 &&
      Math.abs(event.deltaX) >= Math.abs(event.deltaY)
    ) {
      const target = event.target;
      const area =
        target === timeline.notesCanvas
          ? "notes"
          : target === timeline.eventsCanvas
            ? "events"
            : null;
      const activeArea = multiLineTimelineArea(sessionState.multiLineMode);
      if (area && area === activeArea) {
        const canvas = area === "notes" ? timeline.notesCanvas : timeline.eventsCanvas;
        if (timeline.viewport.panelCount(area) > 1 && canvas.clientWidth > 0) {
          event.preventDefault();
          event.stopPropagation();
          const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? canvas.clientWidth : 1;
          timeline.viewport.panMultiLine(canvas.clientWidth, -event.deltaX * unit, area);
          return true;
        }
      }
    }
    return baseTimelineWheel(event);
  };
  scope.add(
    selectedBlockAreaId.subscribe(() => {
      publishNoiseTimelineState();
      timeline.changed();
      invalidate();
    }),
  );
  scope.add(
    editorMultiLineNoiseTracks.subscribe(() => {
      timeline.changed();
      invalidate();
    }),
  );
  inputDispatcher.setWheelHandler((event) => {
    const action = stageWheelAction({
      freeCamera: freeCameraState.get().active,
      curvePreview: curvePreviewMode.get(),
      sampling: Boolean(samplingSession.get().target),
      noiseTransform: noiseTransformSession.get().active,
      defaultPrevented: event.defaultPrevented,
    });
    if (action === "camera") {
      return;
    }
    timelineNavigation.wheel(event);
  });
  // The preview and overview are under the timeline's stage, while progress is
  // a separate toolbar surface. Keep one wheel command so all three surfaces
  // seek the same transport and use the same inversion/acceleration settings.
  // A visible camera surface owns the gesture even if its overlay did not stop
  // propagation, so curve, free-camera, and sampling wheels never reach it.
  scope.listen(
    surfaces.transport.scrubberWrap,
    "wheel",
    (event) => timelineNavigation.wheel(event),
    { passive: false },
  );
  /** Selects one line for navigation and clears any pending batch placement. */
  function selectOverviewLine(index: number) {
    if (!Number.isInteger(index) || !session.current.chart.judgeLineList?.[index]) {
      return false;
    }
    batchControls.cancel();
    timeline.cancelPlacement();
    // A line chosen from the overview replaces the shared multi-line selection.
    editorLineSelection.set([index]);
    session.current.selectLine(index);
    editorLine.set(String(index));
    return true;
  }
  /**
   * Moves the active line without dissolving a multi-line set.
   *
   * Ctrl+wheel steps the line being edited; the shared line list stays, so the
   * line field keeps its union and only the `(active)` annotation changes.
   */
  function selectActiveLine(index: number) {
    if (!Number.isInteger(index) || !session.current.chart.judgeLineList?.[index]) {
      return false;
    }
    batchControls.cancel();
    timeline.cancelPlacement();
    if (!session.current.multiLineActive) {
      editorLineSelection.set([index]);
    }
    session.current.selectLine(index);
    editorLine.set(String(index));
    return true;
  }
  /** Resolves a passive line-jump submission through the overview selection path. */
  function handleLineJump(submission: PrefixSequenceSubmission): void {
    if (submission.kind === "invalid") {
      notify({
        message: t("editor.app.notice.lineJumpInvalid"),
        level: "warning",
        duration: 4000,
        key: "editor.lineJump",
      });
      return;
    }
    if (submission.kind === "empty") {
      return;
    }
    const decoded = decodeLineJumpTokens(submission.tokens);
    if (decoded.kind === "invalid") {
      notify({
        message: t("editor.app.notice.lineJumpInvalid"),
        level: "warning",
        duration: 4000,
        key: "editor.lineJump",
      });
      return;
    }
    const index = decoded.value;
    if (selectOverviewLine(index)) {
      return;
    }
    const lineCount = session.current.chart.judgeLineList?.length ?? 0;
    if (!lineCount) {
      return;
    }
    notify({
      message: t("editor.app.notice.lineJumpMissing", { line: index, max: lineCount - 1 }),
      level: "warning",
      duration: 4000,
      key: "editor.lineJump",
    });
  }
  scope.add(
    bindPreviewSelection({
      stage: surfaces.timeline.stage,
      preview: realtimePreview,
      timeline,
      getSession: () => session.current,
      canSelectPreview: () => !showsAuthoringRegion(getEditorRegionSnapshot()),
      scope,
    }),
  );
  const home: ReturnType<typeof createEditorHomeRuntime> = createEditorHomeRuntime({
    documents,
    guardReplace,
    loadCandidate,
    reportError,
    getDocumentRecord: () => documentState.projectDocument,
    setDocumentRecord: (project) => {
      documentState.projectDocument = project;
    },
  });
  /**
   * Open one address-named project.
   *
   * A dead link is a normal outcome for a stale address, so it becomes a
   * notice rather than the full diagnostic dialog. The caller sees `false` and
   * the URL mirror falls back to the state that is actually on screen.
   */
  const openRouteProject = async (projectId: string): Promise<boolean> => {
    try {
      return await home.openProject(projectId);
    } catch (error) {
      console.warn("Unable to open the chart route", error);
      notify(t("editor.app.error.projectMissing"), "warning", 6000);
      return false;
    }
  };
  /** Open one imported project after preserving the editor's unsaved work. */
  const openImportedProject = async (projectId: string): Promise<void> => {
    const dirty = session.current.history.dirty || documentState.assetDirty;
    if (dirty) {
      const choice = await requestExitChoice({
        title: t("editor.app.dialog.unsavedChangesTitle"),
        description: t("editor.app.dialog.unsavedChangesBody"),
        saveLabel: t("common.action.save"),
        discardLabel: t("editor.app.dialog.openWithoutSaving"),
        cancelLabel: t("common.action.cancel"),
        priority: MODAL_PRIORITY.closePrompt,
      });
      if (choice === "cancel") {
        return;
      }
      if (choice === "save") {
        const result = await documentRuntime.save();
        if (!result || result.status === "save_conflict") {
          return;
        }
      }
    }
    await home.open(projectId);
  };
  /** Pick files or paths, import every one, and optionally open the single result. */
  const chooseImport = async (openAfterImport: boolean): Promise<void> => {
    let browserResource: string | undefined;
    try {
      let imported: readonly string[];
      if (documents) {
        imported = await home.importPaths(await documents.chooseImportPaths());
      } else {
        const files = await pickFiles({
          accept: CHART_FILE_ACCEPT,
          browserAccept: CHART_BROWSER_FILE_ACCEPT,
          multiple: true,
        });
        if (!files?.length) {
          return;
        }
        browserResource = files.map((file) => file.name).join(", ");
        imported = await home.importPickedFiles(files);
      }
      if (!openAfterImport || imported.length !== 1) {
        if (openAfterImport && imported.length > 1) {
          notify(t("editor.app.notice.droppedManyImported", { count: imported.length }), "info");
        }
        return;
      }
      await openImportedProject(imported[0]);
    } catch (error) {
      if (!browserResource) {
        throw error;
      }
      reportError(error, {
        operation: "welcome.import.browser",
        resource: browserResource,
      });
    }
  };
  scope.listen(window, IMPORT_CHART_EVENT, () => {
    void chooseImport(false).catch(reportError);
  });
  scope.listen(window, IMPORT_AND_OPEN_CHART_EVENT, () => {
    void chooseImport(true).catch(reportError);
  });
  scope.add(connectRpeImport(() => home.chooseRpeImport()));
  scope.add(connectPeImport(() => home.choosePeImport()));
  scope.add(connectExternalImport(() => home.chooseExternalImport()));
  // Debug and automation builds expose the same drop entry point the window
  // uses, so a test can route local paths without synthesizing an OS drag. The
  // probe shares the test flag with the public facade and dies with the scope.
  if ((globalThis as { __REDUX_TEST_API__?: unknown }).__REDUX_TEST_API__ === true) {
    Object.defineProperty(globalThis, "__REDUX_DROP_PATHS__", {
      configurable: true,
      value: (paths: string[]) => home.importPaths(paths),
    });
    Object.defineProperty(globalThis, "__REDUX_EDITOR_TEST__", {
      configurable: true,
      value: {
        /** Set the live multi-line note layout for headless rendering probes. */
        setMultiLineMerge: (enabled: boolean) => session.current.setMultiLineMerge(enabled),
      },
    });
    scope.add(() => {
      delete (globalThis as { __REDUX_DROP_PATHS__?: unknown }).__REDUX_DROP_PATHS__;
      delete (globalThis as { __REDUX_EDITOR_TEST__?: unknown }).__REDUX_EDITOR_TEST__;
    });
  }
  const workspaceNavigationBinding = bindWorkspaceNavigation({
    atHome,
    hasDocument,
    resetLineSwitcher: () => lineSwitcher.reset(),
    setMuteCurrentLine: (muted) => {
      hitSounds.onlyCurrentLine = muted;
    },
    setLineInfoVisible: lineInfo.setVisible,
    pausePlayback: () => playback.pause(),
    cancelTimelinePlacement: () => timeline.cancelPlacement(),
    refreshHome: () => home.refresh(),
    invalidate,
    hasUnsavedChanges: () => session.current.history.dirty || documentState.assetDirty,
    save,
    closeDocument: closeTheDocument,
    reportError,
  });
  scope.add(workspaceNavigationBinding.dispose);
  const workspaceNavigation = workspaceNavigationBinding.navigation;
  scope.add(
    bindRouteDocumentActions({
      openProject: openRouteProject,
      leaveEditor: () => workspaceNavigation.leaveForRoute(),
      showEditor: () => workspaceNavigation.setHome(false),
    }),
  );

  /** Forwards a context-menu request to the marker controller when it exists. */
  function openTimelineContextMenu(event: MouseEvent, canvas: HTMLCanvasElement | null = null) {
    timelineMarkerController?.openContextMenu(event, canvas);
  }
  /** Repaints the transport markers after the session or duration changes. */
  function renderTimelineMarkers() {
    timelineMarkerController?.render();
  }

  /** Writes the timeline, preview, audio, and hit-sound settings to preferences. */
  function persistEditor() {
    persistEditorSettings({
      timeline: timeline.viewport,
      realtimePreview,
      audio,
      hitSounds,
    });
  }

  const updateLineInfo = lineInfo.update;

  sessionRendererRef.current = createEditorSessionRenderer({
    data: {
      notes: ui.notes,
      session: () => session.current,
      timeline,
      tempo: {
        get: tempo.get,
        setEntries: tempo.setEntries.bind(tempo),
      },
      hitSounds,
      currentBeat,
      updateLineInfo,
      syncMedia: () => documentRuntime.metadataMedia.sync(),
    },
    readouts: {
      editClock,
      createChartInfoPresenter: () => new EditorChartInfoPresenter(),
      renderTimelineMarkers,
    },
    panels: {
      ui,
      timeline,
      layerButtons,
      multiEdit,
      multiLinePanel,
      currentBeat,
      reportError,
      notify,
      nudgeBeatInput,
      hitSoundOptions: inspectorRuntime.hitSoundOptions,
    },
    selection: {
      layer: () => timeline.gestures.layer,
      state: () => ({
        multiEditCommitting: Boolean(multiEdit.committing),
        trajectoryActive: Boolean(trajectoryPanel.active),
        curveEditorOpen: curveEditor.isOpen,
      }),
      effects: {
        syncMulti: () => multiEdit.sync(),
        activatePane: (name) => {
          // Only the curve pane is deactivated when another pane takes over, so
          // a later non-pointer selection cannot resurrect it underneath.
          if (name !== "curve") {
            curveEditor.deactivate();
          }
          activatePane(name);
        },
        openMulti: (focus) => multiEdit.open(focus),
        deactivateCurve: () => curveEditor.deactivate(),
        openTrajectory: (event, lineIndex, layer) => trajectoryPanel.open(event, lineIndex, layer),
        closePane: () => {
          curveEditor.deactivate();
          closePane();
        },
      },
    },
    activePane: () => ui.activeInspector.get(),
    invalidate,
  });

  session.current.addEventListener("change", (event) => {
    const kind = (event as CustomEvent<{ kind?: string }>).detail?.kind;
    if (kind === "selection") {
      scheduleSelectionRender();
      return;
    }
    scheduleSessionRender();
  });
  /**
   * Republish the unsaved flag whenever the document can have changed.
   *
   * `history.dirty` flips on the first edit and back on save; an asset mutation
   * sets `assetDirty` without a history entry, so both are read here and the
   * title bar sees one value.
   */
  function publishDirty(): void {
    const current = getEditorVisibility();
    const dirty =
      current.hasDocument && (session.current.history.dirty || documentState.assetDirty);
    const readOnly = !session.current.editable;
    if (dirty !== current.dirty || readOnly !== current.readOnly) {
      setEditorVisibility({ ...current, dirty, readOnly });
    }
  }
  /** Late-bound settings pass a replacement session adopts on install. */
  const sessionSettings = { apply: null as null | (() => void) };
  const documentRuntime = createDocumentRuntime({
    scope,
    documents,
    // A native archive open that holds no RPE chart is converted through the
    // external import pipeline instead of surfacing `pez_chart_missing`.
    openExternalChart: (path) => home.importExternalChartFile(path),
    // File-open and the Welcome import action share the Project-backed path.
    // The native fallback remains available for formats the importer declines.
    openFileThroughProject: (path) => home.importAndOpenFile(path),
    session,
    applySessionSettings: () => sessionSettings.apply?.(),
    ui,
    document: documentState,
    tempo: tempo.get,
    resources: {
      preview: {
        audio: previewRuntime.audio,
        hitSounds: previewRuntime.hitSounds,
        images: previewRuntime.images,
        lineInfoScene: previewRuntime.lineInfoScene,
        realtimePreview: previewRuntime.realtimePreview,
        captureFrame,
        captureFrameData,
        clearFrameDataScene: () => frameDataScene.clear(),
      },
      timeline: {
        audioAnalysis: timelineRuntime.audioAnalysis,
        lineSwitcher: timelineRuntime.lineSwitcher,
        scrubberSpectrumLoader: timelineRuntime.scrubberSpectrumLoader,
        timeline: timelineRuntime.timeline,
      },
      playback: {
        autoSave: playbackRuntime.autoSave,
        playback: playbackRuntime.playback,
      },
      inspector: {
        assetLibrary: inspectorRuntime.assetLibrary,
        curveEditor: inspectorRuntime.curveEditor,
        trajectoryPanel: inspectorRuntime.trajectoryPanel,
      },
    },
    invalidate,
    renderSession,
    scheduleRenderSession: scheduleSessionRender,
    resetSelectionView: () => {
      sessionRendererRef.current?.resetSelectionRouting();
      const active = ui.activeInspector.get();
      // Curve authoring keeps its inspector through stray workspace clicks.
      if (active !== "curve" && active !== "curve-preview") {
        closePane();
      }
    },
    resetEditClock: (initialSeconds = 0) => editClock.setBaseline(initialSeconds),
    currentEditSeconds: () => editClock.seconds,
    setHasDocument,
    hasDocument,
    setHome: workspaceNavigation.setHome,
    reportError,
    notify,
    renderTimelineMarkers,
    chartSeconds,
    offsetSeconds,
    waitForFirstRender: frameRuntime.waitForFirstRender,
  });
  const { documentSaver } = documentRuntime;
  projectBackup = documentRuntime.backup;
  /** Runs a document action after the unsaved-changes confirmation. */
  function guardReplace(action: () => unknown): Promise<boolean> {
    return documentRuntime.guardReplace(action);
  }
  /** Loads a parsed candidate through the document runtime. */
  async function loadCandidate(
    candidate: EditorCandidate,
    nextAssets: AssetMap,
    task?: LoadTask,
  ): Promise<void> {
    bindCurrentDocumentAssets(nextAssets);
    return documentRuntime.loadCandidate(candidate, nextAssets, task);
  }
  /** Saves the live document into the Project document store. */
  function save(): Promise<unknown> {
    return documentRuntime.save();
  }
  /** Closes the document and returns the editor to the home screen. */
  function closeTheDocument(): void {
    documentRuntime.closeDocument();
  }
  scope.add(
    connectTransport({
      togglePlayback,
      seekBeat,
      playback,
      audioSeconds: previewRuntime.position.audioSeconds,
      playing: () => audio.playing,
      getSession: () => session.current,
      invalidate,
      reportError,
    }),
  );
  const editTimelineEvent = createTimelineEventAction({
    getSession: () => session.current,
    timeline,
    currentBeat,
    activateEventsPane: () => activatePane("events"),
    notify,
  });
  /** One exact grid division, shared by every beat control on this session. */
  function nudgeBeatInput(value: Beat, direction: number): Beat | null {
    try {
      return nudgeBeat(value, direction, timeline.viewport.division);
    } catch (error) {
      reportError(error);
      return null;
    }
  }
  let activeCanvas: CanvasShortcutTarget | null = null;
  const resolveCanvasTarget = (event: Event): CanvasShortcutTarget | null => {
    const target = canvasShortcutTarget(event, surfaces, session.current.focus);
    if (target) {
      activeCanvas = target;
    }
    return target;
  };
  const { applySettings: applyDisplaySettings } = bindEditorInteractions({
    runtime: {
      scope,
      getSession: () => session.current,
      persistEditor,
      invalidate,
      atHome,
      hasDocument,
      canvasTarget: resolveCanvasTarget,
      activeCanvasTarget: () => activeCanvas,
      clearCanvasTarget: () => {
        activeCanvas = null;
      },
      currentBeat,
      seekBeat,
      save,
      reportError,
      notify,
      lineJump: handleLineJump,
      lineJumpToken: lineJumpDigitToken,
      cancelTimelineZoom: () => zoomAnimator.cancel(),
      inputDispatcher,
    },
    timeline: {
      timeline,
      audioAnalysis,
      lineSwitcher,
      eventInteraction,
      progress: ui.progress,
    },
    playback: {
      audio,
      hitSounds,
      realtimePreview,
      playback,
      togglePlayback,
    },
    editing: {
      linePanel,
      curveEditor,
      batchControls,
      lineInfo,
      selectionClipboard,
      openMultiLinePanel: inspectorRuntime.openMultiLinePanel,
      showLineInfo: () => {
        lineInfo.toggle();
        updateLineInfo();
      },
      resetCamera: () => viewControls.resetCamera(),
      toggleGameUi: () => viewControls.toggleGameUi(),
      closePane,
    },
  });

  bindEditorWindowEvents(
    {
      hasUnsavedChanges: () => session.current.history.dirty || documentState.assetDirty,
      invalidate,
      resetFrameTimestamp: frameRuntime.resetFrameTimestamp,
    },
    scope,
  );
  scope.add(
    bindTimelineMarkerResize({
      stage: surfaces.timeline.stage,
      scrubber: surfaces.transport.scrubberWrap,
      renderMarkers: renderTimelineMarkers,
      drawScrubberSpectrum: () => scrubberSpectrum.draw(),
      invalidate,
      disposeMarkers: () => timelineMarkerController?.dispose(),
    }),
  );
  frameRuntime.install({
    contentRefreshRate: readEditorRefreshRate,
    visibility: {
      atHome,
      hasDocument,
      documentHidden: () => document.hidden,
      windowFocused: () => document.hasFocus(),
    },
    clock: {
      audio,
      timeline,
      lineSwitcher,
      editClock,
      hitSounds,
      session: () => session.current,
      tempo: tempo.get,
      chartSeconds,
      drawSeconds,
      invalidate,
    },
    drawing: {
      audio,
      playbackPending: () => playback.pending,
      timeline,
      batchControls,
      lineSwitcher,
      multiEdit,
      selectionOverlay,
      timelineOverview,
      renderTimelineMarkers,
      trajectoryPanel,
      audioAnalysis,
      realtimePreview,
      offsetSeconds,
      waveformOffsetSeconds,
      updateLineInfo,
      completeFirstRender: frameRuntime.completeFirstRender,
      authoringRegionVisible: () => showsAuthoringRegion(getEditorRegionSnapshot()),
    },
    readouts: {
      notes: ui.notes,
      audio,
      playheadAudioSeconds: previewRuntime.position.playheadAudioSeconds,
      timeline,
      progress: ui.progress,
      editClock,
      chartSeconds,
      chartInfoVisible: () => getChartInfoExpanded(),
      chartInfoPresenter: () => sessionRendererRef.current?.chartInfoPresenter(),
    },
    autosave: {
      clock: autoSave,
      session: () => session.current,
      lastDraftDocument: () => documentState.lastDraftDocument,
      enabled: () => runtimeValues.autosaveEnabled.get() && !collaborationRoomDocument.get(),
      seconds: () => Number(runtimeValues.autosaveSeconds.get() ?? 60),
    },
    metrics: playbackMetrics,
  });
  applyDisplaySettings();
  // The settings pass above only covered the session mounted at boot. Document
  // installs replace the session with one that starts from constructor
  // defaults, so the installer re-runs this same pass for the new document.
  sessionSettings.apply = applyDisplaySettings;
  viewControls.applyRegionVisibility();
  renderSession();
  workspaceNavigation.setHome(true);
  frameRuntime.wake();
  bindEditorLanguageRefresh({
    scope,
    hasDocument,
    getSession: () => session.current,
    notes: ui.notes,
    getTempo: tempo.get,
    reportError,
    onNudge: nudgeBeatInput,
    hitSoundOptions: inspectorRuntime.hitSoundOptions,
  });

  timeline.gestures.eventPlacementType = timeline.eventTypes[0];

  let disposePlayback = () => {};
  let disposeSelection = () => {};
  /**
   * One quit confirmation for every close barrier.
   *
   * The plan composes unsaved changes and room ownership into one prompt, so a
   * dirty host sees one decision instead of a room prompt followed by a save
   * prompt. Saving runs before the room is closed or left; a failed save keeps
   * the window open.
   */
  const confirmClose = async (): Promise<boolean> => {
    const plan = planAppClose({
      hasDocument: getEditorVisibility().hasDocument,
      dirty: session.current.history.dirty || documentState.assetDirty,
      roomDocument: collaborationRoomDocument.get(),
      collaboration: collaborationRoom.get(),
      collaborationPreparing: collaborationPreparing.get(),
    });
    if (plan.room === "none" && !plan.dirty) {
      return true;
    }
    const answer = await requestActionChoice({
      title: t(plan.titleKey),
      description: (plan.descriptionKeys ?? [plan.descriptionKey]).map((key) => t(key)).join(" "),
      entries: plan.choices.map((choice) => ({
        value: choice.action,
        label: t(choice.labelKey),
        variant: choice.variant,
      })),
      cancelValue: "cancel",
      priority: MODAL_PRIORITY.closePrompt,
    });
    if (answer === "cancel") {
      return false;
    }
    if (answer === "save") {
      try {
        const result = await documentRuntime.save();
        // Once the explicit save finished, the confirmed quit must close the
        // window instead of being held back by a dirty flag settling behind it.
        if (!isSavedResult(result) && (session.current.history.dirty || documentState.assetDirty)) {
          return false;
        }
      } catch (failure) {
        reportError(failure);
        return false;
      }
    }
    if (plan.room !== "none") {
      collaborationRoomExit.exit();
    }
    return true;
  };
  scope.add(clearToasts);
  scope.add(() => disposePlayback());
  scope.add(() => disposeSelection());
  scope.add(() => frameRuntime.dispose());
  scope.add(() => home.dispose());
  scope.add(() => trajectoryPanel.dispose());
  scope.add(() => sessionRendererRef.current?.dispose());
  scope.add(() => multiEdit.dispose());
  scope.add(() => previewRuntime.dispose());
  scope.add(() => audioAnalysis.setBuffer(null));
  scope.add(() => documents?.close());
  scope.add(() => lineSwitcher.reset());
  scope.add(() => multiLinePanel.dispose());
  scope.add(() => linePanel.dispose());
  scope.add(() => assetLibrary.dispose());
  scope.add(() => session.current.removeEventListener("change", renderSession));
  scope.add(() => ui.notes.livePosition.set(null));
  const dispose = () => scope.dispose();
  disposePlayback = bindEditorPlayback({
    getSession: () => session.current,
    tempo: tempo.get,
    audio,
    playback,
    offsetSeconds,
    hasDocument,
    invalidate,
    preview: realtimePreview,
    images,
    metrics: playbackMetrics,
  });
  disposeSelection = bindEditorSelection(
    () => session.current,
    timeline,
    selectionClipboard,
    session.subscribe,
  );
  /**
   * Apply the address that was present before the first render.
   *
   * Only an address opens a document at launch: a chart route opens that
   * project, and every other launch keeps the editor at home. Nothing is
   * reopened from the previous run, so a restart, a crash, a reload, and a hot
   * reload all start on the Project document store until the user opens a chart. The settled
   * flag lets the URL mirror wait until this work finishes.
   */
  const applyBootRoute = async (): Promise<void> => {
    try {
      const boot = getBootRoute();
      if (boot?.kind === "chart") {
        await openRouteProject(boot.projectId);
      }
    } finally {
      markBootSettled();
    }
  };

  if (documents) {
    bindDesktopLifecycle({
      documents,
      addCleanup: (cleanup) => scope.add(cleanup),
      openPaths: documentRuntime.openPaths,
      // A drop is an import only: opening an imported project is an explicit
      // action, so a drop never silently replaces the current document.
      dropPaths: async (paths) => {
        if (atHome()) {
          const mediaPath = paths.length === 1 && mediaKindForFileName(paths[0]) ? paths[0] : null;
          if (mediaPath) {
            const droppedFiles = await readDroppedAssetFiles([mediaPath]).catch(
              (error: unknown) => {
                reportError(error);
                return [];
              },
            );
            const media = droppedFiles[0];
            if (media && (await createNewChartFromMedia(droppedAssetFileToFile(media)))) {
              return;
            }
          }
          await home.importPaths(paths);
          return;
        }
        const drawer = getDrawerState();
        const assetsOpen =
          getWorkspaceModeState().id === "assets" ||
          ui.activeInspector.get() === "assets" ||
          (drawer.open && drawer.pane === "assets");
        if (assetsOpen) {
          await assetLibrary.importPaths(paths);
          return;
        }
        const imported = await home.importPaths(paths);
        if (!imported.length) {
          return;
        }
        if (imported.length > 1) {
          // A folder can yield several charts; opening one of them without asking
          // would pick for the user, so the Project document store keeps them and the notice says
          // where they went.
          notify(t("editor.app.notice.droppedManyImported", { count: imported.length }), "info");
          return;
        }
        // Keep the result in the Project document store; the user can open it from the card.
      },
      applyBootRoute,
      markBootSettled,
      persistPreferences: async () => {
        await preferences.flush();
      },
      pendingSave: () => documentSaver.pending?.then(() => undefined) ?? null,
      confirmClose,
      dispose,
      reportError,
      notifyUnsupported: () => notify(t("editor.app.notice.desktopEnvironment"), "warning"),
    });
  } else {
    bindBrowserLifecycle({
      applyBootRoute,
      reportError,
    });
  }
  const runtime = createEditorRuntime({
    getSession: () => session.current,
    timeline,
    audio,
    audioOffsetSeconds: offsetSeconds,
    displayOffsetSeconds: authoredOffsetSeconds,
    preview: realtimePreview,
    scope,
    documents,
    ui,
    providers: {
      session,
      preview: previewRuntime,
      timeline: timelineRuntime,
      playback: playbackRuntime,
      inspector: inspectorRuntime,
      document: documentRuntime,
    },
    dispose,
  });
  runtimeRef.current = runtime;
  return { runtime };
}
