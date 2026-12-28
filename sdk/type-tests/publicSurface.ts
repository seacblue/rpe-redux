/**
 * Compile-time guard for the published Extension SDK surface.
 *
 * The file has no runtime behaviour. It imports and assigns the names that
 * public handle signatures mention, so `npm run check:sdk` fails when a type
 * exists in the host source but is missing from `src/core/api/sdk.ts`.
 */
import type {
  ApiError,
  ApiErrorDetails,
  ApiErrorOptions,
  ChartObjectId,
  Beat,
  ChartReadCollection,
  ChartReadItem,
  ChartReadLineSummary,
  ChartReadState,
  McpApi,
  EntityDeltaStats,
  ExtensionDesignCatalog,
  ExtensionDesignNode,
  ExtensionDesignPanelDefinition,
  ExtensionThemeSummary,
  DocumentHandle,
  DocumentRevisions,
  ExtensionEventPayloads,
  ExtensionHookPayloads,
  PreviewFrameDataEvent,
  PreviewFrameDataFrame,
  PreviewFrameDataInclude,
  PreviewFrameDataLine,
  PreviewFrameDataNote,
  PreviewFrameDataRequest,
  PreviewFrameDataResult,
  PreviewFrameImage,
  PreviewFrameRequest,
  ReduxApi,
  RuntimeNoteFieldValue,
  RuntimeShaderLayerMaskDefinition,
  RuntimeShaderMaskBinding,
  RuntimeShaderMaskDefinition,
  RuntimeShaderNoteFieldMaskDefinition,
  RuntimeShaderPassDefinition,
  RuntimeShaderPassPatch,
  RuntimeShaderPassStatus,
  RuntimeShaderPosition,
  RuntimeShaderRenderPass,
  RuntimeShaderUniforms,
  RuntimeShaderUniformValue,
  ShaderHandle,
  ExtensionUiContext,
  SelectedEventRef,
  SelectedNoteRef,
  SandboxAnchoredSurfaceDefinition,
  SandboxAssets,
  SandboxMediaNode,
  SandboxModalSurfaceDefinition,
  SandboxOverlayDefinition,
  SandboxPanelDefinition,
  SandboxPickedFile,
  SandboxPlacement,
  SandboxSidebarDefinition,
  SandboxStyle,
  SandboxSurfaceResult,
  ThemeContribution,
  ThemeFonts,
  TransactionConflict,
  TransactionDiffSummary,
  TransactionEventMove,
  TransactionNoteMove,
  TransactionPreviewStatus,
  TransactionUndoOptions,
} from "@rpe-redux/extension-sdk";

/** Every property must resolve; removing an export breaks this interface. */
interface PublishedSurface {
  readonly chartState: ChartReadState;
  readonly chartCollection: ChartReadCollection;
  readonly chartItem: ChartReadItem<"notes">;
  readonly timingItem: ChartReadItem<"timing">;
  readonly selectedNote: SelectedNoteRef;
  readonly revisions: DocumentRevisions;
  readonly eventPayloads: ExtensionEventPayloads;
  readonly hookPayloads: ExtensionHookPayloads;
  readonly panel: SandboxPanelDefinition;
  readonly overlay: SandboxOverlayDefinition;
  readonly sidebar: SandboxSidebarDefinition;
  readonly style: SandboxStyle;
  readonly conflict: TransactionConflict;
  readonly previewStatus: TransactionPreviewStatus;
  readonly frameRequest: PreviewFrameRequest;
  readonly frameImage: PreviewFrameImage;
  readonly runtimeNoteFieldValue: RuntimeNoteFieldValue;
  readonly shaderLayerMask: RuntimeShaderLayerMaskDefinition;
  readonly shaderFieldMask: RuntimeShaderNoteFieldMaskDefinition;
  readonly shaderMask: RuntimeShaderMaskDefinition;
  readonly shaderMaskBinding: RuntimeShaderMaskBinding;
  readonly runtimeShaderDefinition: RuntimeShaderPassDefinition;
  readonly runtimeShaderPatch: RuntimeShaderPassPatch;
  readonly runtimeShaderStatus: RuntimeShaderPassStatus;
  readonly runtimeShaderPosition: RuntimeShaderPosition;
  readonly runtimeShaderRenderPass: RuntimeShaderRenderPass;
  readonly runtimeShaderUniforms: RuntimeShaderUniforms;
  readonly runtimeShaderUniformValue: RuntimeShaderUniformValue;
  readonly shaderHandle: ShaderHandle;
  readonly frameDataRequest: PreviewFrameDataRequest;
  readonly frameDataResult: PreviewFrameDataResult;
  readonly frameDataFrame: PreviewFrameDataFrame;
  readonly frameDataLine: PreviewFrameDataLine;
  readonly frameDataNote: PreviewFrameDataNote;
  readonly frameDataEvent: PreviewFrameDataEvent;
  readonly frameDataInclude: PreviewFrameDataInclude;
  readonly entityDeltaStats: EntityDeltaStats;
  readonly noteMove: TransactionNoteMove;
  readonly eventMove: TransactionEventMove;
  readonly designCatalog: ExtensionDesignCatalog;
  readonly designNode: ExtensionDesignNode;
  readonly designPanel: ExtensionDesignPanelDefinition;
  readonly apiError: ApiError;
  readonly apiErrorDetails: ApiErrorDetails;
  readonly apiErrorOptions: ApiErrorOptions;
  readonly themeContribution: ThemeContribution;
  readonly themeSummary: ExtensionThemeSummary;
  readonly themeFonts: ThemeFonts;
}

/** Concrete assignments also pin field names and literal unions. */
const revisions: DocumentRevisions = {
  chartFingerprint: "chart",
  diskSnapshot: null,
  generation: 1,
};
const conflict: TransactionConflict = {
  code: "chartFingerprint",
  expectedFingerprint: "before",
  currentFingerprint: "after",
};
const previewStatus: TransactionPreviewStatus = "previewed";
const selectedNote: SelectedNoteRef = {
  id: "note-id" as ChartObjectId,
  lineIndex: 0,
  index: 0,
};
const selectedEvent: SelectedEventRef = {
  id: "event-id" as ChartObjectId,
  lineIndex: 0,
  eventType: "moveXEvents",
  layer: 0,
  index: 0,
};
const lineId = "line-id" as ChartObjectId;
const style: SandboxStyle = { color: "#ffffff", width: 10 };
const panel: SandboxPanelDefinition = {
  id: "panel",
  tree: { kind: "text", text: "hello" },
};
const overlay: SandboxOverlayDefinition = { ...panel, scope: "window" };
const sidebar: SandboxSidebarDefinition = { kind: "divider", id: "separator" };
const designNode: ExtensionDesignNode = {
  type: "button",
  version: 1,
  props: { id: "run", label: "Run", variant: "solid" },
};
const designPanel: ExtensionDesignPanelDefinition = {
  id: "panel",
  slot: "inspector.panel",
  component: designNode,
};
const entityDeltaStats: EntityDeltaStats = {
  added: 1,
  updated: 2,
  deleted: 0,
  totalAfter: 3,
};
const noteMove: TransactionNoteMove = {
  id: "note-id" as ChartObjectId,
  lineId,
  patch: { positionX: 120 },
};
const eventMove: TransactionEventMove = {
  id: "event-id" as ChartObjectId,
  lineId,
  eventType: "moveYEvents",
  layer: 0,
  patch: { start: 0, end: 100 },
};
const designCatalog: ExtensionDesignCatalog = {
  sdkVersion: "1.0.0",
  slots: [],
  components: [],
};
const runtimeNoteFieldValue: RuntimeNoteFieldValue = true;
const shaderLayerMask: RuntimeShaderLayerMaskDefinition = {
  kind: "layers",
  layers: ["chart.note.tap", "chart.note.flick"],
};
const shaderFieldMask: RuntimeShaderNoteFieldMaskDefinition = {
  kind: "note-field",
  field: "next",
  value: true,
};
const shaderMask: RuntimeShaderMaskDefinition = shaderFieldMask;
const shaderMaskBinding: RuntimeShaderMaskBinding = {
  key: "note-field:next",
  atlas: "note-fields",
  selection: [1, 0, 0, 0],
  field: "next",
  value: true,
  owner: "example.owner",
};
const shaderDefinition: RuntimeShaderPassDefinition = {
  id: "next-note-tint",
  label: "Next note tint",
  source: "void main() { gl_FragColor = vec4(1.0); }",
  mask: shaderFieldMask,
  values: { tintColor: [1, 0.8, 0.4] },
};
const shaderPatch: RuntimeShaderPassPatch = { values: { tintColor: [1, 0, 0] } };
const shaderUniforms: RuntimeShaderUniforms = { tintColor: [1, 0.8, 0.4] };
const shaderUniformValue: RuntimeShaderUniformValue = [1, 0.8, 0.4];
const shaderPassStatus: RuntimeShaderPassStatus = {
  ...shaderDefinition,
  values: shaderUniforms,
  position: "after-chart",
  order: 0,
  enabled: true,
  global: true,
  mask: shaderFieldMask,
};
const shaderRenderPass: RuntimeShaderRenderPass = {
  shader: "runtime:next-note-tint",
  runtimePassId: "next-note-tint",
  values: shaderUniforms,
  global: true,
  mask: shaderMaskBinding,
};

export {
  runtimeNoteFieldValue,
  shaderFieldMask,
  shaderLayerMask,
  shaderMask,
  shaderMaskBinding,
  shaderPatch,
  shaderPassStatus,
  shaderRenderPass,
  shaderUniformValue,
};

/**
 * The package facade omits the host-only handles; `workspace` and `extensions`
 * must stay outside both `ReduxApi` and `McpApi`. `help` is available when
 * the package holds `ui.guide`.
 */
type AssertNever<T extends never> = T;
type ExcludedSandboxHandle = AssertNever<Extract<"workspace" | "extensions", keyof ReduxApi>>;
type ExcludedCellHandle = AssertNever<
  Extract<
    | "workspace"
    | "extensions"
    | "toolbar"
    | "sidebar"
    | "contextMenu"
    | "settings"
    | "values"
    | "shortcuts"
    | "diagnostics"
    | "extendFields",
    keyof McpApi
  >
>;
type ExcludedCellMethods = AssertNever<
  | Extract<"save" | "create" | "openPath" | "openBytes" | "close", keyof McpApi["document"]>
  | Extract<"undo" | "redo", keyof McpApi["transaction"]>
  | Extract<"play" | "pause" | "stop" | "seek" | "seekBeat" | "setRate", keyof McpApi["playback"]>
>;
declare const cellApi: McpApi;
async function checkCodeCellSurface(): Promise<void> {
  void (await cellApi.capabilities());
  const metadata = await cellApi.chart.metadata();
  const lines = await cellApi.chart.lines();
  const notes = await cellApi.chart.notes();
  const events = await cellApi.chart.events();
  void metadata;
  void lines;
  void notes;
  void events;
  const summaries = await cellApi.chart.read("lines", { projection: "summary" });
  if (summaries.ok) {
    const first: ChartReadLineSummary | undefined = summaries.value[0] as unknown as
      ChartReadLineSummary | undefined;
    void first?.noteCount;
  }
  const previewed = await cellApi.transaction.write.preview({ metadata: { name: "x" } });
  if (previewed.ok) {
    const diff: TransactionDiffSummary | undefined = previewed.value.diff;
    void diff?.lines.inserted;
  }
  const undoOpts: TransactionUndoOptions = { requestId: "req-1" };
  void (await cellApi.transaction.write.undo(undoOpts));
  void (await cellApi.preview.frame({ beat: 1, previewId: "p-1" }));
  void (await cellApi.preview.frameData({
    fromBeat: 0,
    toBeat: 4,
    fps: 10,
    visibleOnly: true,
    include: ["lines", "notes", "events", "timing"],
    previewId: "p-1",
  }));
  void (await cellApi.hitTest.geometry());
  void (await cellApi.playback.state());
}
void checkCodeCellSurface;

/** The lifecycle result is a live handle that can read and write the mounted chart. */
async function checkDocumentHandleSurface(api: ReduxApi): Promise<void> {
  const created = await api.document.create();
  if (created.ok) {
    const handle: DocumentHandle = created.value;
    void (await handle.state());
    void (await handle.chart.read("notes"));
    void (await handle.transaction.read.history());
    void (await handle.transaction.write.apply({ request: { metadata: { name: "x" } } }));
  }
}
void checkDocumentHandleSurface;

/**
 * Pagination controls and host-only playback inspection stay off the package facade.
 */
type RemovedPackageMethod =
  | Extract<"readAll" | "snapshot" | "lineSummaries", keyof ReduxApi["chart"]>
  | Extract<
      | "replay"
      | "stop"
      | "seek"
      | "seekBeat"
      | "inspect"
      | "renderAt"
      | "textures"
      | "frames"
      | "startMeasurement"
      | "stopMeasurement"
      | "metrics"
      | "resetDiagnostics",
      keyof ReduxApi["playback"]
    >
  | Extract<"refresh" | "available" | "bindings" | "shortcutText", keyof ReduxApi["toolbar"]>
  | Extract<"byId", keyof ReduxApi["values"]>
  | Extract<"trace", keyof ReduxApi["diagnostics"]>
  | Extract<"frameForChart", keyof ReduxApi["preview"]>
  | Extract<"media" | "workspace", keyof ReduxApi>
  | Extract<"openChangelog" | "openGuide", keyof ReduxApi["help"]>;
type AssertRemovedPackageMethods = AssertNever<RemovedPackageMethod>;
type AssertRemovedCellPreviewMethods = AssertNever<
  Extract<"frameForChart", keyof McpApi["preview"]>
>;

/** A whole-collection read resolves to one array without any page fields. */
declare const api: ReduxApi;
async function readNotes(): Promise<void> {
  const result = await api.chart.read("notes");
  if (result.ok) {
    for (const note of result.value) {
      void note.id;
    }
  }
}

/** The common chart collections remain available as convenience reads. */
async function readCommonCollections(): Promise<void> {
  const metadata = await api.chart.metadata();
  const lines = await api.chart.lines();
  const notes = await api.chart.notes();
  const events = await api.chart.events();
  void metadata;
  void lines;
  void notes;
  void events;
}

/** Exact chart arithmetic is published through the asynchronous chart facade. */
async function addBeats(): Promise<void> {
  const result = await api.beats.addFraction([2, 0, 1], 1, 2);
  if (result.ok) {
    const beat: Beat = result.value;
    void beat;
  }
}

/** The timing collection exposes the tempo map accepted by the transaction handle. */
async function readTiming(): Promise<void> {
  const result = await api.chart.read("timing");
  if (result.ok) {
    for (const entry of result.value) {
      void entry.bpm;
      void entry.startTime;
    }
  }
}

/** Line deletion is an id-addressed topology operation. */
async function deleteLine(): Promise<void> {
  await api.transaction.write.apply({
    request: {
      lines: { delete: [lineId] },
    },
  });
}

/** Revisions can be read without handling page offsets. */
async function readAllRevisions(): Promise<void> {
  const document = await api.project.document("document-id");
  const result = await document.revisionsAll();
  if (result.ok) {
    const revisions = result.value.revisions;
    const snapshotToken: string = result.value.snapshotToken;
    void revisions;
    void snapshotToken;
  }
}

/** Project lists expose Documents while the live Document handle owns lifecycle writes. */
async function readProjectDocuments(): Promise<void> {
  const listed = await api.project.list({ limit: 1 });
  if (listed.ok) {
    const document = listed.value.documents[0];
    if (document) {
      void document.id;
      void document.name;
    }
  }
  const created = await api.document.create();
  if (created.ok) {
    const handle: DocumentHandle = created.value;
    await handle.save();
    await handle.close({ replace: "discard" });
  }
}

/** Package media is declared in the manifest and resolved through the bridge. */
declare const assets: SandboxAssets;
async function readAssets(): Promise<void> {
  for (const name of assets.names()) {
    void name;
  }
  const bytes: Uint8Array = await assets.read("idle");
  const url: string = await assets.url("idle");
  const info = await assets.info("idle");
  void bytes;
  void url;
  void info.type;
  void info.bytes;
  void info.width;
  void info.height;
  void info.atlas?.frameWidth;
}

/** Surfaces accept arbitrary media, absolute buttons, and pointer placement. */
declare const ui: ExtensionUiContext;
async function renderSurfaces(): Promise<void> {
  const placement: SandboxPlacement = {
    x: 0.5,
    y: 0.5,
    width: 320,
    height: 240,
    unit: "px",
    anchor: "center",
    z: 10,
  };
  const media: SandboxMediaNode = {
    kind: "media",
    id: "sprite",
    media: {
      kind: "animation",
      frames: [{ src: "data:image/png;base64,AA==", durationMs: 80 }],
      fps: 12,
      loop: true,
    },
    placement,
    alt: "sprite",
  };
  const modal: SandboxModalSurfaceDefinition = {
    id: "modal",
    chrome: "none",
    width: 360,
    height: 260,
    tree: {
      kind: "group",
      layout: "absolute",
      children: [
        media,
        {
          kind: "button",
          id: "confirm",
          label: "Confirm",
          placement: { x: 0.8, y: 0.9, unit: "fraction", anchor: "center" },
        },
      ],
    },
  };
  const anchored: SandboxAnchoredSurfaceDefinition = {
    ...modal,
    id: "anchored",
    anchor: { kind: "pointer" },
    side: "top",
  };
  const handle = ui.registerSurface(modal);
  handle.setPlacement(placement);
  handle.setVisible(true);
  const result: SandboxSurfaceResult = await ui.openModalSurface(modal);
  void result.action;
  void result.values;
  ui.openAnchoredSurface(anchored).close();
  const picked: readonly SandboxPickedFile[] | null = await ui.pickFile({
    accept: ["image/*"],
    multiple: false,
  });
  void picked;
  await ui.saveFile({ suggestedName: "notes.txt", bytes: new Uint8Array() });
}

/** Playback exposes a coalesced clock with a disposer. */
async function subscribePlayback(): Promise<void> {
  const stop = await api.playback.subscribe(
    (tick) => {
      void tick.chartSeconds;
      void tick.beat;
    },
    { maxHz: 15 },
  );
  stop();
}

declare const surface: PublishedSurface | null;
void surface;
void readCommonCollections;
void readNotes;
void addBeats;
void readTiming;
void deleteLine;
void readAllRevisions;
void subscribePlayback;
void readAssets;
void renderSurfaces;
void selectedEvent;
void lineId;
void revisions;
void conflict;
void previewStatus;
void selectedNote;
void style;
void panel;
void overlay;
void sidebar;
void designCatalog;
void designNode;
void designPanel;
void entityDeltaStats;
void noteMove;
void eventMove;
