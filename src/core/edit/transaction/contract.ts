/** The detached request and result contract for one atomic chart edit. */
import type {
  BpmEntry,
  ChartMeta,
  JudgeLine,
  JudgeLineEvent,
  JudgeLineNote,
} from "../../global/chart/chart.ts";
import type { BlockArea, BlockAreaPoint } from "../../global/chart/noise/blockArea.ts";
import type {
  MediaElement,
  MediaElementPosition,
  MediaElementScale,
} from "../../global/chart/media/mediaElement.ts";
import type { TimelineMarker, TimelineMarkerPatch } from "../../global/chart/timelineMarkers.ts";
import type { Beat } from "../../global/chart/timing/beat.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import type { HistoryEntryOrigin } from "../session/history.ts";
import type { NoteChangeHint } from "../../global/chart/runtime/noteChangeHints.ts";

export type TransactionStatus = "committed" | "unchanged" | "rejected" | "conflict" | "unavailable";

/** A JSON-shaped patch. Structural fields are restricted by the transaction owner. */
export type ChartPatch = Readonly<Record<string, unknown>>;

/**
 * Fields owned by the chart topology rather than by one judge line.
 *
 * These fields are intentionally excluded from one-line patches. Notes and
 * event tracks have their own ID-addressed operations, while line insertion and
 * deletion use the separate `lines` collection operations. This keeps unknown
 * format fields forward-compatible without allowing a patch to replace an
 * identity-bearing container or a derived count.
 */
export const JUDGE_LINE_STRUCTURAL_FIELDS = Object.freeze([
  "id",
  "notes",
  "eventLayers",
  "extended",
  "numOfNotes",
] as const);

type JudgeLineEditableField =
  | "Name"
  | "Group"
  | "Texture"
  | "bpmfactor"
  | "father"
  | "rotateWithFather"
  | "isCover"
  | "zOrder"
  | "anchor"
  | "isGif"
  | "attachUI"
  | "alphaControl"
  | "posControl"
  | "sizeControl"
  | "skewControl"
  | "yControl";

/**
 * The complete typed line-edit surface plus namespaced future fields.
 * `parentId` is an API-only convenience; the RPE document still stores the
 * relation in the format's numeric `father` field.
 */
export type JudgeLinePatch = Readonly<
  Partial<Pick<JudgeLine, JudgeLineEditableField>> & {
    parentId?: ChartObjectId | null;
  }
> &
  ChartPatch;

export interface TransactionIssue {
  readonly code: string;
  readonly path?: string;
  readonly objectId?: ChartObjectId;
  readonly message?: string;
}

export interface TransactionLineTarget {
  readonly lineId?: ChartObjectId;
  readonly lineIndex?: number;
}

export interface TransactionNoteInsert extends TransactionLineTarget {
  readonly note: Partial<JudgeLineNote> &
    Pick<JudgeLineNote, "type" | "startTime" | "endTime" | "positionX">;
}

export interface TransactionEventInsert extends TransactionLineTarget {
  readonly eventType: string;
  readonly layer?: number | "extended";
  readonly event: Partial<JudgeLineEvent> & Pick<JudgeLineEvent, "startTime" | "endTime">;
}

export interface TransactionObjectUpdate<TPatch extends ChartPatch = ChartPatch> {
  readonly id: ChartObjectId;
  readonly patch: TPatch;
}

export interface TransactionJudgeLineUpdate {
  readonly id: ChartObjectId;
  readonly patch: JudgeLinePatch;
}

/** Move one existing note to a target judge line while preserving its original id. */
export interface TransactionNoteMove extends TransactionLineTarget {
  readonly id: ChartObjectId;
  readonly patch?: Partial<JudgeLineNote> & ChartPatch;
}

/** Move one existing event to a target judge line, layer, or track while preserving its original id. */
export interface TransactionEventMove extends TransactionLineTarget {
  readonly id: ChartObjectId;
  readonly eventType?: string;
  readonly layer?: number | "extended";
  readonly patch?: Partial<JudgeLineEvent> & ChartPatch;
}

export interface TransactionNoteOperations {
  readonly insert?: readonly TransactionNoteInsert[];
  readonly update?: readonly TransactionObjectUpdate<Partial<JudgeLineNote> & ChartPatch>[];
  readonly move?: readonly TransactionNoteMove[];
  readonly delete?: readonly ChartObjectId[];
}

export interface TransactionEventOperations {
  readonly insert?: readonly TransactionEventInsert[];
  readonly update?: readonly TransactionObjectUpdate<Partial<JudgeLineEvent> & ChartPatch>[];
  readonly move?: readonly TransactionEventMove[];
  readonly delete?: readonly ChartObjectId[];
}

/** Insert one judge line; the editor assigns an id when `line.id` is omitted. */
export interface TransactionLineInsert {
  readonly line: Partial<JudgeLine> & { id?: ChartObjectId };
}

export interface TransactionLineOperations {
  readonly insert?: readonly TransactionLineInsert[];
  readonly update?: readonly TransactionJudgeLineUpdate[];
  /**
   * Remove judge lines by id.
   *
   * Notes and events owned by a deleted line are removed with it. Child lines
   * whose `father` points at a deleted line are re-parented to the root, and
   * shader effect references are remapped. At least one line must remain.
   */
  readonly delete?: readonly ChartObjectId[];
}

/** Create named line folders and assign existing lines to them atomically. */
export interface TransactionLineGroupOperations {
  /** Appended before assignments are resolved, so a new name can be used below. */
  readonly create?: readonly { readonly name: string }[];
  /** Group is an index or name; line indices and ids may be mixed across entries. */
  readonly assign?: readonly {
    readonly group: number | string;
    readonly lineIds?: readonly ChartObjectId[];
    readonly lineIndices?: readonly number[];
  }[];
}

/** Replace the complete tempo map; entries are sorted by beat on apply. */
export interface TransactionTimingOperations {
  readonly bpmList: readonly BpmEntry[];
}

/** Insert one root shader event; line target resolves `line` when supplied. */
export interface TransactionShaderEventInsert extends TransactionLineTarget {
  readonly event: ChartPatch & { readonly id?: ChartObjectId };
}

/** Root `chart.shaderEvents` mutations applied atomically in one transaction. */
export interface TransactionShaderEventOperations {
  readonly insert?: readonly TransactionShaderEventInsert[];
  readonly update?: readonly TransactionObjectUpdate<ChartPatch>[];
  readonly delete?: readonly ChartObjectId[];
}

/** Insert one root effect entry into `chart.effects`. */
export interface TransactionEffectInsert extends TransactionLineTarget {
  readonly effect: ChartPatch & { readonly id?: ChartObjectId };
}

/** Root `chart.effects` mutations applied atomically in one transaction. */
export interface TransactionEffectOperations {
  readonly insert?: readonly TransactionEffectInsert[];
  readonly update?: readonly TransactionObjectUpdate<ChartPatch>[];
  readonly delete?: readonly ChartObjectId[];
}

/** Insert one noise block area into `chart.blockAreaList`. */
export interface TransactionBlockAreaInsert {
  readonly area: Partial<BlockArea> & {
    readonly id?: ChartObjectId;
    readonly bottomLeft: BlockAreaPoint;
    readonly topRight: BlockAreaPoint;
    readonly appearTime: Beat;
    readonly disappearTime: Beat;
  } & ChartPatch;
}

/** Patch one existing noise block area addressed by stable id or list index. */
export interface TransactionBlockAreaUpdate {
  readonly id?: ChartObjectId;
  readonly index?: number;
  readonly patch: Partial<BlockArea> & ChartPatch;
}

/** Root `chart.blockAreaList` mutations applied atomically in one transaction. */
export interface TransactionBlockAreaOperations {
  readonly insert?: readonly TransactionBlockAreaInsert[];
  readonly update?: readonly TransactionBlockAreaUpdate[];
  readonly delete?: readonly (ChartObjectId | number)[];
}

/** Insert one placed image/animated-image element into `chart.mediaElementList`. */
export interface TransactionMediaElementInsert {
  readonly mediaElement: Partial<MediaElement> & {
    readonly id?: ChartObjectId;
    readonly position: MediaElementPosition;
    readonly rotation: number;
    readonly scale: MediaElementScale;
  } & ChartPatch;
}

/** Patch one existing media element by its stable id. */
export interface TransactionMediaElementUpdate {
  readonly id: ChartObjectId;
  readonly patch: Partial<MediaElement> & ChartPatch;
}

/** Root `chart.mediaElementList` mutations applied atomically in one transaction. */
export interface TransactionMediaElementOperations {
  readonly insert?: readonly TransactionMediaElementInsert[];
  readonly update?: readonly TransactionMediaElementUpdate[];
  readonly delete?: readonly ChartObjectId[];
}

/** Insert one timeline marker into `chart.markers`. */
export interface TransactionMarkerInsert {
  readonly marker: Omit<TimelineMarker, "id"> & { readonly id?: string };
}

/** Patch one existing timeline marker addressed by its persistent id. */
export interface TransactionMarkerUpdate {
  readonly id: string;
  readonly patch: TimelineMarkerPatch & ChartPatch;
}

/** Root `chart.markers` mutations applied atomically in one transaction. */
export interface TransactionMarkerOperations {
  readonly insert?: readonly TransactionMarkerInsert[];
  readonly update?: readonly TransactionMarkerUpdate[];
  readonly delete?: readonly string[];
}

/** Generate curved notes via `generateCurveNotes` and append them to one line. */
export interface TransactionCurveNotesInsert extends TransactionLineTarget {
  readonly startTime: Beat;
  readonly endTime: Beat;
  readonly startX: number;
  readonly endX: number;
  readonly type?: number;
  readonly division?: number;
  readonly density?: number;
  readonly easingType?: number;
  /** Optional per-note overrides applied to every generated note. */
  readonly note?: Partial<JudgeLineNote> & ChartPatch;
  /** Append start/end anchor notes in addition to generated intermediate notes. */
  readonly includeAnchors?: boolean;
}

export interface ChartTransactionRequest {
  /** Reject the write with `stale_read` when the chart generation has changed. */
  readonly expectedGeneration?: number;
  readonly label?: string;
  readonly metadata?: Partial<ChartMeta> & ChartPatch;
  readonly timing?: TransactionTimingOperations;
  readonly lines?: TransactionLineOperations;
  readonly lineGroups?: TransactionLineGroupOperations;
  readonly notes?: TransactionNoteOperations;
  readonly events?: TransactionEventOperations;
  readonly shaderEvents?: TransactionShaderEventOperations;
  readonly effects?: TransactionEffectOperations;
  readonly blockAreas?: TransactionBlockAreaOperations;
  readonly mediaElements?: TransactionMediaElementOperations;
  readonly markers?: TransactionMarkerOperations;
  readonly curveNotes?: readonly TransactionCurveNotesInsert[];
}

/** Explicit input for committing either a new request or one preview. */
export type TransactionApplyInput =
  { readonly request: ChartTransactionRequest } | { readonly previewId: string };

/** Selector for rolling back an AI-authored history entry without touching human edits. */
export interface TransactionUndoOptions {
  /** Roll back a specific AI-authored history entry id. */
  readonly entryId?: number;
  /** Roll back the newest AI-authored history entry matching this MCP request id. */
  readonly requestId?: string;
  /** Roll back the newest AI-authored history entry from this MCP client/session. */
  readonly clientId?: string;
}

/** Undo options; selectors are required when a caller targets AI history. */

export interface TransactionHistorySummary {
  /** Committed history entry id when available. */
  readonly entryId?: number;
  readonly label: string;
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly issues: readonly TransactionIssue[];
  /** Audit origin stored on the committed history entry, or null when absent. */
  readonly origin: HistoryEntryOrigin | null;
}

export interface TransactionHistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel?: string;
  readonly redoLabel?: string;
}

export interface TransactionHistoryResult {
  readonly changed: boolean;
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly history: TransactionHistoryState;
  /** Compensation status reported by targeted rollback operations. */
  readonly status?: "committed" | "conflict" | "unavailable" | "rejected";
  /** Compensating or reverted history entry id when available. */
  readonly entryId?: number;
  /** Conflicting chart paths when selective rollback could not merge safely. */
  readonly conflictPaths?: readonly string[];
}

export interface TransactionConflict {
  readonly code: "chartFingerprint";
  readonly expectedFingerprint: string;
  readonly currentFingerprint: string;
}

export interface ChartTransactionResult {
  readonly status: TransactionStatus;
  readonly beforeFingerprint: string | null;
  readonly afterFingerprint: string | null;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly issues: readonly TransactionIssue[];
  readonly history: TransactionHistorySummary | null;
  readonly conflict: TransactionConflict | null;
  /** Structured entity and field diff summary when planning succeeded. */
  readonly diff?: TransactionDiffSummary;
}

export interface TransactionCommitOptions {
  readonly expectedFingerprint?: string;
  /** Internal revision guard used by the public request's expectedGeneration. */
  readonly expectedGeneration?: number;
  /** Current host generation captured immediately before planning/commit. */
  readonly currentGeneration?: number;
  readonly origin?: HistoryEntryOrigin;
  /** Internal precomputed revision for a streamed line-local transaction. */
  readonly afterFingerprint?: string;
  /** Internal COW estimate; avoids recursively sizing shared chart subtrees. */
  readonly estimatedBytes?: number;
  /** Internal COW line slots, used to update a paged document locally. */
  readonly changedLineIndexes?: readonly number[];
  /** Internal line-local note deltas used to preserve render-side derived caches. */
  readonly noteChangeHints?: readonly NoteChangeHint[];
  /** Internal precomputed structured diff carried from planning to commit result. */
  readonly diff?: TransactionDiffSummary;
}

export type TransactionPreviewStatus = "previewed" | "unchanged" | "rejected" | "unavailable";

/** Operation counts for one chart entity collection in a transaction diff. */
export interface TransactionCollectionCounts {
  readonly inserted: number;
  readonly updated: number;
  readonly deleted: number;
}

/** One structured object-level change captured by a transaction diff. */
export interface TransactionFieldChange {
  readonly objectId?: ChartObjectId;
  readonly kind:
    | "metadata"
    | "timing"
    | "line"
    | "lineGroup"
    | "note"
    | "event"
    | "shaderEvent"
    | "blockArea"
    | "mediaElement"
    | "marker";
  readonly action: "insert" | "update" | "delete";
  readonly lineIndex?: number;
  readonly fields?: readonly string[];
}

/** Structured change summary produced by transaction previews and commits. */
export interface TransactionDiffSummary {
  readonly lines: TransactionCollectionCounts;
  readonly notes: TransactionCollectionCounts;
  readonly events: TransactionCollectionCounts;
  readonly shaderEvents?: TransactionCollectionCounts;
  readonly blockAreas?: TransactionCollectionCounts;
  readonly mediaElements?: TransactionCollectionCounts;
  readonly markers?: TransactionCollectionCounts;
  readonly metadataFields: readonly string[];
  readonly timingChanged: boolean;
  readonly lineGroupsChanged: boolean;
  readonly affectedLineIndices: readonly number[];
  readonly beatRange: { readonly start: number; readonly end: number } | null;
  readonly changes: readonly TransactionFieldChange[];
}

export interface ChartTransactionPreviewResult {
  readonly status: TransactionPreviewStatus;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly issues: readonly TransactionIssue[];
  readonly previewId: string | null;
  /** Structured entity and field diff summary when planning succeeded. */
  readonly diff?: TransactionDiffSummary;
}

/** True when `value` is a non-array object usable as a transaction request. */
export function isChartTransactionRequest(value: unknown): value is ChartTransactionRequest {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
