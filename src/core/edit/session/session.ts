/* eslint-disable max-lines -- history, selection, and document lifecycle share one session owner. */
/** Owns mutable editing state for one open chart, including history and selections. */
import { t } from "../../../i18n/index.ts";
import {
  inheritValueContentFingerprint,
  markValueContentFingerprintDirty,
} from "../../global/chart/chartContentHash.ts";
import { chartFingerprint, warmChartFingerprintAsync } from "../document/chartRevision.ts";
import type { ChartDocument } from "../../global/chart/streaming/chartDocument.ts";
import {
  History,
  type HistoryBeatRange,
  type HistoryEntries,
  type HistoryEntryDetail,
  type HistoryEntryMetadata,
  type HistoryEntryOrigin,
  type HistoryRecordOptions,
} from "./history.ts";
import {
  countScoringNotes,
  createChart,
  createLine,
  normalizeChartObjectIds,
  EVENT_TRACKS,
} from "../../global/chart/chart.ts";
import {
  createChartObjectId,
  isChartObjectId,
  type ChartObjectId,
} from "../../global/chart/identity.ts";
import {
  combineMacroPayloads,
  macroNoteMatcher,
  snapshotMacroNote,
  type MacroActionPayload,
} from "./macroPayload.ts";
import type { Chart, JudgeLine, JudgeLineEvent, JudgeLineNote } from "../../global/chart/chart.ts";
import {
  selectionBeatRange,
  selectionState,
  sameSelection,
  remapSelection,
  restoreSelection,
} from "./selectionHistory.ts";
import type { SelectionState } from "./selectionHistory.ts";
import { extensionRegistry } from "../../extensions/runtime.ts";
import { selectiveUndo, selectiveUndoLatest } from "./selectiveUndo.ts";
import { lineAllowsNotes } from "../../global/chart/line/lineTraits.ts";
import { MULTI_LINE_ALL_KEYWORD } from "../../global/chart/line/lineGroups.ts";
import { assertNoNewNegativeBeatRanges } from "../../global/chart/chartValidation.ts";
import type { NoteChangeHint } from "../../global/chart/runtime/noteChangeHints.ts";
import { lineSelectionGroups, parseLineSelectionInput } from "../state/lineSelectionInput.ts";
import {
  addLineSelection,
  normalizeLineSelection,
  normalizeNoiseSelection,
  resolveLineSelection,
  sameLineOrder,
  subtractLineSelection,
  tokensForSelection,
  tokensFromLines,
  tokensFromNoiseIndices,
  type LineSelectionGroup,
  type LineSelectionToken,
} from "../state/lineSelectionTokens.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaEventTrackName,
} from "../../global/chart/noise/blockArea.ts";
import {
  blockAreaSelectionKey,
  clearBlockAreaSelection,
  getSelectedBlockArea,
  resolveBlockAreaIndex,
  selectBlockArea,
} from "../noise/blockAreaSelection.ts";
import type { TimelineArea } from "../timeline/types.ts";

/** Counts chart objects newly placed by one local history entry. */
export interface PlacementStats {
  notes: number;
  events: number;
}

/** Identifies the event most recently added by a selection gesture. */
export interface EventSelectionAnchor {
  lineIndex: number;
  key: string;
}

/** Collect stable note and event ids from one line into the supplied sets. */
function collectLineObjectIds(line: JudgeLine, notes: Set<string>, events: Set<string>): void {
  for (const note of line.notes ?? []) {
    if (typeof note.id === "string") {
      notes.add(note.id);
    }
  }
  for (const layer of [...(line.eventLayers ?? []), line.extended]) {
    if (!layer) {
      continue;
    }
    for (const type of EVENT_TRACKS) {
      for (const event of layer[type] ?? []) {
        if (typeof event.id === "string") {
          events.add(event.id);
        }
      }
    }
  }
}

/** Collect stable note and event ids from one chart. */
function chartObjectIds(chart: Chart): { notes: Set<string>; events: Set<string> } {
  const notes = new Set<string>();
  const events = new Set<string>();
  for (const line of chart.judgeLineList ?? []) {
    collectLineObjectIds(line, notes, events);
  }
  return { notes, events };
}

/** Collect ids from only the judge lines a commit reports as changed. */
function changedLineObjectIds(
  chart: Chart,
  changedLineIndexes: readonly number[],
): { notes: Set<string>; events: Set<string> } {
  const notes = new Set<string>();
  const events = new Set<string>();
  for (const index of changedLineIndexes) {
    const line = chart.judgeLineList?.[index];
    if (line) {
      collectLineObjectIds(line, notes, events);
    }
  }
  return { notes, events };
}

/** Returns the number of new note and event ids in a chart transition. */
function placedObjectsBetween(
  before: { notes: Set<string>; events: Set<string> },
  after: { notes: Set<string>; events: Set<string> },
): PlacementStats {
  let notes = 0;
  let events = 0;
  for (const id of after.notes) {
    if (!before.notes.has(id)) {
      notes += 1;
    }
  }
  for (const id of after.events) {
    if (!before.events.has(id)) {
      events += 1;
    }
  }
  return { notes, events };
}

/** Applies a placement delta while keeping the local counters non-negative. */
function addPlacementStats(current: PlacementStats, delta: PlacementStats): PlacementStats {
  return {
    notes: Math.max(0, current.notes + delta.notes),
    events: Math.max(0, current.events + delta.events),
  };
}

/** Which object kind the inspector and the keyboard act on. */
export type EditorFocus = "notes" | "events";

/** Whether a same-line chart edit touched any line that currently holds selected notes or events. */
function selectionAffectedBySameLineEdit(
  source: Chart,
  target: Chart,
  state: SelectionState,
): boolean {
  const selectedLines = new Set<number>();
  if (state.selection.length > 0 || state.eventSelection.length > 0) {
    selectedLines.add(state.lineIndex);
  }
  for (const [lineIndex, indices] of state.multiLineSelection) {
    if (indices.length > 0) {
      selectedLines.add(lineIndex);
    }
  }
  for (const [lineIndex, keys] of state.multiEventSelection) {
    if (keys.length > 0) {
      selectedLines.add(lineIndex);
    }
  }
  if (!selectedLines.size) {
    return false;
  }
  for (const lineIndex of selectedLines) {
    const previous = source.judgeLineList?.[lineIndex];
    const next = target.judgeLineList?.[lineIndex];
    if (!previous || !next) {
      return true;
    }
    if (previous === next) {
      continue;
    }
    if (
      previous.notes !== next.notes ||
      previous.eventLayers !== next.eventLayers ||
      previous.extended !== next.extended
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a chart edit can invalidate an index-based noise selection or filter. */
function noiseSelectionAffectedByEdit(
  source: Chart,
  target: Chart,
  state: SelectionState,
): boolean {
  if (source.blockAreaList === target.blockAreaList) {
    return false;
  }
  return Boolean(
    state.multiLineNoiseIndices?.length ||
    state.multiLineNoiseTokens?.length ||
    state.noiseSelection?.length,
  );
}

/** Builds a request id for a local entry committed while a room is active. */
function collaborationRequestId(): string {
  const crypto = globalThis.crypto;
  return typeof crypto?.randomUUID === "function"
    ? crypto.randomUUID()
    : `edit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Multi-line editing works on notes, judge-line events, or native noise areas. */
export type MultiLineMode = "notes" | "events" | "noise";
/** Selection intent: no object, a normal single pick, or a multi-select gesture. */
export type SelectionMode = "none" | "single" | "multi";
/** Identifies whether a session publication changes chart data or only selection state. */
export type SessionChangeKind = "document" | "selection";
/** The note field is single, merged multi-line, or split multi-line. */
export type NoteTimelineMode = "single" | "multi_merged" | "multi";
/** The event field is single or multi-line. */
export type EventTimelineMode = "single" | "multi";
/** The native noise-area timeline is inactive, single-area, or multi-area. */
export type NoiseTimelineMode = "none" | "single" | "multi";
/** Track identifiers rendered inside the native noise-area timeline. */
export type NoiseTimelineTrackId = "active" | BlockAreaEventTrackName;

/** Ordered track identifiers rendered inside a native noise-area column. */
export const NOISE_TIMELINE_TRACKS: readonly NoiseTimelineTrackId[] = Object.freeze([
  "active",
  ...BLOCK_AREA_EVENT_TRACKS,
]);

/** Structural token shape for `#`-prefixed noise-area selection expressions. */
export type MultiLineNoiseToken =
  | { readonly kind: "noiseAll" }
  | { readonly kind: "noise"; readonly index: number }
  | {
      readonly kind: "noiseRange";
      readonly start: number;
      readonly end: number;
      readonly step: number;
    };

/** Normalize an untrusted mode value into a valid `MultiLineMode`. */
export function normalizeMultiLineMode(mode: unknown): MultiLineMode {
  return mode === "events" ? "events" : mode === "noise" ? "noise" : "notes";
}

/**
 * Map a multi-line mode onto one of the two physical timeline canvases.
 *
 * Noise multi-line reuses the event canvas stack, beat ruler, and scroll host.
 */
export function multiLineTimelineArea(mode: MultiLineMode): TimelineArea {
  return mode === "notes" ? "notes" : "events";
}

/** Build a stable selection key for one noise active interval in the timeline. */
export function noiseActiveIntervalKey(areaIndex: number, intervalIndex: number): string {
  return `area:${areaIndex}:active:${intervalIndex}`;
}

/** Build a stable selection key for one noise transform event in the timeline. */
export function noiseTrackEventKey(
  areaIndex: number,
  track: BlockAreaEventTrackName,
  eventIndex: number,
): string {
  return `area:${areaIndex}:${track}:${eventIndex}`;
}

/** Parsed target decoded from a `session.noiseSelection` key. */
export type ParsedNoiseSelectionKey =
  | { readonly kind: "active"; readonly areaIndex: number; readonly intervalIndex: number }
  | {
      readonly kind: "event";
      readonly areaIndex: number;
      readonly track: BlockAreaEventTrackName;
      readonly eventIndex: number;
    };

const NOISE_TRACK_SET: ReadonlySet<string> = new Set(BLOCK_AREA_EVENT_TRACKS);

/** Decode one `session.noiseSelection` entry, returning `null` if malformed. */
export function parseNoiseSelectionKey(key: string): ParsedNoiseSelectionKey | null {
  const parts = String(key).split(":");
  if (parts.length !== 4 || parts[0] !== "area") {
    return null;
  }
  const areaIndex = Number(parts[1]);
  const itemIndex = Number(parts[3]);
  if (
    !Number.isInteger(areaIndex) ||
    areaIndex < 0 ||
    !Number.isInteger(itemIndex) ||
    itemIndex < 0
  ) {
    return null;
  }
  if (parts[2] === "active") {
    return { kind: "active", areaIndex, intervalIndex: itemIndex };
  }
  if (NOISE_TRACK_SET.has(parts[2])) {
    return {
      kind: "event",
      areaIndex,
      track: parts[2] as BlockAreaEventTrackName,
      eventIndex: itemIndex,
    };
  }
  return null;
}

export interface SessionMutationGate {
  run<T>(kind: "ui" | "history", operation: () => T): T;
}

/** The persisted expression plus the lines it restores. */
interface PersistedLineSelection {
  tokens: LineSelectionToken[];
  lines: number[];
}

/** Read the chart's RPE-compatible multi-line fields into an ordered expression. */
function persistedLineSelection(chart: Chart): PersistedLineSelection {
  const lineCount = chart.judgeLineList?.length ?? 0;
  const available = Array.from({ length: lineCount }, (unused, index) => index);
  const groups = lineSelectionGroups(chart);
  if (typeof chart.multiLineString === "string") {
    const parsed = parseLineSelectionInput(chart.multiLineString, available, groups);
    return parsed
      ? { tokens: [...parsed.tokens], lines: [...parsed.lines] }
      : { tokens: [], lines: [] };
  }
  const legacy = chart.multiLine;
  const lines = Array.isArray(legacy)
    ? legacy.filter(
        (index): index is number => Number.isInteger(index) && index >= 0 && index < lineCount,
      )
    : [];
  const tokens = tokensFromLines(lines);
  return { tokens, lines: resolveLineSelection(tokens, available, groups) };
}

/** Write one persisted token in the syntax native RPE charts read. */
function persistedTokenText(token: LineSelectionToken): string[] {
  if (token.kind === "all") {
    return [MULTI_LINE_ALL_KEYWORD];
  }
  if (token.kind === "line") {
    return [String(token.line)];
  }
  if (token.kind === "range") {
    if (token.start === token.end) {
      return [String(token.start)];
    }
    if (token.step === 1) {
      return [`${token.start}:${token.end}`];
    }
    const parts: string[] = [];
    for (let line = token.start; line <= token.end; line += token.step) {
      parts.push(String(line));
    }
    return parts;
  }
  return [];
}

/**
 * Format the authored selection as the numeric range syntax native RPE charts
 * read. Folders and steps expand to their lines because the chart field has no
 * syntax for either; written token order is preserved.
 */
function formatPersistedMultiLineIndices(
  tokens: readonly LineSelectionToken[],
  lines: readonly number[],
  groups: readonly LineSelectionGroup[],
): string {
  const source = tokens.length ? tokens : tokensFromLines(lines);
  const parts: string[] = [];
  for (const token of source) {
    if (token.kind !== "group") {
      parts.push(...persistedTokenText(token));
      continue;
    }
    const group =
      groups.find((candidate) => candidate.index === token.group) ??
      groups.find(
        (candidate) =>
          candidate.name.trim().toLocaleLowerCase() === token.name.trim().toLocaleLowerCase(),
      );
    if (!group) {
      continue;
    }
    for (const fragment of tokensFromLines(group.indices)) {
      parts.push(...persistedTokenText(fragment));
    }
  }
  return parts.join(",");
}

export type SessionCommitOptions = HistoryRecordOptions & {
  /** Selection mapped to the committed chart, installed with the history entry. */
  afterSelection?: SelectionState;
  /** Internal note deltas supplied by the transaction planner for render caches. */
  noteChangeHints?: readonly NoteChangeHint[];
  /**
   * Internal placement delta the caller already knows.
   *
   * Supplying it skips the whole-chart object-id walk that derives placement
   * statistics, which matters when keys are placed rapidly on a large chart.
   */
  placement?: PlacementStats;
};

/** One note addressed by the line it lives on. */
export interface SelectedNoteEntry {
  lineIndex: number;
  index: number;
  note: JudgeLineNote;
}

/** One clipped event together with the track it came from. */
export interface ClippedEvent {
  type: string;
  event: JudgeLineEvent;
}

/** A range of editing time shown on the timeline's activity strip. */
export interface RecentEdit {
  entryId: number;
  affectedCount: number;
  start: number;
  end: number;
  label: string;
}

/** Process-unique monotonic counter for distinguishing mounted editor sessions. */
let nextSessionSequence = 1;

/** Mutable editing state for one open chart, including history and selections. */
export class EditorSession extends EventTarget {
  /** Stable per-instance identity used to bind AI activity records and previews to one open chart. */
  readonly sessionId = `session-${nextSessionSequence++}`;
  history: History;
  lineIndex: number;
  selection: Set<number>;
  /** Bumped by pointer selection gestures so pane routing runs even when the set is unchanged. */
  selectionRevision: number;
  /** Bumped on every session publication so retained selection projections can skip deep walks. */
  selectionProjectionRevision: number;
  /** The most recent rectangle selection's target, including a one-item result. */
  marqueeSelection: "notes" | "events" | null;
  /** Whether the active object selection came from a single click or a multi-select gesture. */
  selectionMode: SelectionMode;
  clipboard: JudgeLineNote[];
  clipboardNoteLines: number[];
  eventSelection: Set<string>;
  /** Event most recently added by a freehand, marquee, or click selection. */
  eventSelectionAnchor: EventSelectionAnchor | null;
  eventClipboard: ClippedEvent[];
  eventClipboardLines: number[];
  /** Source layer of each clipped event; empty for older clipboard entries. */
  eventClipboardLayers: number[];
  /** Paste each clipped event back onto its source layer instead of the active one. */
  eventClipboardPreserveLayers: boolean;
  /** Whether clipboard paste keeps source line/layer offsets instead of one target. */
  clipboardRelativePlacement: boolean;
  eventLayer: number;
  focus: EditorFocus;
  multiLineEnabled: boolean;
  multiLineMode: MultiLineMode;
  multiLineMerge: boolean;
  multiLineIndices: number[];
  /** The authored expression behind `multiLineIndices`, in written order. */
  multiLineTokens: LineSelectionToken[];
  /** Optional subset of `chart.blockAreaList` indices shown in multi-line noise mode. */
  multiLineNoiseIndices: number[];
  /** Authored `#` noise expression tokens matching `multiLineNoiseIndices`. */
  multiLineNoiseTokens: MultiLineNoiseToken[];
  /** Selected active intervals and transform events inside the noise timeline. */
  noiseSelection: Set<string>;
  /** Shared line list the J switch restores after a single-line pause. */
  multiLineRestore: number[];
  /** Authored expression restored together with `multiLineRestore`. */
  multiLineRestoreTokens: LineSelectionToken[];
  private targetLineIndicesCache: number[] | null;
  private targetLineIndicesCacheSource: number[] | null;
  private targetLineIndicesCacheLine: number;
  private targetLineIndicesCacheMulti: boolean;
  /** Folder membership for the current chart revision. */
  private lineGroupCache: {
    chart: Chart;
    revision: number;
    groups: LineSelectionGroup[];
  } | null;
  multiLineSelection: Map<number, Set<number>>;
  multiEventSelection: Map<number, Set<string>>;
  multiSelectionIntent: unknown;
  /** Local placement totals since this editor session was created. */
  localPlacementStats: PlacementStats;
  editSeconds: number;
  recentEdits: RecentEdit[];
  /** Beat span of the latest commit or history move, used by undo jump. */
  lastEditBeatRange: HistoryBeatRange | null;
  /** Beat span of the most recent paste, for the overview strip marker. */
  lastPasteBeatRange: HistoryBeatRange | null;
  readonly readOnly: boolean;
  /** Paged document backing this session, when the source was streamed. */
  readonly chartDocument?: ChartDocument;
  /** The active room role can make an otherwise writable document read-only. */
  collaborationReadOnly = false;
  /** Large streamed charts stay read-only until their semantic fingerprint is ready. */
  get fingerprintReady(): boolean {
    return this.chartDocument?.fingerprintReady ?? true;
  }
  /** Whether local user actions may change the chart. */
  get editable(): boolean {
    return !this.readOnly && !this.collaborationReadOnly && this.fingerprintReady;
  }
  /** Remote entries are applied through the room and must not be undone locally. */
  collaborationActive = false;
  /** Stable member id attached to local history entries while a room is active. */
  collaborationActorId = "";
  private mutationGate: SessionMutationGate | null = null;
  private fingerprintWarm?: Promise<string>;
  private selectionNotificationDepth = 0;
  private pendingSelectionNotification = false;
  /** Judge-line slots changed by the last document publication. */
  lastChangedLineIndexes: readonly number[] = [];
  /** Note-level deltas from the last document publication, when known. */
  lastNoteChangeHints: readonly NoteChangeHint[] = [];

  /** Return the line slots whose object identity changed between two snapshots. */
  private changedLineIndexes(
    before: Chart,
    next: Chart,
    hint?: readonly number[],
  ): readonly number[] {
    if (hint) {
      return Object.freeze([...hint]);
    }
    const beforeLines = before.judgeLineList ?? [];
    const nextLines = next.judgeLineList ?? [];
    const changed: number[] = [];
    const count = Math.max(beforeLines.length, nextLines.length);
    for (let index = 0; index < count; index += 1) {
      if (beforeLines[index] !== nextLines[index]) {
        changed.push(index);
      }
    }
    return Object.freeze(changed);
  }
  /** Placement contribution attached to each retained history entry. */
  private readonly placementStatsByHistoryId = new Map<number, PlacementStats>();

  /** Runtime editing switches kept with this editor session; unset values use caller defaults. */
  declare cutDensity: number;
  declare division: number;
  declare eventWheelSteps: Record<string, number>;
  declare shaderAutoAlign?: boolean;
  declare liveBeatEdit?: boolean;
  declare liveEventEdit?: boolean;
  /** Whether a note inspector control currently owns an uncommitted draft. */
  declare noteDraftActive?: boolean;
  declare visibleTimeUnit?: string;

  /** Creates a session over a normalized chart, optionally read-only. */
  constructor(chart: Chart = createChart(), readOnly = false, chartDocument?: ChartDocument) {
    super();
    this.readOnly = readOnly;
    this.chartDocument = chartDocument;
    this.history = new History(
      chartDocument ? chart : normalizeChartObjectIds(chart),
      150,
      chartDocument,
    );
    const persisted = persistedLineSelection(chart);
    this.lineIndex = persisted.lines[0] ?? 0;
    this.selection = new Set();
    this.selectionRevision = 0;
    this.selectionProjectionRevision = 0;
    this.marqueeSelection = null;
    this.selectionMode = "none";
    this.clipboard = [];
    this.clipboardNoteLines = [];
    this.eventSelection = new Set();
    this.eventSelectionAnchor = null;
    this.eventClipboard = [];
    this.eventClipboardLines = [];
    this.eventClipboardLayers = [];
    this.eventClipboardPreserveLayers = false;
    this.clipboardRelativePlacement = true;
    this.eventLayer = 0;
    this.focus = "notes";
    this.multiLineEnabled = false;
    this.multiLineMode = "notes";
    this.multiLineMerge = true;
    this.multiLineIndices = [];
    this.multiLineTokens = [];
    this.multiLineNoiseIndices = [];
    this.multiLineNoiseTokens = [];
    this.noiseSelection = new Set();
    this.multiLineRestore = persisted.lines;
    this.multiLineRestoreTokens = persisted.tokens;
    this.targetLineIndicesCache = null;
    this.targetLineIndicesCacheSource = null;
    this.targetLineIndicesCacheLine = -1;
    this.targetLineIndicesCacheMulti = false;
    this.lineGroupCache = null;
    this.multiLineSelection = new Map();
    this.multiEventSelection = new Map();
    this.multiSelectionIntent = null;
    this.localPlacementStats = { notes: 0, events: 0 };
    this.editSeconds = 0;
    this.recentEdits = [];
    this.lastEditBeatRange = null;
    this.lastPasteBeatRange = null;
  }

  /** Create a session over a paged document facade. */
  static fromDocument(chartDocument: ChartDocument, readOnly = false): EditorSession {
    return new EditorSession(chartDocument.chart, readOnly, chartDocument);
  }

  /** The committed chart held by history. */
  get chart(): Chart {
    return this.history.document;
  }
  /**
   * Monotonic content revision for renderers.
   *
   * Both counters only grow, so their sum changes for every history commit and
   * for every paged line materialization, even though a paged chart keeps one
   * facade object.
   */
  get contentRevision(): number {
    return this.history.contentRevision + (this.chartDocument?.contentRevision ?? 0);
  }
  /** Expose the immutable history read model to editor-owned surfaces. */
  historyEntries(): HistoryEntries {
    return this.history.entries();
  }
  /** Metadata for one retained or discarded history entry. */
  historyEntry(id: number): HistoryEntryDetail | null {
    return this.history.entry(id);
  }
  /** The active judge line, or undefined for an empty chart. */
  get line(): JudgeLine | undefined {
    return this.chart.judgeLineList?.[this.lineIndex];
  }
  /** Notes on the active judge line. */
  get notes(): JudgeLineNote[] {
    return this.line?.notes ?? [];
  }
  /** True when multi-line editing is active for notes/events (>=2 lines) or noise. */
  get multiLineActive(): boolean {
    if (!this.multiLineEnabled) {
      return false;
    }
    if (this.multiLineMode === "noise") {
      return true;
    }
    return this.multiLineIndices.length >= 2;
  }
  /** True when multi-line editing is currently displaying the native noise-area canvas. */
  get isMultiLineNoise(): boolean {
    return this.multiLineEnabled && this.multiLineMode === "noise";
  }
  /** The note field's presentation, which needs two selected lines to be multi. */
  get notesMode(): NoteTimelineMode {
    if (!this.multiLineActive || this.multiLineMode !== "notes") {
      return "single";
    }
    return this.multiLineMerge ? "multi_merged" : "multi";
  }
  /** The event field's presentation. Only one field can be multi at a time. */
  get eventsMode(): EventTimelineMode {
    return this.multiLineActive && this.multiLineMode === "events" ? "multi" : "single";
  }
  /** The native noise-area timeline mode: multi-area, single selected area, or inactive. */
  get noiseMode(): NoiseTimelineMode {
    if (this.isMultiLineNoise) {
      return "multi";
    }
    if (!this.multiLineActive && getSelectedBlockArea(this.chart) !== null) {
      return "single";
    }
    return "none";
  }
  /** Ordered `chart.blockAreaList` indices currently displayed in the noise timeline. */
  get targetNoiseIndices(): number[] {
    const count = this.chart.blockAreaList?.length ?? 0;
    if (count <= 0) {
      return [];
    }
    if (this.isMultiLineNoise) {
      if (this.multiLineNoiseIndices.length > 0) {
        const filtered: number[] = [];
        const seen = new Set<number>();
        for (const index of this.multiLineNoiseIndices) {
          if (Number.isInteger(index) && index >= 0 && index < count && !seen.has(index)) {
            seen.add(index);
            filtered.push(index);
          }
        }
        if (filtered.length > 0) {
          return filtered;
        }
      }
      // Do not flood the timeline with every noise area when none are explicitly
      // selected; show only the active single-selected area, or leave empty.
      const selected = getSelectedBlockArea(this.chart);
      return selected ? [selected.index] : [];
    }
    if (this.noiseMode === "single") {
      const selected = getSelectedBlockArea(this.chart);
      return selected ? [selected.index] : [];
    }
    return [];
  }
  /** The active line, or every selected line while multi-line is active. */
  get targetLineIndices(): number[] {
    const multi = this.multiLineActive;
    if (
      this.targetLineIndicesCache &&
      this.targetLineIndicesCacheMulti === multi &&
      this.targetLineIndicesCacheLine === this.lineIndex &&
      (!multi || this.targetLineIndicesCacheSource === this.multiLineIndices)
    ) {
      return this.targetLineIndicesCache;
    }
    this.targetLineIndicesCacheMulti = multi;
    this.targetLineIndicesCacheLine = this.lineIndex;
    this.targetLineIndicesCacheSource = multi ? this.multiLineIndices : null;
    this.targetLineIndicesCache = multi ? [...this.multiLineIndices] : [this.lineIndex];
    return this.targetLineIndicesCache;
  }
  /** Existing judge lines addressed by `targetLineIndices`. */
  get targetLines(): JudgeLine[] {
    return this.targetLineIndices
      .map((index) => this.chart.judgeLineList?.[index])
      .filter((line): line is JudgeLine => Boolean(line));
  }
  /** True when `index` is one of the multi-line target lines. */
  isTargetLine(index: number): boolean {
    return this.multiLineActive && this.multiLineIndices.includes(index);
  }
  /** Build folder descriptors only when the expression names a folder. */
  private lineGroupsFor(tokens: readonly LineSelectionToken[]): LineSelectionGroup[] {
    if (!tokens.some((token) => token.kind === "group")) {
      return [];
    }
    const cached = this.lineGroupCache;
    if (cached && cached.chart === this.chart && cached.revision === this.contentRevision) {
      return cached.groups;
    }
    const groups = lineSelectionGroups(this.chart);
    this.lineGroupCache = { chart: this.chart, revision: this.contentRevision, groups };
    return groups;
  }
  /**
   * Replaces the shared line list; two or more lines enable multi-line
   * rendering. `tokens` carries the authored expression when the caller has
   * one; otherwise the indices become a compact numeric expression. Written
   * order is preserved, and an empty result falls back to the current line
   * while one exists.
   */
  setMultiLineSelection(
    indices: readonly number[],
    options: { persist?: boolean; tokens?: readonly LineSelectionToken[] } = {},
  ): void {
    const length = this.chart.judgeLineList?.length ?? 0;
    const available = Array.from({ length }, (unused, index) => index);
    const requested = options.tokens ?? tokensFromLines(indices);
    const groups = this.lineGroupsFor(requested);
    const normalized = normalizeLineSelection(requested, available, groups);
    const lines =
      normalized.lines.length || !length
        ? normalized.lines
        : [Math.max(0, Math.min(this.lineIndex, length - 1))];
    const tokens = lines === normalized.lines ? normalized.tokens : tokensFromLines(lines);
    this.multiLineTokens = tokens;
    this.multiLineIndices = lines;
    if (this.multiLineMode !== "noise") {
      this.multiLineEnabled = lines.length > 1;
    }
    if (options.persist !== false) {
      this.persistMultiLineSelection(tokens, lines, groups);
    }
    this.notify();
  }

  /** Persist the current multi-line line expression as chart metadata. */
  private persistMultiLineSelection(
    tokens: readonly LineSelectionToken[],
    lines: readonly number[],
    groups: readonly LineSelectionGroup[],
  ): void {
    const expression = formatPersistedMultiLineIndices(tokens, lines, groups);
    if (this.chart.multiLineString === expression) {
      return;
    }
    this.commitChart(
      t("editor.session.selectionChanged"),
      { ...this.chart, multiLineString: expression },
      this.selectionState(),
      {},
      { normalized: true },
    );
  }
  /** Enables or hides multi-line editing without discarding its line list. */
  setMultiLineEnabled(enabled = true, mode: MultiLineMode = this.multiLineMode): void {
    const nextMode = normalizeMultiLineMode(mode);
    this.multiLineEnabled = Boolean(enabled);
    this.multiLineMode = nextMode;
    if (!this.multiLineEnabled || nextMode !== "noise") {
      this.noiseSelection.clear();
      clearBlockAreaSelection();
    }
    if (this.multiLineEnabled && this.multiLineMode !== "noise" && !this.multiLineIndices.length) {
      this.multiLineIndices = [this.lineIndex];
      this.multiLineTokens = tokensFromLines(this.multiLineIndices);
    }
    // Disabling hides multi-line editing but keeps its line list and selections.
    this.normalizeMultiLine();
    if (this.isMultiLineNoise) {
      this.focus = "events";
    }
    this.notify();
  }
  /** Switches whether multi-line notes share one merged field. */
  setMultiLineMerge(enabled: unknown): void {
    const next = Boolean(enabled);
    if (this.multiLineMerge === next) {
      return;
    }
    this.multiLineMerge = next;
    this.notify();
  }
  /** Selects whether multi-line editing targets notes, judge-line events, or noise areas. */
  setMultiLineMode(mode: MultiLineMode): void {
    const nextMode = normalizeMultiLineMode(mode);
    this.multiLineMode = nextMode;
    if (nextMode !== "noise") {
      this.noiseSelection.clear();
      clearBlockAreaSelection();
    }
    this.normalizeMultiLine();
    // Multi-line editing shows one field at a time, so the visible field is the
    // one being edited. Focus follows it; otherwise the inspector keeps routing
    // the hidden field's selection (and keyboard commands act on that field).
    if (this.multiLineActive) {
      this.focus = multiLineTimelineArea(this.multiLineMode);
    }
    this.notify();
  }
  /**
   * Updates the optional `#` noise-area filter used by multi-line noise mode.
   *
   * An empty list removes the filter; the timeline then falls back to the
   * currently selected noise area, or shows no panels when none is selected.
   * Passing `enable: true` immediately enters multi-line noise editing.
   */
  setMultiLineNoiseIndices(
    indices: readonly number[],
    options: { tokens?: readonly MultiLineNoiseToken[]; enable?: boolean } = {},
  ): void {
    const count = this.chart.blockAreaList?.length ?? 0;
    const next: number[] = [];
    const seen = new Set<number>();
    for (const index of indices) {
      if (Number.isInteger(index) && index >= 0 && index < count && !seen.has(index)) {
        seen.add(index);
        next.push(index);
      }
    }
    this.multiLineNoiseIndices = next;
    this.multiLineNoiseTokens = options.tokens ? options.tokens.map((token) => ({ ...token })) : [];
    if (options.enable === true) {
      this.multiLineEnabled = true;
      this.multiLineMode = "noise";
      this.focus = "events";
    }
    this.notify();
  }
  /**
   * Focus one native noise area in the event timeline.
   *
   * By default this enters the single-area 6-track timeline while preserving
   * `multiLineIndices`; pass `multiLine: true` to stay in multi-line noise mode.
   */
  openNoiseTimeline(target: string | number, options: { multiLine?: boolean } = {}): boolean {
    const index = resolveBlockAreaIndex(this.chart, target);
    const area = index >= 0 ? this.chart.blockAreaList?.[index] : undefined;
    if (index < 0 || !area) {
      return false;
    }
    this.selection.clear();
    this.eventSelection.clear();
    this.noiseSelection.clear();
    this.focus = "events";
    if (options.multiLine === true) {
      this.multiLineEnabled = true;
      this.multiLineMode = "noise";
    } else {
      this.multiLineEnabled = false;
    }
    selectBlockArea(blockAreaSelectionKey(area, index));
    this.notify();
    return true;
  }
  /**
   * Drops invalid lines, keeps the written order, and disables multi-line
   * below two lines (except in `"noise"` mode, which operates on `blockAreaList`).
   * A direct `multiLineIndices` assignment is rebuilt into tokens here so the
   * expression never disagrees with the resolved set.
   */
  normalizeMultiLine(): void {
    const length = this.chart.judgeLineList?.length ?? 0;
    const available = Array.from({ length }, (unused, index) => index);
    const groups = this.lineGroupsFor(this.multiLineTokens);
    const normalized = normalizeLineSelection(this.multiLineTokens, available, groups);
    if (sameLineOrder(normalized.lines, this.multiLineIndices)) {
      this.multiLineTokens = normalized.tokens;
    } else {
      const lines = this.multiLineIndices.filter(
        (index) => Number.isInteger(index) && index >= 0 && index < length,
      );
      this.multiLineTokens = tokensFromLines(lines);
      this.multiLineIndices = resolveLineSelection(this.multiLineTokens, available, groups);
    }
    if (
      this.multiLineEnabled &&
      this.multiLineMode !== "noise" &&
      !this.multiLineIndices.length &&
      length
    ) {
      this.multiLineIndices = [Math.max(0, Math.min(this.lineIndex, length - 1))];
      this.multiLineTokens = tokensFromLines(this.multiLineIndices);
    }
    if (this.multiLineMode !== "noise" && this.multiLineIndices.length < 2) {
      this.multiLineEnabled = false;
    }
    const areaCount = this.chart.blockAreaList?.length ?? 0;
    const availableNoise = Array.from({ length: areaCount }, (unused, index) => index);
    const validNoise: number[] = [];
    const seenNoise = new Set<number>();
    for (const index of this.multiLineNoiseIndices) {
      if (Number.isInteger(index) && index >= 0 && index < areaCount && !seenNoise.has(index)) {
        seenNoise.add(index);
        validNoise.push(index);
      }
    }
    this.multiLineNoiseIndices = validNoise;
    if (validNoise.length === 0) {
      this.multiLineNoiseTokens = [];
    } else {
      const normalizedNoise = normalizeNoiseSelection(this.multiLineNoiseTokens, availableNoise);
      this.multiLineNoiseTokens = sameLineOrder(normalizedNoise.noiseIndices, validNoise)
        ? normalizedNoise.tokens
        : tokensFromNoiseIndices(validNoise);
    }
  }
  /** Adds one line to the end of the expression and enables the mode. */
  addMultiLine(index = this.lineIndex): void {
    if (!Number.isInteger(index)) {
      return;
    }
    const length = this.chart.judgeLineList?.length ?? 0;
    const available = Array.from({ length }, (unused, value) => value);
    const groups = this.lineGroupsFor(this.multiLineTokens);
    const base = tokensForSelection(this.multiLineTokens, this.multiLineIndices, available, groups);
    const tokens = addLineSelection(base, [index], available, groups);
    this.setMultiLineSelection(resolveLineSelection(tokens, available, groups), { tokens });
  }
  /** Removes one line in place, keeping at least the active line selected. */
  removeMultiLine(index = this.lineIndex): void {
    const length = this.chart.judgeLineList?.length ?? 0;
    const available = Array.from({ length }, (unused, value) => value);
    const groups = this.lineGroupsFor(this.multiLineTokens);
    const base = tokensForSelection(this.multiLineTokens, this.multiLineIndices, available, groups);
    const tokens = subtractLineSelection(base, [index], available, groups);
    this.setMultiLineSelection(resolveLineSelection(tokens, available, groups), { tokens });
  }
  /** Resets the selection to the active line and disables multi-line. */
  clearMultiLines(): void {
    const length = this.chart.judgeLineList?.length ?? 0;
    const lines = length ? [Math.max(0, Math.min(this.lineIndex, length - 1))] : [];
    this.setMultiLineSelection(lines, { persist: false, tokens: tokensFromLines(lines) });
    this.multiLineEnabled = false;
    this.notify();
  }
  /** Adds the line when absent, otherwise removes it. */
  toggleMultiLine(index = this.lineIndex): void {
    this.isTargetLine(index) ? this.removeMultiLine(index) : this.addMultiLine(index);
  }
  /** Adds the next unselected line, wrapping around the chart. */
  addNextMultiLine(): void {
    if (!this.multiLineIndices.length) {
      return this.addMultiLine(this.lineIndex);
    }
    const length = this.chart.judgeLineList?.length ?? 0;
    if (!length || this.multiLineIndices.length >= length) {
      return;
    }
    const selected = new Set(this.multiLineIndices);
    for (let offset = 1; offset <= length; offset++) {
      const next = (Math.max(...this.multiLineIndices) + offset) % length;
      if (!selected.has(next)) {
        return this.addMultiLine(next);
      }
    }
  }
  /** Adds the previous unselected line, wrapping around the chart. */
  addPreviousMultiLine(): void {
    if (!this.multiLineIndices.length) {
      return this.addMultiLine(this.lineIndex);
    }
    const length = this.chart.judgeLineList?.length ?? 0;
    if (!length || this.multiLineIndices.length >= length) {
      return;
    }
    const selected = new Set(this.multiLineIndices);
    for (let offset = 1; offset <= length; offset++) {
      const previous = (Math.min(...this.multiLineIndices) - offset + length * 2) % length;
      if (!selected.has(previous)) {
        return this.addMultiLine(previous);
      }
    }
  }
  /** Removes the highest selected line index. */
  removeMaximumMultiLine(): void {
    if (this.multiLineIndices.length) {
      this.removeMultiLine(Math.max(...this.multiLineIndices));
    }
  }
  /** Removes the lowest selected line index. */
  removeMinimumMultiLine(): void {
    if (this.multiLineIndices.length) {
      this.removeMultiLine(Math.min(...this.multiLineIndices));
    }
  }
  /** Warm and return the structural fingerprint in yielding slices after installation. */
  warmFingerprint(): Promise<string> {
    this.fingerprintWarm ??= warmChartFingerprintAsync(this.history.document);
    return this.fingerprintWarm;
  }

  /** Dispatches the session's change event with the smallest useful publication kind. */
  notify(kind: SessionChangeKind = "document"): void {
    this.selectionProjectionRevision += 1;
    const event = new CustomEvent("change", { detail: { kind } });
    const probe = (
      globalThis as typeof globalThis & {
        __reduxSessionNotifyTimingProbe?: (sample: { durationMs: number }) => void;
      }
    ).__reduxSessionNotifyTimingProbe;
    if (!probe) {
      this.dispatchEvent(event);
      return;
    }
    const started = performance.now();
    this.dispatchEvent(event);
    probe({ durationMs: performance.now() - started });
  }

  /** Begin coalescing selection-only notifications during a pointer gesture. */
  beginSelectionNotificationBatch(): void {
    this.selectionNotificationDepth += 1;
  }

  /** End a selection notification batch and publish its final state once. */
  endSelectionNotificationBatch(): void {
    if (this.selectionNotificationDepth === 0) {
      return;
    }
    this.selectionNotificationDepth -= 1;
    if (this.selectionNotificationDepth === 0 && this.pendingSelectionNotification) {
      this.pendingSelectionNotification = false;
      this.notify("selection");
    }
  }

  /** Publish a selection-only change immediately or at the end of its gesture batch. */
  notifySelection(): void {
    if (this.selectionNotificationDepth > 0) {
      this.pendingSelectionNotification = true;
      return;
    }
    this.notify("selection");
  }

  /** Installs the gate that serializes UI and history mutations. */
  setMutationGate(gate: SessionMutationGate | null): void {
    this.mutationGate = gate;
  }

  /** Serialize a history-derived mutation with other document changes. */
  runHistoryMutation<T>(operation: () => T): T {
    return this.mutationGate?.run("history", operation) ?? operation();
  }

  /** Captures the current selection and mode for history. */
  selectionState(): SelectionState {
    return selectionState(this);
  }

  /** Record a UI-only selection transition without changing chart data. */
  recordSelection(
    label = t("editor.session.selectionChanged"),
    beforeSelection: SelectionState = this.selectionState(),
    notify = true,
  ): boolean {
    /** Records the selection transition and optionally notifies listeners. */
    const operation = () => {
      const changed = this.history.recordSelection(label, beforeSelection, this.selectionState());
      if (notify) {
        this.notifySelection();
      }
      return changed;
    };
    return this.mutationGate?.run("ui", operation) ?? operation();
  }

  /** Apply one editor-level chart change, including session and UI bookkeeping. */
  commitChart(
    label: string,
    chart: Chart,
    beforeSelection: SelectionState = this.selectionState(),
    metadata: HistoryEntryMetadata = {},
    options: SessionCommitOptions = {},
  ): boolean {
    return (
      this.mutationGate?.run("ui", () =>
        this.commitChartInternal(label, chart, beforeSelection, metadata, options),
      ) ?? this.commitChartInternal(label, chart, beforeSelection, metadata, options)
    );
  }

  /**
   * Commit a chart whose judge-line structure may have changed.
   *
   * Line indices are positional, so deleting or reordering a line can leave
   * the active line and multi-line selection pointing at different objects
   * even when their numeric values still look valid. Stable line ids remap the
   * selection first; a replacement at the active index clears selections that
   * belonged to the line which left the chart.
   */
  commitLineChart(
    label: string,
    chart: Chart,
    index = this.lineIndex,
    options: SessionCommitOptions = {},
  ): boolean {
    const beforeSelection = this.selectionState();
    const sourceLine = this.chart.judgeLineList?.[this.lineIndex];
    const nextLines = chart.judgeLineList ?? [];
    const nextIndex = Math.max(0, Math.min(index, nextLines.length - 1));
    const targetLine = nextLines[nextIndex];
    const sameLine =
      sourceLine === targetLine ||
      (typeof sourceLine?.id === "string" &&
        sourceLine.id !== "" &&
        sourceLine.id === targetLine?.id);
    const replacement = !sameLine;
    const afterSelection = remapSelection(this.chart, chart, beforeSelection);
    afterSelection.lineIndex = nextIndex;
    if (replacement) {
      afterSelection.selection = [];
      afterSelection.eventSelection = [];
      this.selection.clear();
      this.eventSelection.clear();
    }
    this.lineIndex = nextIndex;
    return this.commitChart(
      label,
      chart,
      beforeSelection,
      {},
      {
        ...options,
        afterSelection,
      },
    );
  }

  /** Applies an authoritative room transaction despite the local read-only gate. */
  commitRemoteChart(
    label: string,
    chart: Chart,
    origin: Pick<HistoryEntryOrigin, "clientId" | "requestId" | "undoOf"> & {
      readonly kind?: string;
    } = {},
  ): boolean {
    const metadata: HistoryEntryMetadata = {
      origin: {
        ...origin,
        kind: origin.kind || "collaboration-remote",
        remote: true,
      },
    };
    const operation = (): boolean => {
      const beforeSelection = this.selectionState();
      const afterSelection = remapSelection(this.chart, chart, beforeSelection);
      return this.commitChartInternal(
        label,
        chart,
        beforeSelection,
        metadata,
        { afterSelection },
        true,
      );
    };
    return this.mutationGate?.run("ui", operation) ?? operation();
  }

  /** Apply the room role; viewers cannot commit, and remote entries stay protected. */
  setCollaborationAccess(active: boolean, readOnly: boolean): void {
    this.collaborationActive = active;
    this.collaborationReadOnly = readOnly;
    if (!active) {
      this.collaborationActorId = "";
    }
    this.notify();
  }

  /** Set the member id stamped on local room transactions. */
  setCollaborationActor(actorId: string): void {
    this.collaborationActorId = actorId;
  }

  /** Runs commit hooks and policy checks, then records the chart change. */
  private commitChartInternal(
    label: string,
    chart: Chart,
    beforeSelection: SelectionState,
    metadata: HistoryEntryMetadata,
    options: SessionCommitOptions,
    remote = false,
  ): boolean {
    if (!this.editable && !remote) {
      this.notify();
      return false;
    }
    const historyMetadata =
      !remote && this.collaborationActive && this.collaborationActorId
        ? {
            ...metadata,
            origin: metadata.origin
              ? {
                  ...metadata.origin,
                  clientId: metadata.origin.clientId ?? this.collaborationActorId,
                  requestId: metadata.origin.requestId ?? collaborationRequestId(),
                }
              : {
                  kind: "collaboration-local",
                  clientId: this.collaborationActorId,
                  requestId: collaborationRequestId(),
                },
          }
        : metadata;
    const beforeHook = extensionRegistry.hasHook("session:before-commit");
    const before = beforeHook
      ? {
          label,
          chart: structuredClone(chart),
          beforeSelection: structuredClone(beforeSelection),
          metadata: structuredClone(historyMetadata),
          cancel: false,
        }
      : { label, chart, beforeSelection, metadata: historyMetadata, cancel: false };
    extensionRegistry.emitHook("session:before-commit", before);
    if (before.cancel) {
      this.notify();
      return false;
    }
    const changedLineIndexes = this.changedLineIndexes(
      this.chart,
      before.chart,
      options.changedLineIndexes,
    );
    try {
      // Only lines this commit replaced can introduce a negative beat. Walking
      // every untouched line would make a one-note CRUD edit scale with the
      // whole chart.
      assertNoNewNegativeBeatRanges(this.chart, before.chart, changedLineIndexes);
    } catch {
      this.notify();
      return false;
    }
    const currentSelection = this.selectionState();
    const lineCountChanged =
      (this.chart.judgeLineList?.length ?? 0) !== (before.chart.judgeLineList?.length ?? 0);
    const sameLineNeedsRemap =
      !lineCountChanged &&
      !options.afterSelection &&
      sameSelection(currentSelection, before.beforeSelection) &&
      selectionAffectedBySameLineEdit(this.chart, before.chart, currentSelection);
    const noiseNeedsRemap =
      !options.afterSelection &&
      sameSelection(currentSelection, before.beforeSelection) &&
      noiseSelectionAffectedByEdit(this.chart, before.chart, currentSelection);
    const remappedSelection =
      lineCountChanged || sameLineNeedsRemap || noiseNeedsRemap
        ? remapSelection(this.chart, before.chart, currentSelection)
        : null;
    const afterSelection = options.afterSelection ?? remappedSelection ?? currentSelection;
    // A transaction has already checked its revisions before entering this
    // boundary. Extension hooks may replace the chart, so only reuse those
    // tokens when no hook can invalidate the planned fingerprint.
    const historyOptions = beforeHook
      ? { ...options, beforeFingerprint: undefined, afterFingerprint: undefined }
      : options;
    // A known placement delta skips capturing every object id on both sides of
    // the commit. A before-commit hook may add objects of its own, so it falls
    // back to the walk; remote commits never add local placement stats.
    const placementHint = remote
      ? { notes: 0, events: 0 }
      : beforeHook
        ? undefined
        : options.placement;
    const previousObjectIds = placementHint
      ? null
      : beforeHook
        ? chartObjectIds(this.chart)
        : changedLineObjectIds(this.chart, changedLineIndexes);
    const beatRange =
      options.beatRange ??
      selectionBeatRange(before.chart, afterSelection) ??
      selectionBeatRange(this.chart, before.beforeSelection);
    const committed = this.history.record(
      before.label,
      before.chart,
      {
        beforeSelection: before.beforeSelection,
        afterSelection,
      },
      before.metadata,
      {
        ...historyOptions,
        preserveRedo: this.collaborationActive || remote ? false : historyOptions.preserveRedo,
        ...(beforeHook ? {} : { changedLineIndexes }),
        normalized: options.normalized && !beforeHook,
        skipValidation: options.skipValidation,
        estimatedBytes: options.estimatedBytes,
        beatRange: beatRange ?? undefined,
      },
    );
    if (committed) {
      this.lastChangedLineIndexes = changedLineIndexes;
      this.lastNoteChangeHints = options.noteChangeHints ?? [];
      this.lastEditBeatRange = beatRange ?? null;
      const placement =
        placementHint ??
        (previousObjectIds
          ? placedObjectsBetween(
              previousObjectIds,
              beforeHook
                ? chartObjectIds(this.chart)
                : changedLineObjectIds(this.chart, changedLineIndexes),
            )
          : { notes: 0, events: 0 });
      if (options.afterSelection) {
        restoreSelection(this, options.afterSelection);
      } else if (remappedSelection) {
        restoreSelection(this, remappedSelection);
      }
      const entry = this.history.undoStack.at(-1);
      if (entry) {
        this.placementStatsByHistoryId.set(entry.id, placement);
        this.localPlacementStats = addPlacementStats(this.localPlacementStats, placement);
      }
      const time = Number.isFinite(this.editSeconds) ? Math.max(0, this.editSeconds) : 0;
      if (entry) {
        this.recentEdits.push({
          entryId: entry.id,
          affectedCount: entry.affectedObjectIds.length,
          start: time,
          end: time,
          label,
        });
      }
      if (this.recentEdits.length > 50) {
        this.recentEdits.shift();
      }
    }
    if (committed && extensionRegistry.hasHook("session:after-commit")) {
      extensionRegistry.emitHook("session:after-commit", {
        label: before.label,
        chart: structuredClone(this.chart),
      });
    }
    if (committed) {
      extensionRegistry.emitEvent("chart:changed", {
        label: before.label,
        chartFingerprint: chartFingerprint(this.chart),
        reason: remote ? "external" : "commit",
      });
    }
    this.notify();
    return committed;
  }

  /** Inserts notes on the active line and selects them. */
  insertNotes(notes: JudgeLineNote[], label = t("editor.session.addNotes")): boolean {
    return this.insertNotesAt(this.lineIndex, notes, label);
  }

  /** Inserts cloned notes on one line, assigns ids, and updates its score. */
  insertNotesAt(
    lineIndex: number,
    notes: JudgeLineNote[],
    label = t("editor.session.addNotes"),
    beforeSelection: SelectionState = this.selectionState(),
  ): boolean {
    const lines = [...(this.chart.judgeLineList ?? [])];
    const existing = lines[lineIndex]?.notes ?? [];
    const first = existing.length;
    if (!lines[lineIndex] || !lineAllowsNotes(lines[lineIndex])) {
      return false;
    }
    const inserted = structuredClone(notes).map((note) => ({
      ...note,
      id: createChartObjectId(),
    }));
    const existingScoring =
      typeof lines[lineIndex].numOfNotes === "number"
        ? lines[lineIndex].numOfNotes
        : countScoringNotes(existing);
    const previousLine = lines[lineIndex];
    const nextNotes = [...existing, ...inserted];
    const nextLine = {
      ...previousLine,
      notes: nextNotes,
      numOfNotes: existingScoring + countScoringNotes(inserted),
    };
    // Placement appends to the same line. Carry the previous digest seeds onto
    // the new objects so the fingerprint reuses unchanged note and event hashes
    // instead of walking a dense line again.
    inheritValueContentFingerprint(previousLine, nextLine);
    inheritValueContentFingerprint(existing, nextNotes);
    markValueContentFingerprintDirty(nextNotes);
    lines[lineIndex] = nextLine;
    const selected = inserted.map((note, offset) => first + offset);
    if (this.multiLineActive && this.multiLineMode === "notes") {
      this.multiLineSelection.clear();
      this.multiLineSelection.set(lineIndex, new Set(selected));
      if (lineIndex === this.lineIndex) {
        this.selection = new Set(selected);
      }
    } else {
      this.selection = new Set(selected);
    }
    const insertedIds = inserted
      .map((note) => note.id)
      .filter((id): id is ChartObjectId => isChartObjectId(id));
    this.commitChart(
      label,
      { ...this.chart, judgeLineList: lines },
      beforeSelection,
      {
        affectedObjectIds: insertedIds,
        macro: {
          kind: "notes.create",
          lineIndex,
          notes: inserted.map((note) => snapshotMacroNote(note)),
        },
      },
      {
        normalized: true,
        placement: { notes: inserted.length, events: 0 },
      },
    );
    return true;
  }

  /** Selected notes with their line and index, across multi-line panels. */
  selectedNoteEntries(): SelectedNoteEntry[] {
    if (this.multiLineActive && this.multiLineMode === "notes") {
      return [...(this.multiLineSelection ?? new Map())].flatMap(([lineIndex, indices]) => {
        const line = this.chart.judgeLineList?.[lineIndex];
        return [...indices]
          .map((index) => ({ lineIndex, index, note: line?.notes?.[index] }))
          .filter((entry): entry is SelectedNoteEntry => Boolean(entry.note));
      });
    }
    return [...this.selection]
      .map((index) => ({ lineIndex: this.lineIndex, index, note: this.notes[index] }))
      .filter((entry): entry is SelectedNoteEntry => Boolean(entry.note));
  }

  /** Deletes selected native noise intervals and transform events in one undo commit. */
  deleteNoiseSelection(label?: string): boolean {
    if (!this.noiseSelection.size) {
      return false;
    }
    const areas = this.chart.blockAreaList;
    if (!Array.isArray(areas) || areas.length === 0) {
      this.noiseSelection.clear();
      this.notify("selection");
      return false;
    }
    const activeToRemove = new Map<number, Set<number>>();
    const eventsToRemove = new Map<number, Map<BlockAreaEventTrackName, Set<number>>>();
    for (const key of this.noiseSelection) {
      const parsed = parseNoiseSelectionKey(key);
      if (!parsed || parsed.areaIndex >= areas.length) {
        continue;
      }
      if (parsed.kind === "active") {
        let indices = activeToRemove.get(parsed.areaIndex);
        if (!indices) {
          indices = new Set();
          activeToRemove.set(parsed.areaIndex, indices);
        }
        indices.add(parsed.intervalIndex);
      } else {
        let byTrack = eventsToRemove.get(parsed.areaIndex);
        if (!byTrack) {
          byTrack = new Map();
          eventsToRemove.set(parsed.areaIndex, byTrack);
        }
        let indices = byTrack.get(parsed.track);
        if (!indices) {
          indices = new Set();
          byTrack.set(parsed.track, indices);
        }
        indices.add(parsed.eventIndex);
      }
    }
    if (activeToRemove.size === 0 && eventsToRemove.size === 0) {
      this.noiseSelection.clear();
      this.notify("selection");
      return false;
    }
    const beforeSelection = this.selectionState();
    let changed = false;
    const affectedIds: ChartObjectId[] = [];
    const nextAreas: BlockArea[] = areas.map((area, areaIndex) => {
      const removeIntervals = activeToRemove.get(areaIndex);
      const removeByTrack = eventsToRemove.get(areaIndex);
      if (!removeIntervals && !removeByTrack) {
        return area;
      }
      let nextArea: BlockArea = { ...area };
      let areaChanged = false;
      if (removeIntervals && Array.isArray(area.activeIntervals)) {
        const remaining = area.activeIntervals.filter((_, index) => !removeIntervals.has(index));
        if (remaining.length !== area.activeIntervals.length) {
          nextArea = { ...nextArea, activeIntervals: remaining };
          areaChanged = true;
        }
      }
      if (removeByTrack) {
        for (const [track, indices] of removeByTrack) {
          const trackEvents = area[track];
          if (!Array.isArray(trackEvents)) {
            continue;
          }
          const remaining: BlockAreaEvent[] = trackEvents.filter((_, index) => !indices.has(index));
          if (remaining.length !== trackEvents.length) {
            nextArea = { ...nextArea, [track]: remaining };
            areaChanged = true;
          }
        }
      }
      if (!areaChanged) {
        return area;
      }
      changed = true;
      if (isChartObjectId(area.id)) {
        affectedIds.push(area.id);
      }
      return nextArea;
    });
    if (!changed) {
      this.noiseSelection.clear();
      this.notify("selection");
      return false;
    }
    this.noiseSelection = new Set();
    return this.commitChart(
      label ?? t("editorPanels.noiseTimeline.undo.deleteItems"),
      { ...this.chart, blockAreaList: nextAreas },
      beforeSelection,
      affectedIds.length ? { affectedObjectIds: affectedIds } : {},
    );
  }

  /** Deletes selected notes from every affected line in one commit. */
  deleteSelection(): void {
    const entries = this.selectedNoteEntries();
    if (!entries.length) {
      return;
    }
    const beforeSelection = this.selectionState();
    const lines = [...(this.chart.judgeLineList ?? [])];
    const selectedByLine = new Map<number, Set<number>>();
    for (const entry of entries) {
      if (!selectedByLine.has(entry.lineIndex)) {
        selectedByLine.set(entry.lineIndex, new Set());
      }
      selectedByLine.get(entry.lineIndex)?.add(entry.index);
    }
    for (const [lineIndex, selected] of selectedByLine) {
      const line = lines[lineIndex];
      if (!line) {
        continue;
      }
      const remaining = (line.notes ?? []).filter((note, noteIndex) => !selected.has(noteIndex));
      const previousScoring =
        typeof line.numOfNotes === "number" ? line.numOfNotes : countScoringNotes(line.notes);
      const removedScoring = [...selected].reduce(
        (count, index) => count + (line.notes?.[index]?.type === 2 ? 0 : 1),
        0,
      );
      lines[lineIndex] = {
        ...line,
        notes: remaining,
        numOfNotes: Math.max(0, previousScoring - removedScoring),
      };
    }
    this.selection = new Set();
    if (this.multiLineActive && this.multiLineMode === "notes") {
      this.multiLineSelection = new Map();
    }
    const deletedIds = entries
      .map((entry) => entry.note.id)
      .filter((id): id is ChartObjectId => isChartObjectId(id));
    const deletePayloads: MacroActionPayload[] = [...selectedByLine.entries()].map(
      ([lineIndex, selected]) => ({
        kind: "notes.delete",
        lineIndex,
        targets: [...selected]
          .sort((left, right) => left - right)
          .flatMap((index) => {
            const note = this.chart.judgeLineList?.[lineIndex]?.notes?.[index];
            return note ? [macroNoteMatcher(note, index)] : [];
          }),
        scope: "selection",
      }),
    );
    const deleteMacro = combineMacroPayloads(deletePayloads);
    this.commitChart(
      t("editor.session.deleteNotes"),
      { ...this.chart, judgeLineList: lines },
      beforeSelection,
      {
        affectedObjectIds: deletedIds,
        ...(deleteMacro ? { macro: deleteMacro } : {}),
      },
      { normalized: true },
    );
  }

  /** Replaces selected notes with transformed copies in one commit. */
  transformSelection(
    label: string,
    change: (note: JudgeLineNote, entry: SelectedNoteEntry) => JudgeLineNote,
  ): void {
    const entries = this.selectedNoteEntries();
    if (!entries.length) {
      return;
    }
    const lines = [...(this.chart.judgeLineList ?? [])];
    const changes = new Map(
      entries.map((entry) => [`${entry.lineIndex}:${entry.index}`, change(entry.note, entry)]),
    );
    for (const lineIndex of new Set(entries.map((entry) => entry.lineIndex))) {
      const line = lines[lineIndex];
      if (!line) {
        continue;
      }
      const notes = (line.notes ?? []).map(
        (note, index) => changes.get(`${lineIndex}:${index}`) ?? note,
      );
      lines[lineIndex] = { ...line, notes, numOfNotes: countScoringNotes(notes) };
    }
    this.commitChart(
      label,
      { ...this.chart, judgeLineList: lines },
      this.selectionState(),
      {},
      {
        normalized: true,
      },
    );
  }

  /** Switches the active line and restores that line's stored selection. */
  selectLine(index: number): void {
    // Re-selecting the active line preserves the objects already picked.
    if (index !== this.lineIndex) {
      this.lineIndex = index;
      this.selection = new Set(
        this.multiLineActive ? (this.multiLineSelection.get(index) ?? []) : [],
      );
      this.eventSelection = new Set(
        this.multiLineActive ? (this.multiEventSelection.get(index) ?? []) : [],
      );
    } else if (this.multiLineActive) {
      // A repeated multi-line selection restores that line's stored members
      // without leaving a stale set from another panel.
      this.selection = new Set(this.multiLineSelection.get(index) ?? []);
      this.eventSelection = new Set(this.multiEventSelection.get(index) ?? []);
    }
    if (this.chartDocument) {
      void this.chartDocument
        .ensureAncestors(index)
        .then(() => this.notify())
        .catch(() => undefined);
    }
    this.normalizeMultiLine();
    this.notify();
  }

  /** Appends a new default judge line and makes it active. */
  addLine(): void {
    const beforeSelection = this.selectionState();
    const createdLine = createLine();
    this.lineIndex = this.chart.judgeLineList?.length ?? 0;
    this.selection.clear();
    this.eventSelection.clear();
    this.commitChart(
      t("editor.session.addLine"),
      {
        ...this.chart,
        judgeLineList: [...(this.chart.judgeLineList ?? []), createdLine],
      },
      beforeSelection,
      {
        ...(isChartObjectId(createdLine.id) ? { affectedObjectIds: [createdLine.id] } : {}),
        macro: { kind: "lines.create", name: createdLine.Name ?? "Untitled" },
      },
    );
  }

  /** Moves one step through history through the mutation gate. */
  travel(direction: "undo" | "redo"): boolean {
    if (!this.editable) {
      this.notify();
      return false;
    }
    if (this.collaborationActive) {
      // A room has no shared redo branch. Undo must compensate the newest
      // transaction this member actually sent, not move a local stack pointer.
      if (direction === "redo") {
        return false;
      }
      return (
        selectiveUndoLatest(this, t("workspace.history.collaborativeUndo")).status === "committed"
      );
    }
    return (
      this.mutationGate?.run("history", () => this.travelInternal(direction)) ??
      this.travelInternal(direction)
    );
  }

  /** Applies one history move and restores or remaps the selection. */
  private travelInternal(direction: "undo" | "redo"): boolean {
    const command = (direction === "undo" ? this.history.undoStack : this.history.redoStack).at(-1);
    if (!command) {
      return false;
    }
    // A room's authoritative entries belong to their author; undoing one
    // locally is refused because the room applies compensation entries.
    if (
      direction === "undo" &&
      this.collaborationActive &&
      (command.origin?.kind === "collaboration-remote" || command.origin?.remote === true)
    ) {
      return false;
    }
    const current = this.selectionState();
    const source = this.chart;
    // A paged document mutates its facade in place, so keep the line references
    // from before the move; comparing the facade itself would report no changes.
    const sourceLines = [...(source.judgeLineList ?? [])];
    const from = direction === "undo" ? command.afterSelection : command.beforeSelection;
    const to = direction === "undo" ? command.beforeSelection : command.afterSelection;
    if (!this.history[direction]()) {
      return false;
    }
    this.lastChangedLineIndexes = this.changedLineIndexes(
      { ...source, judgeLineList: sourceLines },
      this.chart,
    );
    this.lastNoteChangeHints = [];
    const placement = this.placementStatsByHistoryId.get(command.id) ?? { notes: 0, events: 0 };
    this.localPlacementStats = addPlacementStats(
      this.localPlacementStats,
      direction === "undo" ? { notes: -placement.notes, events: -placement.events } : placement,
    );
    restoreSelection(
      this,
      sameSelection(current, from) && to ? to : remapSelection(source, this.chart, current),
    );
    this.lastEditBeatRange = command.beatRange ?? null;
    this.notify();
    extensionRegistry.emitEvent("chart:changed", {
      label: command.label,
      chartFingerprint: chartFingerprint(this.chart),
      reason: direction,
    });
    return true;
  }

  /** Revert active transaction side effects before closing this document. */
  revertSideEffects(): void {
    this.history.revertSideEffects();
  }

  /** Moves through history to make the selected entry's after-state current. */
  jumpToHistory(id: number): boolean {
    if (!Number.isInteger(id)) {
      return false;
    }
    if (this.collaborationActive) {
      // A room entry is a transaction, not a stack position. Reverting it is a
      // compensation; forward redo has no shared branch.
      return (
        selectiveUndo(this, id, t("workspace.history.collaborativeUndo")).status === "committed"
      );
    }
    if (this.history.undoStack.some((command) => command.id === id)) {
      while (this.history.undoStack.at(-1)?.id !== id) {
        if (!this.travel("undo")) {
          return false;
        }
      }
      return true;
    }
    if (this.history.redoStack.some((command) => command.id === id)) {
      while (this.history.redoStack.at(-1)?.id !== id) {
        if (!this.travel("redo")) {
          return false;
        }
      }
      return this.travel("redo");
    }
    return false;
  }
}
