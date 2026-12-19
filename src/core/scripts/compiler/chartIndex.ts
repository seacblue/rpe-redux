/** Core script compiler module.
 * On-demand incremental entity index for detached script execution.
 *
 * Replaces O(N^2) full-chart scans inside script loops with O(1) id lookups
 * across judge lines, notes, and every event layer (0..N and extended), while
 * deriving relational properties (`lineId`, `lineIndex`, `eventType`, `layer`,
 * `parentId`, `line.notes`, `line.events`) directly from the live detached chart.
 */

import {
  EVENT_TYPES,
  EXTENDED_TYPES,
  lineParentIndex,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type LineEventLayer,
} from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import { isUnsafePropertyKey } from "./astGuards.ts";
import type { ChartObjectName } from "./types.ts";

/** Indexed judge-line record with its current 0-based position in `judgeLineList`. */
export interface IndexedLine {
  readonly id: ChartObjectId;
  readonly index: number;
  readonly line: JudgeLine;
}

/** Indexed note record with its owning judge-line handle and position. */
export interface IndexedNote {
  readonly id: ChartObjectId;
  readonly lineId: ChartObjectId | undefined;
  readonly lineIndex: number;
  readonly index: number;
  readonly note: JudgeLineNote;
}

/** Indexed event record spanning normal layers (`0..N`) and extended (`-1`). */
export interface IndexedEvent {
  readonly id: ChartObjectId;
  readonly lineId: ChartObjectId | undefined;
  readonly lineIndex: number;
  readonly eventType: string;
  /** Normal event layer index (`0..3+`), or `-1` for `line.extended`. */
  readonly layer: number;
  readonly index: number;
  readonly event: JudgeLineEvent;
}

const ALL_LAYER_EVENT_TYPES: readonly string[] = Object.freeze([...EVENT_TYPES, ...EXTENDED_TYPES]);

/** Fast id-to-record index over one detached chart owned by the script runtime. */
export class ChartEntityIndex {
  private chart: Chart;
  private linesById = new Map<ChartObjectId, IndexedLine>();
  private notesById = new Map<ChartObjectId, IndexedNote>();
  private eventsById = new Map<ChartObjectId, IndexedEvent>();
  private lineIdsList: ChartObjectId[] = [];
  private noteIdsList: ChartObjectId[] = [];
  private eventIdsList: ChartObjectId[] = [];
  private lineNoteIds = new Map<ChartObjectId, ChartObjectId[]>();
  private lineEventIds = new Map<ChartObjectId, ChartObjectId[]>();
  private allUsedIds = new Set<ChartObjectId>();

  constructor(chart: Chart) {
    this.chart = chart;
    this.rebuild(chart);
  }

  /** Rebuild all lookup tables in a single linear pass over `chart`. */
  rebuild(chart: Chart): void {
    this.chart = chart;
    this.linesById = new Map();
    this.notesById = new Map();
    this.eventsById = new Map();
    this.lineIdsList = [];
    this.noteIdsList = [];
    this.eventIdsList = [];
    this.lineNoteIds = new Map();
    this.lineEventIds = new Map();
    this.allUsedIds = new Set();

    const lines = chart.judgeLineList ?? [];
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      const lineId = isChartObjectId(line.id) ? line.id : undefined;
      const notesForLine: ChartObjectId[] = [];
      const eventsForLine: ChartObjectId[] = [];
      if (lineId) {
        this.linesById.set(lineId, { id: lineId, index: lineIndex, line });
        this.lineIdsList.push(lineId);
        this.allUsedIds.add(lineId);
        this.lineNoteIds.set(lineId, notesForLine);
        this.lineEventIds.set(lineId, eventsForLine);
      }

      const notes = line.notes ?? [];
      for (let noteIndex = 0; noteIndex < notes.length; noteIndex += 1) {
        const note = notes[noteIndex];
        if (!isChartObjectId(note.id)) {
          continue;
        }
        this.notesById.set(note.id, {
          id: note.id,
          lineId,
          lineIndex,
          index: noteIndex,
          note,
        });
        this.noteIdsList.push(note.id);
        this.allUsedIds.add(note.id);
        notesForLine.push(note.id);
      }

      const layers = line.eventLayers ?? [];
      for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
        const layer = layers[layerIndex];
        if (!layer) {
          continue;
        }
        this.indexLayer(layer, lineId, lineIndex, layerIndex, eventsForLine);
      }
      if (line.extended) {
        this.indexLayer(line.extended, lineId, lineIndex, -1, eventsForLine);
      }
    }
  }

  /**
   * Refresh references after an in-place patch transaction that did not insert
   * or delete any chart entities, avoiding a full-chart scan.
   */
  refreshUpdated(chart: Chart, affectedIds: readonly ChartObjectId[]): void {
    this.chart = chart;
    const lines = chart.judgeLineList ?? [];
    for (const id of affectedIds) {
      const lineEntry = this.linesById.get(id);
      if (lineEntry) {
        const currentLine = lines[lineEntry.index];
        if (currentLine && currentLine.id === id) {
          this.linesById.set(id, { id, index: lineEntry.index, line: currentLine });
          continue;
        }
        this.rebuild(chart);
        return;
      }
      const noteEntry = this.notesById.get(id);
      if (noteEntry) {
        const currentLine = lines[noteEntry.lineIndex];
        const currentNote = currentLine?.notes?.[noteEntry.index];
        if (currentLine && currentNote && currentNote.id === id) {
          this.notesById.set(id, { ...noteEntry, note: currentNote });
          continue;
        }
        this.rebuild(chart);
        return;
      }
      const eventEntry = this.eventsById.get(id);
      if (eventEntry) {
        const currentLine = lines[eventEntry.lineIndex];
        const layerObject =
          eventEntry.layer === -1
            ? currentLine?.extended
            : currentLine?.eventLayers?.[eventEntry.layer];
        const list = (layerObject as Record<string, JudgeLineEvent[] | undefined> | undefined)?.[
          eventEntry.eventType
        ];
        const currentEvent = list?.[eventEntry.index];
        if (currentLine && currentEvent && currentEvent.id === id) {
          this.eventsById.set(id, { ...eventEntry, event: currentEvent });
          continue;
        }
        this.rebuild(chart);
        return;
      }
    }
  }

  /** All object ids currently present in the detached chart (mutable set for transactions). */
  get usedIds(): Set<ChartObjectId> {
    return this.allUsedIds;
  }

  /** Return whether `id` still exists in the indexed chart. */
  hasId(id: ChartObjectId): boolean {
    return this.allUsedIds.has(id);
  }

  /** Return every id in one chart family, in chart order. */
  ids(object: ChartObjectName): ChartObjectId[] {
    if (object === "lines") {
      return [...this.lineIdsList];
    }
    if (object === "notes") {
      return [...this.noteIdsList];
    }
    return [...this.eventIdsList];
  }

  /** Look up one indexed line by id. */
  line(id: ChartObjectId): IndexedLine | undefined {
    return this.linesById.get(id);
  }

  /** Look up one indexed note by id. */
  note(id: ChartObjectId): IndexedNote | undefined {
    return this.notesById.get(id);
  }

  /** Look up one indexed event by id across all layers. */
  event(id: ChartObjectId): IndexedEvent | undefined {
    return this.eventsById.get(id);
  }

  /** Look up a judge line by 0-based index. */
  lineAt(index: number): IndexedLine | undefined {
    const line = this.chart.judgeLineList?.[index];
    return line && isChartObjectId(line.id) ? this.linesById.get(line.id) : undefined;
  }

  /** Look up the first judge line whose `Name` matches `name`. */
  lineByName(name: string): IndexedLine | undefined {
    for (const entry of this.linesById.values()) {
      if ((entry.line.Name ?? "") === name) {
        return entry;
      }
    }
    return undefined;
  }

  /** Return the note or event ids belonging to one judge line. */
  lineChildren(lineId: ChartObjectId, family: "notes" | "events"): ChartObjectId[] {
    const source =
      family === "notes" ? this.lineNoteIds.get(lineId) : this.lineEventIds.get(lineId);
    return source ? [...source] : [];
  }

  /** Resolve one raw chart record by family and id. */
  record(object: ChartObjectName, id: ChartObjectId): Record<string, unknown> | undefined {
    if (object === "lines") {
      return this.linesById.get(id)?.line as unknown as Record<string, unknown> | undefined;
    }
    if (object === "notes") {
      return this.notesById.get(id)?.note as unknown as Record<string, unknown> | undefined;
    }
    return this.eventsById.get(id)?.event as unknown as Record<string, unknown> | undefined;
  }

  /** Resolve one entity id across all three families. */
  locateAny(
    id: ChartObjectId,
  ): { readonly object: ChartObjectName; readonly record: Record<string, unknown> } | undefined {
    const line = this.linesById.get(id);
    if (line) {
      return { object: "lines", record: line.line as unknown as Record<string, unknown> };
    }
    const note = this.notesById.get(id);
    if (note) {
      return { object: "notes", record: note.note as unknown as Record<string, unknown> };
    }
    const event = this.eventsById.get(id);
    if (event) {
      return { object: "events", record: event.event as unknown as Record<string, unknown> };
    }
    return undefined;
  }

  /** Read a schema or relational field off an indexed entity id in O(1). */
  readField(object: ChartObjectName, id: ChartObjectId, field: string): unknown {
    if (isUnsafePropertyKey(field)) {
      return undefined;
    }
    if (object === "lines") {
      const entry = this.linesById.get(id);
      if (!entry) {
        return undefined;
      }
      if (field === "index") {
        return entry.index;
      }
      if (field === "notes") {
        return this.lineChildren(id, "notes");
      }
      if (field === "events") {
        return this.lineChildren(id, "events");
      }
      if (field === "parentId") {
        const parentIdx = lineParentIndex(entry.line.father);
        if (parentIdx < 0) {
          return "";
        }
        const parentLine = this.chart.judgeLineList?.[parentIdx];
        return parentLine && isChartObjectId(parentLine.id) ? parentLine.id : "";
      }
      if (field === "name") {
        return entry.line.Name ?? "";
      }
      if (field === "anchor") {
        return Array.isArray(entry.line.anchor) ? [...entry.line.anchor] : [0.5, 0.5];
      }
      if (
        field === "alphaControl" ||
        field === "posControl" ||
        field === "sizeControl" ||
        field === "skewControl" ||
        field === "yControl"
      ) {
        const list = entry.line[field];
        return Array.isArray(list) ? list.map((point) => ({ ...point })) : [];
      }
      return Object.hasOwn(entry.line, field)
        ? (entry.line as Record<string, unknown>)[field]
        : undefined;
    }
    if (object === "notes") {
      const entry = this.notesById.get(id);
      if (!entry) {
        return undefined;
      }
      if (field === "lineId") {
        return entry.lineId;
      }
      if (field === "lineIndex") {
        return entry.lineIndex;
      }
      if (field === "color" && Array.isArray(entry.note.color)) {
        return [...entry.note.color];
      }
      return Object.hasOwn(entry.note, field)
        ? (entry.note as Record<string, unknown>)[field]
        : undefined;
    }
    const entry = this.eventsById.get(id);
    if (!entry) {
      return undefined;
    }
    if (field === "lineId") {
      return entry.lineId;
    }
    if (field === "lineIndex") {
      return entry.lineIndex;
    }
    if (field === "eventType") {
      return entry.eventType;
    }
    if (field === "layer") {
      return entry.layer;
    }
    if (field === "bezierPoints" && Array.isArray(entry.event.bezierPoints)) {
      return [...entry.event.bezierPoints];
    }
    return Object.hasOwn(entry.event, field)
      ? (entry.event as Record<string, unknown>)[field]
      : undefined;
  }

  /** Read a field off any entity id without knowing its family in advance. */
  readAnyField(id: ChartObjectId, field: string): unknown {
    if (this.linesById.has(id)) {
      return this.readField("lines", id, field);
    }
    if (this.notesById.has(id)) {
      return this.readField("notes", id, field);
    }
    if (this.eventsById.has(id)) {
      return this.readField("events", id, field);
    }
    return undefined;
  }

  /** Index all event tracks inside one normal or extended layer. */
  private indexLayer(
    layerObject: LineEventLayer,
    lineId: ChartObjectId | undefined,
    lineIndex: number,
    layer: number,
    eventsForLine: ChartObjectId[],
  ): void {
    const tracks = layerObject as Record<string, JudgeLineEvent[] | undefined>;
    for (const eventType of ALL_LAYER_EVENT_TYPES) {
      const list = tracks[eventType];
      if (!Array.isArray(list)) {
        continue;
      }
      for (let index = 0; index < list.length; index += 1) {
        const event = list[index];
        if (!isChartObjectId(event.id)) {
          continue;
        }
        this.eventsById.set(event.id, {
          id: event.id,
          lineId,
          lineIndex,
          eventType,
          layer,
          index,
          event,
        });
        this.eventIdsList.push(event.id);
        this.allUsedIds.add(event.id);
        eventsForLine.push(event.id);
      }
    }
  }
}
