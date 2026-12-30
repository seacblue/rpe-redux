/**
 * Owns the curated type surface for Extension authors.
 *
 * `sdk/index.d.ts` re-exports this module and nothing else, so adding a name
 * here publishes it to the SDK. Runtime values stay out: an Extension reads the
 * live host through one capability-gated, asynchronous Redux facade, and the
 * SDK only describes those shapes. `window.redux` is the separate host facade
 * for the development server and automation, not the package contract.
 */
export type {
  ApiError,
  ApiErrorCode,
  ApiErrorDetails,
  ApiErrorOptions,
  ApiResult,
} from "./contract.ts";
export type { ActionResult, ActionReason, ActionStatus } from "../edit/operations/result.ts";
export type { SandboxExtensionApi as ReduxApi } from "../extensions/sandbox.ts";
export type {
  ChartHandle as ChartApi,
  ChartEventReadRef,
  ChartObjectId,
  ChartReadBlockArea,
  ChartReadCollection,
  ChartReadEvent,
  ChartReadItem,
  ChartReadLine,
  ChartReadLineGroup,
  ChartReadMeta,
  ChartReadNote,
  ChartNoteReadRef,
  ChartReadFilterOptions,
  ChartReadLineSummary,
  ChartReadOptions,
  ChartReadProjection,
  ChartReadState,
  ChartReadRange,
  ChartResourceReference,
} from "./chart.ts";
export type {
  BlockArea,
  BlockAreaEvent,
  BlockAreaEventTrackName,
  BlockAreaInterval,
  BlockAreaPoint,
} from "../global/chart/noise/blockArea.ts";
export type { BeatsHandle, Beat } from "./beats.ts";
export type { ChartSchemaDocument, ChartSchemaKind } from "./chartSchema.ts";
export type { ChartInspection, ChartInspectOptions } from "./chartInspect.ts";
export type { ScriptSummary, ScriptsHandle } from "./scripts.ts";
export type {
  ChartIssue,
  ChartIssueKind,
  ChartIssueSeverity,
} from "../edit/validation/chartIssueTypes.ts";
export type {
  CreateDocumentOptions,
  DocumentActionOptions,
  DocumentFormat,
  DocumentHandle,
  DocumentReplacePolicy,
  DocumentSnapshot,
  DocumentState,
  DocumentStatus,
  OpenBytesOptions,
  SaveDocumentOptions,
} from "./document.ts";
export type {
  HitTestArea,
  HitTestAtRequest,
  HitTestAtResult,
  HitTestAtSnapshot,
  HitTestAtOrdering,
  HitTestCoordinateSpace,
  HitTestEventLayer,
  HitTestEventType,
  HitTestKind,
  HitTestLineGeometry,
  HitTestMode,
  HitTestNoteGeometry,
  HitTestPoint,
  HitTestPreviewGeometry,
  HitTestRequest,
  HitTestResult,
  HitTestSurface,
  HitTestTime,
  HitTestTimeRequest,
  HitTestValue,
} from "./hitTest.ts";
export type {
  DocumentAssetSummary,
  ProjectHandle as ProjectApi,
  DocumentRecord,
  DocumentSummary,
  DocumentRevision,
  DocumentRevisionPage,
  DocumentRevisionSummary,
  ListQuery,
  DocumentError,
  DocumentPatch,
  RequestOptions,
} from "./project.ts";
export type {
  PlaybackHandle as PlaybackApi,
  PlaybackStart,
  PlaybackState,
  PlaybackTick,
} from "./playback.ts";
export type {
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
} from "./shader.ts";
export type { EntityDeltaStats } from "../scripts/compiler/planPreview.ts";
export type {
  EventLayerRef,
  EventSelectionRangeRequest,
  EventSelectionRequest,
  NoteSelectionRangeRequest,
  NoteSelectionRequest,
  SelectionHandle as SelectionApi,
  SelectionSnapshot,
  SelectedEventRef,
  SelectionMode,
  SelectionOperationResult,
  SelectionPasteRequest,
  SelectionPoint,
  SelectedNoteRef,
} from "./selection.ts";
export type {
  SettingDefinition,
  SettingText,
  SettingsApi,
  SettingsNavigation,
} from "./settings.ts";
export type {
  HelpApi,
  HelpText,
  HelpTutorialDefinition,
  HelpTutorialPlacement,
  HelpTutorialStep,
} from "./help.ts";
export type { ShortcutCategory, ShortcutDefinition, ShortcutDisposer } from "./shortcuts.ts";
export type {
  SidebarDivider,
  SidebarEntry,
  SidebarIconDescriptor,
  SidebarItem,
} from "./sidebar.ts";
export type {
  ExtensionThemeColorRole,
  ExtensionThemeIdentity,
  ExtensionThemeSummary,
  ExtensionThemeTokens,
  ThemeHandle,
} from "./theme.ts";
export type {
  ThemeContribution,
  ThemeFontRole,
  ThemeFontSource,
  ThemeFonts,
} from "../theme/packages.ts";
export type {
  ActionContext,
  ContextMenuTarget,
  ToolbarAction,
  ToolbarCells,
  ToolbarControl,
  ToolbarDivider,
  ToolbarEntry,
  ToolbarField,
  ToolbarFieldCommon,
  ToolbarNumberField,
  ToolbarRowName,
  ToolbarSelectField,
  ToolbarSpacer,
} from "./toolbar.ts";
export type { ContextMenuItem, ContextMenuSurface } from "./contextMenu.ts";
export type {
  ChartPatch,
  ChartTransactionPreviewResult,
  ChartTransactionRequest,
  ChartTransactionResult,
  JudgeLinePatch,
  TransactionBlockAreaInsert,
  TransactionBlockAreaOperations,
  TransactionBlockAreaUpdate,
  TransactionCollectionCounts,
  TransactionConflict,
  TransactionCurveNotesInsert,
  TransactionDiffSummary,
  TransactionEffectInsert,
  TransactionEffectOperations,
  TransactionEventInsert,
  TransactionEventMove,
  TransactionEventOperations,
  TransactionFieldChange,
  TransactionHistoryResult,
  TransactionHistoryState,
  TransactionHistorySummary,
  TransactionIssue,
  TransactionJudgeLineUpdate,
  TransactionLineGroupOperations,
  TransactionLineInsert,
  TransactionLineOperations,
  TransactionLineTarget,
  TransactionMarkerInsert,
  TransactionMarkerOperations,
  TransactionMarkerUpdate,
  TransactionNoteInsert,
  TransactionNoteMove,
  TransactionNoteOperations,
  TransactionObjectUpdate,
  TransactionPreviewStatus,
  TransactionShaderEventInsert,
  TransactionShaderEventOperations,
  TransactionStatus,
  TransactionTimingOperations,
  TransactionUndoOptions,
  TransactionHandle as TransactionApi,
} from "./transaction.ts";
export type { PublicValueDefinition, ValueHandle } from "./values.ts";
export type {
  ExtendFieldDefinition,
  ExtendFieldOption,
  ExtendFieldStatus,
} from "./extendFields.ts";

/* Editor snapshots exposed by the preview and layout handles. */
export type {
  PreviewObject,
  PreviewObjectGeometry,
  PreviewObjectKind,
  PreviewPoint,
  PreviewRect,
  PreviewSnapshot,
} from "../edit/preview/api.ts";
export type {
  PreviewFrameFormat,
  PreviewFrameImage,
  PreviewFrameRequest,
  PreviewFrameSpec,
} from "../edit/preview/frame.ts";
export type {
  PreviewFrameDataEvent,
  PreviewFrameDataEventLayer,
  PreviewFrameDataEventValue,
  PreviewFrameDataFrame,
  PreviewFrameDataInclude,
  PreviewFrameDataLine,
  PreviewFrameDataNote,
  PreviewFrameDataPoint,
  PreviewFrameDataRequest,
  PreviewFrameDataResult,
  PreviewFrameDataSampling,
  PreviewFrameDataSpec,
  PreviewFrameDataViewport,
} from "../edit/preview/frameData.ts";
export type {
  MediaArtifact,
  MediaJob,
  MediaJobError,
  MediaJobKind,
  MediaJobStatus,
} from "../media/mediaJobs.ts";
export type {
  MediaRecordingFormat,
  MediaRecordingRequest,
  MediaRecordingResult,
} from "../media/mediaRecording.ts";
export type { MediaRenderRequest, PreviewHandle } from "./preview.ts";
export type {
  LayoutAnchor,
  LayoutAnchorKind,
  LayoutRect,
  LayoutSnapshot,
} from "../edit/layout/api.ts";
export type {
  LayoutArrangement,
  LayoutPlacement,
  LayoutSlot,
  LayoutSlotId,
  LayoutSurfaceId,
  SurfaceLayout,
} from "../shell/layoutArrangement.ts";
export type { LayoutRegionId } from "../shell/layoutProportions.ts";
export type { LayoutPresetDefinition, LayoutPresetInfo } from "../shell/layoutPresets.ts";

/* Extension capabilities, UI definitions, and runtime contracts. */
export type { ExtensionAssetsApi } from "../extensions/extensionContract.ts";
export type { ExtensionCapability } from "../extensions/capabilities.ts";
export type { ExtensionEventPayloads, ExtensionHookPayloads } from "../extensions/contract.ts";
export type {
  ExtensionHookObject,
  PublicHookHandler,
  PublicHookInvokeOptions,
  PublicHookInvocationResult,
  PublicHookError,
  PublicHookFieldSchema,
  PublicHookFieldType,
  PublicHookPayloadSchema,
} from "../extensions/publicHooks.ts";
export type { ExtensionCallbackFailure } from "../extensions/registry.ts";
export type { AssetAtlas, AssetInfo } from "../extensions/assets.ts";
export type {
  ExtensionConsent,
  ExtensionCollaborationMode,
  ExtensionContent,
  ExtensionLoadOptions,
  ExtensionProvenance,
  ExtensionSource,
  ExtensionTrustState,
  ExtensionJsonStore,
  ExtensionKeyValueStore,
  ExtensionOperationErrorCode,
  ExtensionOperationResult,
  ExtensionStatus,
  ExtensionStatusSnapshot,
  TrustedExtensionManifest,
} from "../extensions/extensionContract.ts";
export type {
  SandboxMcpApi as McpApi,
  SandboxMcpProjectApi as McpProjectApi,
  SandboxMcpProjectDocumentHandle as McpProjectDocumentHandle,
  SandboxedExtensionDefinition as TrustedExtensionDefinition,
  SandboxAnimationFrame,
  SandboxAnchoredSurfaceDefinition,
  SandboxAssets,
  SandboxButtonNode,
  SandboxElementNode,
  SandboxExtensionApi as TrustedExtensionApi,
  SandboxGroupNode,
  SandboxMedia,
  SandboxMediaNode,
  SandboxModalSurfaceDefinition,
  SandboxOverlayDefinition,
  SandboxJsonStore,
  SandboxPanelDefinition,
  SandboxPickedFile,
  SandboxPickedImage,
  SandboxPickFileOptions,
  SandboxPlacement,
  SandboxPlacementUnit,
  SandboxPersistentSurfaceHandle,
  SandboxSaveFileOptions,
  SandboxSavedFile,
  SandboxSidebarDefinition,
  SandboxStore,
  SandboxStyle,
  SandboxSurfaceDefinition,
  SandboxSurfaceHandle,
  SandboxSurfaceResult,
  SandboxTextNode,
  SandboxUiContext as ExtensionUiContext,
  SandboxUiEvent,
  SandboxUiNode,
} from "../extensions/sandbox.ts";
export type {
  ExtensionCatalog,
  ExtensionI18n,
  ExtensionText,
  ExtensionTranslations,
} from "../scripts/i18n.ts";
export type { ExtensionSoundCue, ExtensionSoundRequest } from "../extensions/extensionAudio.ts";
export type {
  ExtensionParameter,
  ExtensionParameterInput,
  ExtensionParameterSchema,
  ExtensionParameterValue,
} from "../scripts/parameters.ts";
export type {
  AssignStep,
  BlockAreaStep,
  CloneStep,
  CreateObjectStep,
  DefineVariableStep,
  DeleteObjectStep,
  ExtensionScriptStep,
  ForEachStep,
  IfStep,
  LineGroupStep,
  MarkerStep,
  MoveStep,
  NoticeStep,
  RepeatStep,
  SelectStep,
  SetBpmStep,
  SetVariableStep,
  ShaderEffectStep,
  StepArrayElement,
  StepAssignmentValue,
  StepAssignableExpression,
  StepBinaryExpression,
  StepBinaryOperator,
  StepBindingExpression,
  StepBuiltinMethodName,
  StepBeatOffsetExpression,
  StepChartExpression,
  StepCondition,
  StepConditionalExpression,
  StepEntityIdExpression,
  StepExpression,
  StepIdentifierExpression,
  StepIndexExpression,
  StepInlineVariableExpression,
  StepMemberExpression,
  StepMetadataExpression,
  StepMethodExpression,
  StepNamedParameterReference,
  StepObjectExpression,
  StepParameterReference,
  StepPrimitiveName,
  StepRecord,
  StepSchemaField,
  StepSelectionExpression,
  StepTargetExpression,
  StepTriggerExpression,
  StepUnaryExpression,
  StepUnaryOperator,
  StepValue,
  StepVariableExpression,
  SwitchLineStep,
  UpdateObjectStep,
} from "../scripts/steps.ts";
export type {
  ExpressionEnumOption,
  ExpressionEvaluationContext,
  ExpressionFieldDefinition,
  ExpressionInlineVariableDefinition,
  ExpressionMethodDefinition,
  ExpressionObject,
  ExpressionRegistration,
  ExpressionRegistrationRef,
  ExpressionValueType,
} from "../scripts/expressionRegistry.ts";
export type {
  ScriptDefinition,
  ScriptDisposer,
  ScriptRegisterOptions,
  ScriptResult,
  ScriptRunOptions,
  ScriptRunSummary,
  ScriptSnapshot,
} from "../scripts/scriptRegistry.ts";
export type {
  ScriptDiagnostic,
  ScriptPreviewResult,
  ScriptPreviewWarningCode,
  ScriptChartDiffSummary,
} from "../scripts/scriptPreview.ts";
export type { ScriptUiCapability, ScriptUiRequest } from "../scripts/scriptUi.ts";
export type {
  ExtensionDesignCatalog,
  ExtensionDesignComponentCatalogEntry,
  ExtensionDesignComponentId,
  ExtensionDesignEvent,
  ExtensionDesignNode,
  ExtensionDesignPanelDefinition,
  ExtensionDesignSlotCatalogEntry,
  ExtensionDesignSlotId,
  ExtensionDesignValidationCode,
} from "../extensions/designComponents.ts";
export type {
  ExtensionDataInfo,
  ExtensionDataProviderDefinition,
  ExtensionServiceDefinition,
  ExtensionServiceError,
  ExtensionServiceErrorCode,
  ExtensionServiceInfo,
  ExtensionServiceMethod,
} from "../extensions/serviceRegistry.ts";
export type { SandboxServices } from "../extensions/sandbox.ts";

/* Revisions and MCP access-policy types shared with host integrations. */
export type { DocumentRevisions } from "../contracts/revisions.ts";
export type { McpAccessMode, McpPolicyFlags } from "../mcp/enabled.ts";
