/**
 * Owns the curated type surface for Extension authors.
 *
 * `sdk/index.d.ts` re-exports this module and nothing else, so adding a name
 * here publishes it to the SDK. Runtime values stay out: an Extension reads the
 * live host through the capability-gated, asynchronous `context.api`, and the
 * SDK only describes those shapes. `window.redux` is the separate host facade
 * for the development server and automation, not the package contract.
 */
export type { ApiAvailability, ApiError, ApiErrorCode, ApiResult } from "./contract.ts";
export type { ActionResult, ActionReason, ActionStatus } from "../edit/operations/result.ts";
export type { SandboxReduxApi as ReduxApi } from "../extensions/sandbox.ts";
export type {
  ChartHandle as ChartApi,
  Beat,
  ChartEventReadRef,
  ChartObjectId,
  ChartReadCollection,
  ChartReadEvent,
  ChartReadItem,
  ChartReadLine,
  ChartReadLineGroup,
  ChartReadMeta,
  ChartReadNote,
  ChartNoteReadRef,
  ChartReadAllOptions,
  ChartReadAllResult,
  ChartReadFilterOptions,
  ChartReadLineSummary,
  ChartReadPage,
  ChartReadPageIssue,
  ChartReadPageOptions,
  ChartReadSnapshot,
  ChartReadState,
  ChartReadRange,
  ChartResourceReference,
} from "./chart.ts";
export type { ChartSchemaDocument, ChartSchemaKind } from "./chartSchema.ts";
export type { ChartInspection, ChartInspectOptions } from "./chartInspect.ts";
export type { ExtensionScriptSummary, ScriptsHandle } from "./scripts.ts";
export type {
  ChartIssue,
  ChartIssueKind,
  ChartIssueSeverity,
} from "../edit/validation/chartIssueTypes.ts";
export type {
  CreateDocumentOptions,
  DocumentActionOptions,
  DocumentFormat,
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
  LibraryAssetSummary,
  LibraryHandle as LibraryApi,
  LibraryProject,
  LibraryProjectSummary,
  LibraryRevision,
  LibraryRevisionPage,
  LibraryRevisionSummary,
  ListQuery,
  LocalLibraryError,
  ProjectPatch,
  RequestOptions,
} from "./library.ts";
export type {
  PlaybackHandle as PlaybackApi,
  PlaybackClock,
  PlaybackFrame,
  PlaybackFrameLine,
  PlaybackFrameNote,
  PlaybackSeekOptions,
  PlaybackState,
  PlaybackTextureStatus,
  PlaybackTick,
} from "./playback.ts";
export type {
  RecipeApplyResult,
  RecipeParameterValues,
  RecipePlanDelta,
  RecipePlanRequest,
  RecipePlanSummary,
} from "./recipe.ts";
export type { EntityDeltaStats } from "../extensions/compiler/planPreview.ts";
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
  ExtensionThemeTokens,
} from "./theme.ts";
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
  TransactionUndoSelfOptions,
  TransactionWorkspaceShaderOperations,
  TransactionHandle as TransactionApi,
} from "./transaction.ts";
export type { PublicValueDefinition, ValueHandle } from "./values.ts";
export type {
  PersistenceJson,
  PersistenceMatch,
  PersistenceObjectKind,
  PersistenceOutput,
  PersistenceProjection,
  PersistenceRuleDefinition,
  PersistenceRuleStatus,
  PersistenceWarning,
} from "./persistence.ts";
export type {
  WorkspaceShaderExportPolicy,
  WorkspaceShaderMaskBinding,
  WorkspaceShaderMaskDefinition,
  WorkspaceShaderPortableDefinition,
  WorkspaceShaderExportMode,
  WorkspaceShaderPassDefinition,
  WorkspaceShaderPassStatus,
  WorkspaceShaderPosition,
  WorkspaceShaderWarning,
} from "./shader.ts";
export type { NoteFieldDefinition, NoteFieldOption, NoteFieldStatus } from "./noteFields.ts";
export type {
  ChartRenderLayerDefinition,
  ChartRenderLayerId,
} from "../global/chart/shader/renderLayers.ts";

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
export type { MediaHandle, MediaPreviewSource, MediaRenderRequest } from "./media.ts";
export type {
  LayoutAnchor,
  LayoutAnchorKind,
  LayoutRect,
  LayoutSnapshot,
} from "../edit/layout/api.ts";

/* Extension capabilities, UI definitions, and runtime contracts. */
export type { ExtensionAssetResolver } from "../extensions/extensionContract.ts";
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
  SandboxMcpLibraryApi as McpLibraryApi,
  SandboxMcpLibraryProjectHandle as McpLibraryProjectHandle,
  SandboxedExtensionDefinition as TrustedExtensionDefinition,
  SandboxAnimationFrame,
  SandboxAnchoredSurfaceDefinition,
  SandboxAssets,
  SandboxButtonNode,
  SandboxElementNode,
  SandboxExtensionContext as TrustedExtensionContext,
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
  SandboxReduxApi,
  SandboxSaveFileOptions,
  SandboxSavedFile,
  SandboxScriptContext as ExtensionScriptContext,
  SandboxScriptDefinition as ExtensionScriptDefinition,
  SandboxSidebarDefinition,
  SandboxStore,
  SandboxStyle,
  SandboxSurfaceDefinition,
  SandboxSurfaceHandle,
  SandboxSurfaceResult,
  SandboxTextNode,
  SandboxUiContext as ScriptUiContext,
  SandboxUiEvent,
  SandboxUiNode,
} from "../extensions/sandbox.ts";
export type {
  ExtensionCatalog,
  ExtensionI18n,
  ExtensionText,
  ExtensionTranslations,
} from "../extensions/i18n.ts";
export type {
  ExtensionParameter,
  ExtensionParameterInput,
  ExtensionParameterSchema,
  ExtensionParameterValue,
} from "../extensions/parameters.ts";
export type {
  AssignStep,
  CloneStep,
  CreateObjectStep,
  DefineVariableStep,
  DeleteObjectStep,
  ExtensionScriptStep,
  ForEachStep,
  ForStep,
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
  WhileStep,
} from "../extensions/steps.ts";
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
} from "../extensions/expressionRegistry.ts";
export type { ExtensionScriptResult, ExtensionScriptSnapshot } from "../extensions/scripts.ts";
export type { ScriptUiCapability, ScriptUiRequest } from "../extensions/scriptUi.ts";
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
