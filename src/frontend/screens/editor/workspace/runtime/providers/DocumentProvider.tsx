/* eslint-disable max-lines -- this provider owns the mounted document lifecycle seams. */
/** Owns document replacement, loading, music, persistence, and file actions. */
import { createContext, useContext, type ReactNode } from "react";
import { EXPORT_DOCUMENT_EVENT } from "../../../../../../core/shell/shellEventNames.ts";
import { assetPath, resourceReferences } from "../../../../../../core/global/document/resources.ts";
import type { LoadTask } from "../../../../../../core/global/document/loading.ts";
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { ChartDiagnostic } from "../../../../../../core/global/chart/diagnostics.ts";
import { createChart, type Chart } from "../../../../../../core/global/chart/chart.ts";
import { createStarterChart } from "../../../../../../core/global/chart/starterChart.ts";
import { migrateLegacyNoiseLines } from "../../../../../../core/global/chart/noise/legacyNoiseMigration.ts";
import {
  bumpCollaborationAssetRevision,
  collaborationRoom,
  collaborationRoomDocument,
} from "../../../../../../core/collaboration/ui.ts";
import { bindDocumentAssetSync } from "../../../../../../core/collaboration/documentAssetSync.ts";
import type { AssetMap, EditorCandidate } from "../../../../../../core/global/document/types.ts";
import { materializeAssets } from "../../../../../../core/global/documentStore/document.ts";
import { openFiles } from "../../../../../../core/global/document/import.ts";
import { parseChartEntriesOffThread } from "../../document/open/chartParseOffThread.ts";
import { openChartDocumentFromBytes } from "../../document/open/chartStreamOffThread.ts";
import { readZipOffThread } from "../../document/open/zipReadOffThread.ts";
import type { SaveResult } from "../../../../../../core/global/document/desktopTypes.ts";
import { connectDocumentApi } from "../../../../../../core/edit/document/api.ts";
import { connectChartApi } from "../../../../../../core/edit/chart/api.ts";
import { connectTransactionApi } from "../../../../../../core/edit/transaction/service.ts";
import { getEditorVisibility } from "../../../../../../core/edit/state/visibility.ts";
import type { EditorSessionRuntime } from "./SessionProvider.tsx";
import type { EditorUiState } from "../composition/editorUiState.ts";
import type { PreviewRuntime } from "./PreviewProvider.tsx";
import type { TimelineRuntime } from "./TimelineProvider.tsx";
import type { PlaybackRuntime } from "./PlaybackProvider.tsx";
import type { InspectorRuntime } from "./InspectorProvider.tsx";
import type { ResourceScope } from "../../../../../../core/utils/resourceScope.ts";
import type { TauriDocumentStore } from "../../../../../../core/platform/desktop/documentStore.ts";
import type { DocumentRef } from "../../../../../../core/global/documentStore/types.ts";
import { createDocumentRelease } from "../../document/lifecycle/release.ts";
import { createSessionInstaller } from "../../document/lifecycle/sessionInstaller.ts";
import { createDocumentPresentation } from "../../document/lifecycle/presentation.ts";
import { createDocumentReplacer } from "../../document/lifecycle/replacer.ts";
import { createQueuedCandidateLoader } from "../../document/lifecycle/queuedCandidateLoader.ts";
import { prepareEditorCandidate } from "../../document/lifecycle/candidatePreparation.ts";
import { createDocumentSaver } from "../../document/save/saver.ts";
import { editorDocumentId } from "../../../../../../core/edit/state/publishedValues.ts";
import { showToast } from "../../../../../../design/patterns/ToastHost.tsx";
import { createMusicLoader } from "../../document/open/musicLoader.ts";
import { createMetadataMedia } from "../../document/open/metadataMedia.ts";
import { createLocalChartingStatsTracker } from "../../../../../platform/localChartingStats.ts";
import { createCandidateLoader } from "../../document/open/candidateLoader.ts";
import { openNativeChartPath } from "../../document/open/nativeOpenFallback.ts";
import { values } from "../../../../../../core/state/values.ts";
import {
  createDocumentLeaseManager,
  documentKeyForCandidateName,
  documentKeyForPath,
  documentKeyForProject,
  type DocumentLeaseHandle,
} from "../../document/open/documentLease.ts";
import { localService } from "../../../../../../core/global/documentStore/service.ts";
import { openDocumentChartDocument } from "../../../../../../core/global/documentStore/document.ts";
import { documentCandidate } from "../../document/open/projectCandidate.ts";
import { serverOrigin } from "../../../../../../core/global/documentStore/client.ts";
import { editorDocumentCoverUrl } from "../../../../../app/coverBackdropUrl.ts";
import {
  connectDocumentService,
  resolveNewChartDetectionAfterAudio,
} from "../../document/lifecycle/service.ts";
import type { DocumentLoadReason } from "../../document/lifecycle/service.ts";
import { showExportDialog } from "../../document/export/exportPrompt.ts";
import { setProgressDuration } from "../../../../../chrome/transport/chartProgressState.ts";
import { displayValues } from "../../../../settings/editorDisplaySettings.ts";
import { requestChoice, requestConfirm } from "../../../../../overlays/modals/prompts.ts";
import { t } from "../../../../../../i18n/index.ts";
import { extensionRegistry } from "../../../../../../core/extensions/runtime.ts";
import { createDocumentChangeCoordinator } from "../../../../../../core/edit/document/changeCoordinator.ts";
import { toDocumentRevisions } from "../../../../../../core/contracts/revisions.ts";
import { chartFingerprint } from "../../../../../../core/edit/document/chartRevision.ts";
import { createDiskChangeObserver } from "../../../../../../core/edit/document/diskChangeObserver.ts";
import {
  createDiskChangeResolver,
  type DiskChangeAction,
} from "../../../../../../core/edit/document/diskChangeResolution.ts";
import { connectMcpApi } from "../../../../../../core/edit/mcp/api.ts";
import { createMcpAdapter } from "../../../../../../core/edit/mcp/adapter.ts";
import { getChartApi } from "../../../../../../core/edit/chart/api.ts";
import { getTemporalAnalysisApi } from "../../../../../../core/edit/analysis/api.ts";
import {
  applyChartTransaction,
  cancelPreviewTransaction,
  previewChartTransaction,
  validateChartTransaction,
} from "../../../../../../core/edit/transaction/preview.ts";
import { clearActiveMcpProposal } from "../../../../../../core/edit/mcp/proposal.ts";
import { clearAiProposalRequests } from "../../../../../../core/edit/mcp/aiSessions.ts";
import { aiTransactionIssues } from "../../../../../../core/edit/aiEditingPolicy.ts";
import { mcpAccessMode, mcpEnabled } from "../../../../../../core/mcp/enabled.ts";
import { notifyMcpBridgeState } from "../../../../../platform/mcpBridge.ts";
import { clearTemporaryScripts } from "../../../../../../core/scripts/scriptRegistry.ts";
import type {
  PreviewFrameImage,
  PreviewFrameSpec,
} from "../../../../../../core/edit/preview/frame.ts";
import type {
  PreviewFrameDataResult,
  PreviewFrameDataSpec,
} from "../../../../../../core/edit/preview/frameData.ts";
import type { SessionMutationGate } from "../../../../../../core/edit/session/session.ts";
import {
  clearTimingDetectionPending,
  markTimingDetectionPending,
  notifyTimingDetectionAudioLoaded,
  openTimingDetection,
  takeTimingDetectionPending,
} from "../../timingDetection/timingDetectionState.ts";
import { readTimingDetectionPreference } from "../../document/lifecycle/newChartDetectionPreference.ts";

/** Report one public document-open stage to the optional browser benchmark. */
function reportDocumentOpenTiming(stage: string, durationMs: number): void {
  const probe = (
    globalThis as typeof globalThis & {
      __reduxDocumentLoadTimingProbe?: (sample: { stage: string; durationMs: number }) => void;
    }
  ).__reduxDocumentLoadTimingProbe;
  probe?.({ stage, durationMs });
}

/** Mutable document fields shared by the inspectors and save paths. */
export interface WorkspaceDocumentState {
  assets: AssetMap;
  assetFolders: Set<string>;
  assetDirty: boolean;
  chartName: string;
  projectDocument: DocumentRef | null;
  lastDraftDocument: Chart | undefined;
  markAssetDirty(): void;
}

/** Document loading, saving, replacement, and file actions for one editor mount. */
export interface DocumentRuntime {
  readonly metadataMedia: ReturnType<typeof createMetadataMedia>;
  readonly replaceChart: (
    chart: Chart,
    name: string,
    assets?: AssetMap,
    folders?: string[],
    loadImages?: boolean,
    diagnostics?: ChartDiagnostic[],
    readOnly?: boolean,
  ) => void;
  /** Install an authoritative external chart as an unsaved open document. */
  readonly adoptChart: (chart: Chart, name: string) => void;
  readonly loadCandidate: (
    candidate: EditorCandidate,
    assets: AssetMap,
    task?: LoadTask,
    reason?: DocumentLoadReason,
  ) => Promise<void>;
  readonly save: () => Promise<SaveResult | null>;
  readonly saveAs: () => Promise<SaveResult | null>;
  /**
   * Commit a background Project revision for crash recovery without marking the
   * live session saved. The browser host uses it because it has no native
   * recovery store.
   */
  readonly backup: (onProgress?: (value: number) => void) => Promise<SaveResult | null>;
  readonly documentSaver: ReturnType<typeof createDocumentSaver>;
  readonly currentAssets: () => AssetMap;
  readonly currentChartName: () => string;
  /** The open chart's cover URL, resolved through the Project document store or its asset map. */
  readonly coverUrl: () => string;
  /** Install a verified room or Project asset and refresh the surfaces that use it. */
  readonly adoptAsset: (
    name: string,
    bytes: Uint8Array,
    options?: { readonly markDirty?: boolean },
  ) => void;
  /** Remove an asset from the open document cache and refresh the surfaces that use it. */
  readonly removeAsset: (name: string, options?: { readonly markDirty?: boolean }) => void;
  readonly guardReplace: (action: () => unknown) => Promise<boolean>;
  readonly installBlankChart: () => void;
  readonly closeDocument: () => boolean;
  /** Close the open document without a close hook; used to discard a room copy. */
  readonly discardDocument: () => void;
  readonly openPaths: (paths: string[]) => Promise<void>;
}

/** The document lifecycle only consumes these slices of the feature runtimes. */
type DocumentPreviewResources = Pick<
  PreviewRuntime,
  "audio" | "hitSounds" | "images" | "lineInfoScene" | "realtimePreview"
> & {
  /** Renders one detached chart frame for the MCP frame route. */
  readonly captureFrame: (
    request: PreviewFrameSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameImage>;
  /** Evaluates structured chart frame data for the MCP frame-data route. */
  readonly captureFrameData?: (
    request: PreviewFrameDataSpec,
    signal?: AbortSignal,
  ) => Promise<PreviewFrameDataResult>;
  /** Clears the cached headless scene used by structured frame-data sampling. */
  readonly clearFrameDataScene?: () => void;
};

type DocumentTimelineResources = Pick<
  TimelineRuntime,
  "audioAnalysis" | "lineSwitcher" | "scrubberSpectrumLoader" | "timeline"
>;

type DocumentPlaybackResources = Pick<PlaybackRuntime, "autoSave" | "playback">;

type DocumentInspectorResources = Pick<
  InspectorRuntime,
  "assetLibrary" | "curveEditor" | "trajectoryPanel"
>;

interface DocumentRuntimeResources {
  preview: DocumentPreviewResources;
  timeline: DocumentTimelineResources;
  playback: DocumentPlaybackResources;
  inspector: DocumentInspectorResources;
}

const DocumentRuntimeContext = createContext<DocumentRuntime | null>(null);

/** Publishes the document runtime to descendants, or null before it exists. */
export function DocumentProvider({
  runtime,
  children,
}: {
  runtime: DocumentRuntime | null;
  children: ReactNode;
}) {
  return (
    <DocumentRuntimeContext.Provider value={runtime}>{children}</DocumentRuntimeContext.Provider>
  );
}

/** Reads the document runtime, or null while it is not mounted. */
export function useDocumentRuntime(): DocumentRuntime | null {
  return useContext(DocumentRuntimeContext);
}

/** Builds the document lifecycle, APIs, and persistence bindings for one mount. */
export function createDocumentRuntime(options: {
  scope: ResourceScope;
  documents: TauriDocumentStore | null;
  /**
   * Converts one external chart package and opens the imported project; false
   * when the path is not a supported external format. Used only when a native
   * archive open finds no RPE chart entry.
   */
  openExternalChart?: (path: string) => Promise<boolean>;
  /** Imports a native chart into the Project document store and opens the imported project. */
  openFileThroughProject?: (path: string) => Promise<boolean>;
  session: Pick<EditorSessionRuntime, "current" | "replace">;
  /** Re-applies editor preferences a replacement session does not inherit. */
  applySessionSettings?: () => void;
  ui: Pick<EditorUiState, "progress">;
  document: WorkspaceDocumentState;
  resources: DocumentRuntimeResources;
  invalidate(): void;
  renderSession(): void;
  scheduleRenderSession?(): void;
  resetSelectionView(): void;
  resetEditClock(initialSeconds?: number): void;
  /** Active seconds on the editor clock, used to accumulate charting time. */
  currentEditSeconds(): number;
  setHasDocument(value: boolean): void;
  hasDocument(): boolean;
  setHome(value: boolean): void;
  reportError(error: unknown): void;
  notify(message: string, severity?: string): void;
  renderTimelineMarkers(): void;
  chartSeconds(): number;
  offsetSeconds(): number;
  /** Active tempo map for the preview scene prepared during an open. */
  tempo(): TempoMap;
  waitForFirstRender(task: LoadTask): Promise<void>;
}): DocumentRuntime {
  const getSession = () => options.session.current;
  const getAssets = () => options.document.assets;
  const getChartName = () => options.document.chartName;
  const localStats = createLocalChartingStatsTracker({
    currentEditSeconds: options.currentEditSeconds,
  });
  const { preview, timeline, playback, inspector } = options.resources;
  const documentCoordinator = createDocumentChangeCoordinator();
  const mutationGate: SessionMutationGate = {
    run: (kind, operation) =>
      documentCoordinator.admitSync({
        kind,
        run: operation,
        // `History.record` already fingerprinted the chart it just committed;
        // asking `chartFingerprint` for the same object is a WeakMap hit instead
        // of a second full-chart serialization (~400 ms on a 30k-event chart).
        // The saved baseline comes from history so the coordinator mirrors one
        // dirty-state owner rather than maintaining a second saved chart.
        revisions: () => {
          const history = getSession().history;
          return {
            chartFingerprint: history.fingerprint(),
            savedChartFingerprint: history.savedFingerprint,
          };
        },
      }),
  };
  options.session.current.setMutationGate(mutationGate);
  /** Whether the open document has unsaved chart or asset changes. */
  const isDirty = (): boolean =>
    options.hasDocument() && (getSession().history.dirty || options.document.assetDirty);
  let documentCaptureController = new AbortController();
  /** Aborts any in-flight frame or frame-data capture tied to the outgoing document. */
  const abortDocumentCaptures = (): void => {
    documentCaptureController.abort();
    documentCaptureController = new AbortController();
  };
  /** Runs one capture callback with a signal aborted on caller cancel or document teardown. */
  const runDocumentCapture = async <T,>(
    run: (signal: AbortSignal) => Promise<T>,
    callerSignal?: AbortSignal,
  ): Promise<T> => {
    const controller = new AbortController();
    const documentSignal = documentCaptureController.signal;
    const abort = () => controller.abort();
    const createAbortError = () =>
      Object.assign(new Error("Capture was cancelled"), { name: "AbortError" });
    if (callerSignal?.aborted || documentSignal.aborted) {
      throw createAbortError();
    }
    callerSignal?.addEventListener("abort", abort, { once: true });
    documentSignal.addEventListener("abort", abort, { once: true });
    try {
      const value = await run(controller.signal);
      if (controller.signal.aborted) {
        throw createAbortError();
      }
      return value;
    } finally {
      callerSignal?.removeEventListener("abort", abort);
      documentSignal.removeEventListener("abort", abort);
    }
  };
  /** Describes the open document for the public document API. */
  const documentDescriptor = () => {
    const current = options.documents?.current;
    if (!options.hasDocument()) {
      return { status: "empty" as const, path: null, name: "", format: "memory" as const };
    }
    if (!current) {
      return {
        status: "open" as const,
        path: null,
        name: options.document.chartName,
        format: "memory" as const,
      };
    }
    return {
      status: "open" as const,
      path: current.path,
      name: current.chart_name,
      format: current.packed ? ("pez" as const) : ("json" as const),
    };
  };
  const captureFrameData = options.resources.preview.captureFrameData;
  const mcpAdapter = createMcpAdapter({
    state: () => {
      const current = documentCoordinator.snapshot();
      const descriptor = documentDescriptor();
      return {
        lifecycle: current.lifecycle,
        operation: current.operation,
        source: current.source,
        dirty: current.dirty,
        name: descriptor.name,
        title: options.hasDocument() ? (getSession().chart.META.name ?? "") : "",
        path: descriptor.path,
        format: descriptor.format,
        revisions: toDocumentRevisions(current.revisions),
      };
    },
    hasDocument: options.hasDocument,
    chart: () => getChartApi(),
    validate: (request) =>
      validateChartTransaction(options.hasDocument() ? getSession() : null, request, {
        currentGeneration: documentCoordinator.snapshot().revisions.generation,
      }),
    aiPolicy: (request) =>
      aiTransactionIssues(request, options.hasDocument() ? getSession().chart : null),
    transaction: {
      coordinator: documentCoordinator,
      apply: (request, context) =>
        applyChartTransaction(options.hasDocument() ? getSession() : null, request, undefined, {
          expectedFingerprint: context.expectedChartFingerprint,
          currentGeneration: documentCoordinator.snapshot().revisions.generation,
          origin: context.origin,
        }),
      preview: (request) =>
        previewChartTransaction(options.hasDocument() ? getSession() : null, request, {
          currentGeneration: documentCoordinator.snapshot().revisions.generation,
        }),
      applyPreview: (previewId, context) =>
        applyChartTransaction(options.hasDocument() ? getSession() : null, previewId, undefined, {
          expectedFingerprint: context.expectedChartFingerprint,
          currentGeneration: documentCoordinator.snapshot().revisions.generation,
          origin: context.origin,
        }),
      cancelPreview: (previewId) =>
        cancelPreviewTransaction(options.hasDocument() ? getSession() : null, previewId),
    },
    frame: (request, signal) =>
      runDocumentCapture(
        (combinedSignal) => options.resources.preview.captureFrame(request, combinedSignal),
        signal,
      ),
    ...(captureFrameData
      ? {
          frameData: (request, signal) =>
            runDocumentCapture(
              (combinedSignal) => captureFrameData(request, combinedSignal),
              signal,
            ),
        }
      : {}),
    accessMode: mcpAccessMode,
    writeAllowed: () => {
      const room = collaborationRoom.get();
      return !(room.roomId && room.role === "viewer");
    },
    session: () => getSession(),
    viewport: () => {
      if (!options.hasDocument()) {
        return null;
      }
      const viewport = timeline.timeline.viewport;
      const first = viewport.beatAt(0);
      const second = viewport.beatAt(viewport.viewHeight());
      if (!Number.isFinite(first) || !Number.isFinite(second)) {
        return null;
      }
      return { startBeat: Math.min(first, second), endBeat: Math.max(first, second) };
    },
  });
  let disconnectMcpApi: (() => void) | null = null;
  let closingDocument = false;
  /** Report the current open-document status to the multi-window MCP bridge. */
  const publishMcpBridgeState = (hasDocument: boolean): void => {
    notifyMcpBridgeState({
      hasDocument,
      chartName: hasDocument ? getChartName() : "",
      chartTitle: hasDocument ? (getSession().chart.META.name ?? "") : "",
      projectId: hasDocument ? (options.document.projectDocument?.id ?? null) : null,
      mcpEnabled: mcpEnabled(),
    });
  };
  /** Bind the mounted MCP adapter while a real chart document is open. */
  const bindMcpApi = (): void => {
    disconnectMcpApi ??= connectMcpApi(mcpAdapter);
  };
  /** Release the mounted MCP adapter on document close or replacement teardown. */
  const unbindMcpApi = (): void => {
    disconnectMcpApi?.();
    disconnectMcpApi = null;
    clearTemporaryScripts();
  };
  /**
   * Point the document at a Project document, or clear it.
   *
   * The published id lets chrome outside the document runtime — the title bar's
   * compatibility badge — know which imported project is on screen.
   */
  const assignDocumentRecord = (project: DocumentRef | null): void => {
    options.document.projectDocument = project;
    editorDocumentId.set(project?.id ?? "");
    if (options.hasDocument() && !closingDocument) {
      publishMcpBridgeState(true);
    }
  };
  const mediaState: { current?: ReturnType<typeof createMetadataMedia> } = {};
  const releaseDocument = createDocumentRelease({
    lineSwitcher: timeline.lineSwitcher,
    lineInfoScene: preview.lineInfoScene,
    assetLibrary: inspector.assetLibrary,
    trajectory: inspector.trajectoryPanel,
    playback: playback.playback,
    audio: preview.audio,
    preview: preview.realtimePreview,
    clearAnalysis: () => timeline.audioAnalysis.setBuffer(null),
    clearSpectrum: timeline.scrubberSpectrumLoader.clear,
    hitSounds: preview.hitSounds,
    images: preview.images,
    disposeChartDocument: () => getSession().chartDocument?.dispose?.(),
    clearDocumentRecord: () => {
      assignDocumentRecord(null);
    },
    discardLocalStats: localStats.discard,
  });
  const presentDocument = createDocumentPresentation({
    timeline: timeline.timeline,
    setProgressDuration: (seconds) => setProgressDuration(options.ui.progress, seconds),
    renderSession: options.renderSession,
    setHasDocument: options.setHasDocument,
    setHome: options.setHome,
  });
  const replaceChart = createDocumentReplacer({
    releasePrevious: () => {
      abortDocumentCaptures();
      unbindMcpApi();
      publishMcpBridgeState(false);
      preview.clearFrameDataScene?.();
      getSession().revertSideEffects();
      releaseDocument();
    },
    install: createSessionInstaller({
      session: {
        current: getSession,
        replace: options.session.replace,
      },
      mutationGate,
      history: {
        limit: () => Number(displayValues.historyLimit.get() ?? 150),
        onChange: () => {
          if (options.scheduleRenderSession) {
            options.scheduleRenderSession();
          } else {
            options.renderSession();
          }
        },
      },
      fingerprintReady: (session) => {
        if (!options.hasDocument() || getSession() !== session) {
          return;
        }
        documentCoordinator.admitSync({
          kind: "history",
          run: () => undefined,
          revisions: () => ({
            chartFingerprint: session.history.fingerprint(),
            savedChartFingerprint: session.history.savedFingerprint,
          }),
        });
      },
      resetSelectionView: options.resetSelectionView,
      recovery: {
        clearDraft: () => {
          options.document.lastDraftDocument = undefined;
        },
        autoSave: playback.autoSave,
      },
      resetCurveDraft: inspector.curveEditor.resetDraft,
      installRecord: (document) => {
        clearTimingDetectionPending();
        options.document.assets = document.assets;
        options.document.assetFolders = document.folders;
        options.document.assetDirty = false;
        options.document.chartName = document.name;
        preview.realtimePreview.setShaderChartName(document.name);
        mediaState.current?.reset();
      },
      resetEditClock: options.resetEditClock,
      attachLocalStats: localStats.attach,
      hitSounds: preview.hitSounds,
      images: preview.images,
      applySettings: options.applySessionSettings ?? (() => {}),
    }),
    synchronize: (name) => {
      presentDocument(name);
      if (!closingDocument) {
        bindMcpApi();
        publishMcpBridgeState(true);
      }
    },
  });
  /**
   * Adopt a chart supplied by another authority, such as a room snapshot.
   *
   * The normal open/create paths complete the document coordinator themselves.
   * This path bypasses the file loader, so it must publish the new generation
   * and chart fingerprint here; otherwise a save sees a stale generation and
   * the document cannot acquire a local Project copy.
   */
  const adoptChart = (chart: Chart, name: string): void => {
    const migrated = migrateLegacyNoiseLines(chart).chart;
    replaceChart(migrated, name);
    documentCoordinator.replaceDocument({
      chartFingerprint: chartFingerprint(migrated),
      savedChartFingerprint: null,
    });
  };

  let lastSpectrumSource: Uint8Array | string | null = null;
  const scrubberWaveformEnabled = (): boolean =>
    values.byId.has("timeline-scrubber-waveform-enabled") &&
    values.byId.get<boolean>("timeline-scrubber-waveform-enabled") === true;

  const loadMusic = createMusicLoader({
    loadAudio: (bytes, name, onDecoded) => preview.audio.load(bytes, name, { onDecoded }),
    pause: () => playback.playback.pause(),
    seek: (seconds) => playback.playback.seek(seconds),
    offsetSeconds: options.offsetSeconds,
    getSession,
    setAnalysisSource: (source) => timeline.audioAnalysis.setSource(source),
    analysisEnabled: () => timeline.audioAnalysis.enabled,
    ensureAnalysis: () => timeline.audioAnalysis.ensureData(),
    reportError: options.reportError,
    setAsset: (name, bytes) => getAssets().set(name, bytes),
    setProgressDuration: (duration) => setProgressDuration(options.ui.progress, duration),
    duration: () => preview.audio.duration,
    queueSpectrum: (source, immediate) => {
      lastSpectrumSource = source;
      if (scrubberWaveformEnabled()) {
        timeline.scrubberSpectrumLoader.queue(source, { immediate });
      } else {
        timeline.scrubberSpectrumLoader.clear();
      }
    },
    renderTimelineMarkers: options.renderTimelineMarkers,
    commitLabel: () => t("editor.app.commit.selectMusic"),
    onLoaded: () => {
      notifyTimingDetectionAudioLoaded();
      const pendingMode = takeTimingDetectionPending(getSession());
      if (pendingMode === "ask") {
        void resolveNewChartDetectionAfterAudio(getSession()).catch(options.reportError);
      } else if (pendingMode === "detect") {
        openTimingDetection("new-chart");
      }
    },
  });
  const media = createMetadataMedia({
    getSession,
    getAssets,
    getChartName,
    images: preview.images,
    loadMusic,
    clearMusic: () => {
      lastSpectrumSource = null;
      preview.audio.clear();
      timeline.audioAnalysis.setBuffer(null);
      timeline.scrubberSpectrumLoader.clear();
    },
    reportError: options.reportError,
    changed: options.renderSession,
  });
  mediaState.current = media;
  options.scope.add(media.dispose);
  const syncSpectrumSetting = () => {
    if (!scrubberWaveformEnabled()) {
      timeline.scrubberSpectrumLoader.clear();
      return;
    }
    if (lastSpectrumSource !== null) {
      timeline.scrubberSpectrumLoader.queue(lastSpectrumSource);
    }
  };
  if (values.byId.has("timeline-scrubber-waveform-enabled")) {
    options.scope.add(
      values.byId.subscribe("timeline-scrubber-waveform-enabled", syncSpectrumSetting),
    );
  }
  const loadCandidateResources = createCandidateLoader({
    images: preview.images,
    hitSounds: preview.hitSounds,
    replaceChart,
    setDocumentRecord: (project) => {
      assignDocumentRecord(project);
    },
    currentChart: () => getSession().chart,
    currentAssets: getAssets,
    currentChartName: getChartName,
    currentLineIndex: () => getSession().lineIndex,
    resolveDesktopSong: (song, assets, name) =>
      options.documents?.assets?.url(assetPath(assets, song, name) ?? song),
    loadMusic,
    // Missing chart media is published as a fatal resource issue by the
    // inspector. Do not duplicate it in the transient notice host.
    missingMusic: () => undefined,
    selectLine: (index) => getSession().selectLine(index),
    invalidate: options.invalidate,
    waitForFirstRender: options.waitForFirstRender,
    preparePreview: async (task) => {
      const session = getSession();
      await preview.realtimePreview.prepareScene(
        session.chart,
        options.tempo(),
        (completed, total) => task.update("render", completed, Math.max(total, 1)),
      );
    },
    reportError: options.reportError,
  });
  const documentLeases = createDocumentLeaseManager({
    documentStore: async () => (await localService())?.project ?? null,
  });
  /** Tries the two force-open cleanup levels in order, returning a new lease when possible. */
  const forceAcquireDocumentLease = async (
    result: Extract<Awaited<ReturnType<typeof documentLeases.tryAcquire>>, { status: "occupied" }>,
    documentKey: string | null,
    chartName: string,
  ): Promise<DocumentLeaseHandle | null> => {
    await documentLeases.clearFrontend(result.owner.id);
    const afterFrontend = await documentLeases.tryAcquire(documentKey, chartName);
    if (afterFrontend.status === "acquired") {
      return afterFrontend.handle;
    }
    await documentLeases.clearBackend(result.documentKey);
    const afterBackend = await documentLeases.tryAcquire(documentKey, chartName);
    return afterBackend.status === "acquired" ? afterBackend.handle : null;
  };
  /** Acquires cross-instance occupancy, prompting while the document is occupied. */
  const acquireDocumentLease = async (
    documentKey: string | null,
    chartName: string,
  ): Promise<DocumentLeaseHandle | null> => {
    while (true) {
      const result = await documentLeases.tryAcquire(documentKey, chartName);
      if (result.status === "acquired") {
        return result.handle;
      }
      const forceOpen = await requestConfirm({
        title: t("workspace.document.occupancy.title"),
        description: t("workspace.document.occupancy.description", {
          name: result.chartName,
        }),
        label: t("workspace.document.occupancy.forceOpen"),
        cancelLabel: t("workspace.document.occupancy.cancel"),
      });
      if (!forceOpen) {
        return null;
      }
      const forcedHandle = await forceAcquireDocumentLease(result, documentKey, chartName);
      if (forcedHandle) {
        return forcedHandle;
      }
      showToast(t("workspace.document.occupancy.forceFailed"), "warning");
      return null;
    }
  };
  /** Validates a candidate and offers conversion when the chart format needs it. */
  const prepareCandidate = (candidate: EditorCandidate, task?: LoadTask) =>
    prepareEditorCandidate(candidate, requestConfirm, task);
  // The saver is created after the loader because its helpers read the same
  // document state, and conversion saves only after replacement leaves the queue.
  const conversionSaver: { current: (() => Promise<unknown>) | null } = { current: null };
  const candidateLoader = createQueuedCandidateLoader({
    coordinator: documentCoordinator,
    prepareCandidate,
    commitConverted: () => conversionSaver.current?.() ?? Promise.resolve(null),
    acquireDocumentLease,
    documentKeyForCandidate: (candidate) =>
      candidate.project?.id
        ? documentKeyForProject(candidate.project.id)
        : documentKeyForCandidateName(candidate.name),
    documentKeyForPath,
    restoreDocument: async (path) => {
      if (!options.documents) {
        return;
      }
      if (path) {
        await options.documents.open(path);
      } else {
        await options.documents.close();
      }
    },
    openDocument: (path, openOptions) => {
      if (!options.documents) {
        throw new Error(t("workspace.document.error.pathUnavailable"));
      }
      return options.documents.open(path, openOptions);
    },
    loadCandidateResources,
    currentChartFingerprint: () => chartFingerprint(getSession().chart),
    currentDiskSnapshot: () => options.documents?.current?.disk_snapshot ?? null,
    currentChartName: getChartName,
    currentPath: () => options.documents?.current?.path ?? null,
    currentChart: () => getSession().chart,
    awaitFingerprint: () => getSession().warmFingerprint(),
  });
  const { loadCandidate } = candidateLoader;
  /**
   * Open one native chart path, converting an external package when the native
   * reader finds no RPE chart in the archive.
   */
  const openNativeChart = (path: string): Promise<void> =>
    openNativeChartPath(path, {
      open: async (target) => {
        if (options.openFileThroughProject) {
          const imported = await options.openFileThroughProject(target);
          if (imported) {
            return;
          }
        }
        await candidateLoader.openPath(target);
      },
      ...(options.openExternalChart ? { importExternalChart: options.openExternalChart } : {}),
    });
  /** Ask for one chart file and open it through the native/external path. */
  const chooseNativeChart = async (): Promise<void> => {
    if (!options.documents) {
      throw new Error(t("workspace.document.error.pathUnavailable"));
    }
    const path = await options.documents.chooseOpenPath();
    if (path) {
      await openNativeChart(path);
    }
  };
  let diskObserver: ReturnType<typeof createDiskChangeObserver> | null = null;
  const documentSaver = createDocumentSaver({
    documents: options.documents,
    currentSession: getSession,
    currentGeneration: () => documentCoordinator.snapshot().revisions.generation,
    currentAssets: getAssets,
    currentChartName: getChartName,
    currentDocumentRecord: () => options.document.projectDocument,
    currentSourcePath: () => options.documents?.current?.path ?? null,
    currentAssetFolders: () => [...options.document.assetFolders],
    currentEditSeconds: options.currentEditSeconds,
    editSecondsDelta: localStats.pendingEditSeconds,
    setAssetDirty: (dirty) => {
      options.document.assetDirty = dirty;
    },
    setDocumentRecord: (project) => {
      assignDocumentRecord(project);
    },
    setChartName: (name) => {
      options.document.chartName = name;
      preview.realtimePreview.setShaderChartName(name);
      if (options.hasDocument()) {
        publishMcpBridgeState(true);
      }
    },
    renderSession: options.renderSession,
    onSaved: (_snapshot, result, generation) => {
      const current = documentCoordinator.snapshot();
      if (
        current.lifecycle !== "open" ||
        result.status !== "saved" ||
        current.revisions.generation !== generation
      ) {
        return;
      }
      if (result.disk_snapshot) {
        diskObserver?.markSelfWrite(result.disk_snapshot);
      }
      if (result.storage === "project") {
        localStats.markSaved();
      }
      // runSave publishes the post-write snapshot when the coordinator accepts
      // the save; this callback records the native write so the watcher's
      // debounced scan can classify its own event without a separate probe.
    },
  });
  /** Saves through the change coordinator, honoring the before-save hook. */
  const runSave = (
    saveAs: boolean,
    path?: string,
    backup = false,
    onProgress?: (value: number) => void,
  ) => {
    if (!getSession().editable) {
      return Promise.resolve(null);
    }
    if (!path && collaborationRoomDocument.get()) {
      if (!backup) {
        showToast(t("workspace.collaboration.roomChartSaveBlocked"), "warning");
      }
      return Promise.resolve(null);
    }
    const payload = { saveAs, cancel: false };
    extensionRegistry.emitHook("document:before-save", payload);
    if (payload.cancel) {
      return Promise.resolve(null);
    }
    const generation = documentCoordinator.snapshot().revisions.generation;
    return documentCoordinator
      .submit<SaveResult | null>({
        kind: "save",
        expected: { generation },
        run: async ({ state }) => {
          const value = await documentSaver.save(
            saveAs,
            path,
            backup ? { quiet: true, ...(onProgress ? { onProgress } : {}) } : {},
          );
          if (value?.status !== "saved") {
            return { status: "accepted", value };
          }
          // A background backup keeps the live unsaved baseline and revision
          // state untouched; only an explicit save publishes the fingerprint.
          if (backup) {
            return { status: "accepted", value };
          }
          // The saver has already marked the history baseline. This is the
          // single saved-fingerprint write for an explicit save.
          const history = getSession().history;
          return {
            status: "accepted",
            value,
            revisions: {
              chartFingerprint: history.fingerprint(),
              savedChartFingerprint: history.savedFingerprint,
              diskSnapshot: value.disk_snapshot ?? state.revisions.diskSnapshot,
              source: "synced" as const,
            },
          };
        },
      })
      .then((admitted) => {
        if (admitted.status !== "accepted") {
          return null;
        }
        const result = admitted.value ?? null;
        // The save admission above already stores the post-write snapshot and
        // onSaved registered it as a self-write, so the watcher's debounced
        // scan recognizes this write without an extra probe here.
        if (!backup && result?.status === "saved" && extensionRegistry.hasEvent("document:saved")) {
          extensionRegistry.emitEvent("document:saved", {
            name: getChartName(),
            path: result.path,
            chart: structuredClone(getSession().chart),
          });
        }
        return result;
      });
  };
  const save = () => runSave(false);
  const saveAs = () => runSave(true);
  const backup = (onProgress?: (value: number) => void) =>
    runSave(false, undefined, true, onProgress);
  conversionSaver.current = save;

  const diskResolver = createDiskChangeResolver({
    isDirty,
    revision: () => {
      const current = documentCoordinator.snapshot();
      return {
        chartFingerprint: current.revisions.chartFingerprint,
        generation: current.revisions.generation,
      };
    },
    readDiskSnapshot: () => options.documents?.diskSnapshot() ?? Promise.resolve(null),
    reloadFromDisk: async (expected) => {
      const path = options.documents?.current?.path;
      if (!path) {
        throw new Error(t("workspace.document.error.pathUnavailable"));
      }
      await candidateLoader.openPath(path, "open", expected);
    },
    retainLocal: () => undefined,
    saveAs: async () => {
      const result = await saveAs();
      if (result?.status !== "saved") {
        throw new Error(t("workspace.document.error.saveFailed"));
      }
    },
  });

  /** Asks how to reconcile an external disk change and applies the answer. */
  const resolveDiskObservation = async (snapshot: string | null): Promise<void> => {
    for (;;) {
      const dirty = isDirty();
      const promptState = documentCoordinator.snapshot();
      const actions: readonly DiskChangeAction[] = dirty
        ? ["reload", "retain", "save-as"]
        : ["reload", "retain"];
      const action = await requestChoice({
        title: t("workspace.document.diskChange.title"),
        description: `${t(
          dirty
            ? "workspace.document.diskChange.dirtyBody"
            : "workspace.document.diskChange.cleanBody",
        )} ${t("workspace.document.diskChange.limitation")}`,
        entries: actions,
        label: (value) =>
          t(
            value === "reload"
              ? "workspace.document.diskChange.reload"
              : value === "retain"
                ? "workspace.document.diskChange.keepLocal"
                : "workspace.document.diskChange.saveAs",
          ),
      });
      if (!action) {
        return;
      }
      const result = await diskResolver.resolve({
        snapshot,
        dirty,
        chartFingerprint: promptState.revisions.chartFingerprint,
        generation: promptState.revisions.generation,
        action,
      });
      if (result.status === "stale" && result.reason === "dirty_state_changed") {
        continue;
      }
      if (result.status === "stale") {
        options.notify(t("workspace.document.diskChange.stale"), "warning");
        return;
      }
      if (result.status === "retained") {
        options.notify(t("workspace.document.diskChange.retained"), "warning");
        return;
      }
      if (result.status === "failed") {
        options.reportError(result.error);
      }
      return;
    }
  };

  /** Refresh changed loose-document resources before resolving the disk state. */
  const refreshExternalResources = async (): Promise<boolean> => {
    const changed =
      (await options.documents?.assets?.refreshFromDisk(getAssets())) ?? ([] as string[]);
    if (!changed.length) {
      return false;
    }
    // Shader invalidation is synchronous up to the async source read, so the
    // preview can repaint as soon as the external editor has written the file.
    preview.realtimePreview.reloadShaderSources(changed);
    bumpCollaborationAssetRevision();
    void preview.images
      .load(getSession().chart, getAssets(), getChartName())
      .catch(options.reportError);
    void inspector.assetLibrary.render();
    return true;
  };

  if (options.documents) {
    let diskDecision: Promise<void> | null = null;
    diskObserver = createDiskChangeObserver({
      coordinator: documentCoordinator,
      events: {
        subscribe: (listener) => options.documents?.listenForDiskChanges(listener) ?? (() => {}),
      },
      probe: () => options.documents?.diskSnapshot() ?? Promise.resolve(null),
      onObservation: (observation) => {
        if (
          (observation.status === "external-pending" || observation.status === "conflict") &&
          !diskDecision
        ) {
          const refresh = refreshExternalResources().catch((error) => {
            options.reportError(error);
            return false;
          });
          if (!isDirty() && options.documents) {
            void refresh.then((changed) => {
              if (changed) {
                void diskObserver?.rescan();
              }
            });
            return;
          }
          diskDecision = refresh
            .then(() => resolveDiskObservation(observation.snapshot))
            .catch(options.reportError)
            .finally(() => {
              diskDecision = null;
              void diskObserver?.rescan();
            });
        }
      },
    });
    void diskObserver.start().catch(options.reportError);
    options.scope.add(diskObserver.dispose);
  }
  /** Runs a document action once the unsaved-changes prompt is accepted. */
  function guardReplace(action: () => unknown): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      try {
        await action();
        return true;
      } catch (error) {
        options.reportError(error);
        return false;
      }
    };
    if (!(getSession().history.dirty || options.document.assetDirty)) {
      return run();
    }
    return requestConfirm({
      title: t("editor.app.dialog.switchChart"),
      description: t("editor.dialogs.dialog.unsavedChanges"),
      destructive: true,
    }).then((confirmed) => (confirmed ? run() : false));
  }
  /** Replaces the open document with a blank chart and no name on disk. */
  const installBlankChart = () => replaceChart(createChart(), "chart.json");
  /**
   * Creates an empty document and saves it into the Project document store immediately.
   *
   * A failed load restores the previous document. A failed initial save leaves
   * the new chart open so the user can retry with Save.
   */
  async function createBlankChartDocument(
    trigger: "ask-after-audio" | "detect-after-audio" | "none" = "none",
  ): Promise<void> {
    const next = createStarterChart();
    const assets: AssetMap = new Map();
    const previous = getSession();
    const previousAssets = getAssets();
    const previousName = getChartName();
    const previousProject = options.document.projectDocument;
    const previousAssetDirty = options.document.assetDirty;
    const previousFolders = options.document.assetFolders;
    const previousDraft = options.document.lastDraftDocument;
    const previousDesktop = options.documents?.current ?? undefined;
    const wasAtHome = getEditorVisibility().atHome;
    const hadDocument = options.hasDocument();
    try {
      await loadCandidate(
        { chart: next, name: "chart.json" },
        assets,
        undefined,
        "create",
        undefined,
        async () => {
          await options.documents?.close();
        },
      );
      if (getSession().chart !== next) {
        throw new Error(t("editorPanels.newChart.unavailable"));
      }
    } catch (error) {
      if (getSession().chart === next) {
        try {
          await loadCandidate(
            {
              chart: previous.chart,
              name: previousName,
              project: previousProject ?? undefined,
              desktop: previousDesktop,
            },
            previousAssets,
            undefined,
            "restore",
          );
        } catch (restoreError) {
          options.reportError(restoreError);
        }
        getSession().removeEventListener("change", options.renderSession);
        options.session.replace(previous);
        previous.addEventListener("change", options.renderSession);
        options.document.assets = previousAssets;
        options.document.chartName = previousName;
        assignDocumentRecord(previousProject);
        options.document.assetFolders = previousFolders;
        options.document.assetDirty = previousAssetDirty;
        options.document.lastDraftDocument = previousDraft;
        media.reset();
        preview.hitSounds.setProject(previous.chart, previousAssets, previousName);
        options.resetSelectionView();
        options.setHasDocument(hadDocument);
        options.setHome(wasAtHome);
        if (hadDocument) {
          bindMcpApi();
          publishMcpBridgeState(true);
        } else {
          unbindMcpApi();
          publishMcpBridgeState(false);
        }
        options.renderSession();
      }
      throw error;
    }
    if (trigger !== "none") {
      markTimingDetectionPending(getSession(), trigger === "ask-after-audio" ? "ask" : "detect");
    }
    getSession().history.markUnsaved();
    documentCoordinator.admitSync({
      kind: "save",
      run: () => undefined,
      revisions: () => ({ savedChartFingerprint: null }),
    });
    options.document.assetDirty = false;
    options.renderSession();
    // A new chart is a Project document from the start. Creating the project now,
    // rather than on the first manual save, keeps it in the home Project list and
    // gives the session a revision to save against. The save reports its own
    // failure toast; reportError adds the diagnostic detail and recovery path.
    try {
      await save();
    } catch (error) {
      options.reportError(error);
    }
  }
  /** Installs the blank placeholder and publishes the closed-document state. */
  const finishClose = (coordinatorAlreadyClosed = false) => {
    clearTimingDetectionPending();
    abortDocumentCaptures();
    unbindMcpApi();
    closingDocument = true;
    try {
      installBlankChart();
    } finally {
      closingDocument = false;
    }
    if (!coordinatorAlreadyClosed) {
      documentCoordinator.closeDocument();
    }
    options.setHasDocument(false);
    preview.hitSounds.setProject(null, new Map(), "");
    options.setHome(true);
    publishMcpBridgeState(false);
    extensionRegistry.emitEvent("document:closed", {
      name: "",
      path: null,
      chart: null,
    });
  };
  /** Runs the before-close hook and reports whether closing may proceed. */
  const approveClose = (): boolean => {
    const payload = { cancel: false };
    extensionRegistry.emitHook("document:before-close", payload);
    return !payload.cancel;
  };
  /** Starts closing the document and returns false when an extension cancels it. */
  const closeDocument = (): boolean => {
    if (!approveClose()) {
      return false;
    }
    void documentCoordinator
      .submitClose(async () => {
        await documentLeases.releaseCurrent();
        finishClose(true);
      })
      .catch(options.reportError);
    return true;
  };
  /** Discards a temporary room document without letting a close hook retain it. */
  const discardDocument = (): void => {
    void documentCoordinator
      .submitClose(async () => {
        await documentLeases.releaseCurrent();
        finishClose(true);
      })
      .catch(options.reportError);
  };
  /** Closes the document for the public API, rejecting when the close is refused. */
  const closeForApi = async () => {
    if (!approveClose()) {
      throw new Error(t("workspace.document.error.closeCancelled"));
    }
    const admitted = await documentCoordinator.submitClose(async () => {
      await options.documents?.close();
      await documentLeases.releaseCurrent();
      finishClose(true);
    });
    if (admitted.status !== "accepted") {
      throw new Error(
        admitted.status === "rejected"
          ? (admitted.message ?? admitted.reason)
          : t("system.document.loadCancelled"),
      );
    }
  };
  /** Creates a named in-memory document for the public API. */
  const createForApi = async (name: string, chart: Chart) => {
    const payload = { cancel: false };
    extensionRegistry.emitHook("document:before-create", payload);
    if (payload.cancel) {
      throw new Error(t("workspace.document.error.createCancelled"));
    }
    const migrated = migrateLegacyNoiseLines(chart).chart;
    const lease = await acquireDocumentLease(null, name);
    if (!lease) {
      throw new Error(t("system.document.loadCancelled"));
    }
    try {
      const admitted = await documentCoordinator.submitReplacement(async (load) => {
        options.document.chartName = name;
        replaceChart(migrated, name);
        if (
          !load.complete({
            chartFingerprint: chartFingerprint(migrated),
            savedChartFingerprint: chartFingerprint(migrated),
          })
        ) {
          throw new Error(t("system.document.loadCancelled"));
        }
        await options.documents?.close();
        if (extensionRegistry.hasEvent("document:created")) {
          extensionRegistry.emitEvent("document:created", {
            name: getChartName(),
            path: options.documents?.current?.path ?? null,
            chart: structuredClone(getSession().chart),
          });
        }
      });
      if (admitted.status !== "accepted") {
        throw new Error(
          admitted.status === "rejected"
            ? (admitted.message ?? admitted.reason)
            : t("system.document.loadCancelled"),
        );
      }
      await lease.commit();
      if (readTimingDetectionPreference() === "always") {
        markTimingDetectionPending(getSession());
      }
    } catch (error) {
      await lease.cancel();
      throw error;
    }
  };
  /** Opens a native path for the public API. */
  const openPathForApi = async (path: string) => {
    if (!options.documents) {
      throw new Error(t("workspace.document.error.pathUnavailable"));
    }
    await openNativeChart(path);
  };
  /** Parses chart bytes for the public API and installs the single candidate. */
  const openBytesForApi = async (
    bytes: Uint8Array,
    name: string,
  ): Promise<"loaded" | "multiple"> => {
    const openStarted = performance.now();
    const opened = await openFiles(
      [
        {
          name,
          arrayBuffer: async () => bytes.slice().buffer,
        },
      ],
      undefined,
      parseChartEntriesOffThread,
      readZipOffThread,
      openChartDocumentFromBytes,
    );
    reportDocumentOpenTiming("open.files", performance.now() - openStarted);
    if (!opened) {
      throw new Error(t("workspace.document.error.bytesMissing"));
    }
    if (opened.candidates.length !== 1) {
      // Multi-chart archives open a paged document per chart; the API reports
      // the ambiguity instead of choosing, so release those workers here.
      for (const candidate of opened.candidates) {
        candidate.disposeDocument?.();
      }
      return "multiple";
    }
    const loadStarted = performance.now();
    await loadCandidate(
      opened.candidates[0],
      opened.assets,
      undefined,
      "open",
      undefined,
      async () => {
        await options.documents?.close();
      },
    );
    reportDocumentOpenTiming("open.candidate", performance.now() - loadStarted);
    return "loaded";
  };
  /** Saves for the public API, returning the native result status. */
  const saveForApi = async (path?: string): Promise<"saved" | "save_conflict"> => {
    if (!options.hasDocument()) {
      throw new Error(t("workspace.document.error.noDocument"));
    }
    if (!getSession().editable) {
      throw new Error(t("workspace.document.error.readOnly"));
    }
    const result = await runSave(Boolean(path), path);
    if (!result) {
      throw new Error(t("workspace.document.error.saveFailed"));
    }
    return result.status;
  };
  options.scope.add(
    connectDocumentApi({
      descriptor: documentDescriptor,
      fingerprint: () => documentCoordinator.snapshot().revisions.chartFingerprint,
      chart: () => (options.hasDocument() ? getSession().chart : null),
      dirty: () =>
        options.hasDocument() && (getSession().history.dirty || options.document.assetDirty),
      create: createForApi,
      openPath: openPathForApi,
      openBytes: openBytesForApi,
      save: saveForApi,
      close: closeForApi,
    }),
  );
  options.scope.add(
    connectChartApi({
      chart: () => (options.hasDocument() ? getSession().chart : null),
      revision: () => ({
        chartFingerprint: documentCoordinator.snapshot().revisions.chartFingerprint,
        generation: documentCoordinator.snapshot().revisions.generation,
      }),
      analysis: () => getTemporalAnalysisApi(),
      assets: getAssets,
      chartName: getChartName,
    }),
  );
  options.scope.add(
    connectTransactionApi({
      session: () => (options.hasDocument() ? getSession() : null),
      revision: () => ({ generation: documentCoordinator.snapshot().revisions.generation }),
    }),
  );
  if (options.hasDocument()) {
    bindMcpApi();
  }
  publishMcpBridgeState(options.hasDocument());
  options.scope.add(() => {
    clearActiveMcpProposal();
    clearAiProposalRequests();
    abortDocumentCaptures();
    unbindMcpApi();
    publishMcpBridgeState(false);
  });
  options.scope.add(
    connectDocumentService({
      documents: options.documents,
      openNativeDocument: () => chooseNativeChart(),
      guardReplace,
      createBlankChart: createBlankChartDocument,
      replaceMedia: async (kind, prepared) => {
        if (await media.replace(kind, prepared)) {
          options.document.assetDirty = true;
        }
      },
      hasUnsavedChanges: () =>
        options.hasDocument() && (getSession().history.dirty || options.document.assetDirty),
      loadCandidate,
      save,
      saveAs,
      pickMedia: (kind) => media.pick(kind),
      getAssets,
      getSession,
      getChartName,
      projectDocumentId: () => options.document.projectDocument?.id ?? null,
      setDocumentRecord: (project) => {
        assignDocumentRecord(project);
      },
      reloadProject: async (projectId) => {
        const found = await localService();
        if (!found) {
          throw new Error(t("editor.app.error.documentStoreDown"));
        }
        const opened = await openDocumentChartDocument(found.project, projectId);
        await loadCandidate(
          documentCandidate(opened.project, projectId, opened.chartDocument),
          opened.assets,
          undefined,
          "restore",
        );
      },
      renderSession: options.renderSession,
      notify: options.notify,
      reportError: options.reportError,
      assetLibrary: inspector.assetLibrary,
    }),
  );
  options.scope.listen(window, EXPORT_DOCUMENT_EVENT, () => {
    void (async () => {
      // A Project document has no native asset store behind it. Materialize the
      // lazy map once so PEZ export includes every referenced resource.
      const live = getAssets();
      const backgroundPath = assetPath(live, getSession().chart.META.background, getChartName());
      const background = backgroundPath ? live.uri?.(backgroundPath) : undefined;
      const assets =
        options.document.projectDocument?.id && !options.documents?.current
          ? await materializeAssets(live)
          : new Map(live);
      showExportDialog(getSession().chart, assets, getChartName(), (name) => {
        // A compact cover thumbnail is a recognition cue in the completion toast.
        showToast({
          message: t("editor.app.status.exported", { name }),
          level: "success",
          ...(background ? { media: { kind: "image" as const, src: background } } : {}),
        });
      });
    })().catch(options.reportError);
  });
  /** Opens the first dropped path, guarding unsaved changes. */
  const openPaths = async (paths: string[]): Promise<void> => {
    const documents = options.documents;
    const path = paths[0];
    if (!path || !documents) {
      return;
    }
    if (getSession().history.dirty || options.document.assetDirty) {
      guardReplace(() => openNativeChart(path));
      return;
    }
    await openNativeChart(path);
  };
  let assetReloadTimer: number | null = null;
  /** Coalesces asset-driven image reloads into one delayed decode. */
  const scheduleImageReload = (): void => {
    if (assetReloadTimer !== null) {
      return;
    }
    assetReloadTimer = window.setTimeout(() => {
      assetReloadTimer = null;
      const chart = getSession().chart;
      void preview.images.load(chart, getAssets(), getChartName()).catch(options.reportError);
    }, 80);
  };
  options.scope.add(() => {
    if (assetReloadTimer !== null) {
      window.clearTimeout(assetReloadTimer);
      assetReloadTimer = null;
    }
  });

  /** Installs a room or Project asset, reloads its media, and refreshes the document. */
  const adoptAsset = (
    name: string,
    bytes: Uint8Array,
    adoptOptions?: { readonly markDirty?: boolean },
  ): void => {
    const assets = getAssets();
    assets.set(name, bytes);
    if (adoptOptions?.markDirty !== false) {
      options.document.assetDirty = true;
    }
    const chart = getSession().chart;
    const references = resourceReferences(chart, assets, getChartName());
    preview.realtimePreview.reloadShaderSources([name]);
    if (name === references.song) {
      void loadMusic(bytes, name, false).catch(options.reportError);
    } else {
      scheduleImageReload();
    }
    preview.hitSounds.setProject(chart, assets, getChartName());
    void preview.hitSounds.prepare().catch(options.reportError);
    void inspector.assetLibrary.render();
    options.invalidate();
  };

  /** Removes an asset from the open document cache and refreshes dependent surfaces. */
  const removeAsset = (name: string, removeOptions?: { readonly markDirty?: boolean }): void => {
    const assets = getAssets();
    const resolved = assetPath(assets, name, getChartName());
    const removed = assets.delete(name) || (resolved ? assets.delete(resolved) : false);
    if (!removed) {
      return;
    }
    if (removeOptions?.markDirty === true) {
      options.document.assetDirty = true;
    }
    const chart = getSession().chart;
    scheduleImageReload();
    preview.hitSounds.setProject(chart, assets, getChartName());
    void preview.hitSounds.prepare().catch(options.reportError);
    void inspector.assetLibrary.render();
    options.invalidate();
  };

  options.scope.add(
    bindDocumentAssetSync({
      activeProjectId: () =>
        options.hasDocument() ? (options.document.projectDocument?.id ?? "") : "",
      adoptAsset,
      removeAsset,
      bumpAssetRevision: bumpCollaborationAssetRevision,
    }),
  );

  /** Resolve the chart cover through the Project document or the document assets. */
  const coverUrl = (): string => {
    const chart = getSession().chart;
    const project = options.document.projectDocument;
    return editorDocumentCoverUrl(
      serverOrigin(),
      project?.id ?? "",
      chart,
      getAssets(),
      getChartName(),
      project?.background || "",
    );
  };

  return {
    metadataMedia: media,
    replaceChart,
    adoptChart,
    currentAssets: getAssets,
    currentChartName: getChartName,
    coverUrl,
    adoptAsset,
    removeAsset,
    loadCandidate,
    save,
    saveAs,
    backup,
    documentSaver,
    guardReplace,
    installBlankChart,
    closeDocument,
    discardDocument,
    openPaths,
  };
}
