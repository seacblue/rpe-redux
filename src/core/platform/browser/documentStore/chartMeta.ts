/**
 * Extracts searchable metadata and note/event totals from a chart JSON value
 * for the browser OPFS documentStore, matching the Go documentStore scanner rules.
 */
import { EVENT_TRACKS } from "../../../global/chart/chartVocabulary.ts";
import { isRecord } from "../../../utils/guards.ts";

/** Searchable chart metadata and aggregate counts stored in the browser documentStore. */
export interface ChartMeta {
  charter: string;
  composer: string;
  level: string;
  background: string;
  song: string;
  noteCount: number;
  eventCount: number;
}

/** Coerce a metadata header field to a display string matching the Go store. */
function metaString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return "";
}

/** Coerce a metadata integer field matching Go's `metaInt`. */
function metaInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value.trim());
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  return 0;
}

/** Count events across the canonical chart event tracks on one container record. */
function countTrackEvents(record: Record<string, unknown>): number {
  let count = 0;
  for (const track of EVENT_TRACKS) {
    const events = record[track];
    if (Array.isArray(events)) {
      count += events.length;
    }
  }
  return count;
}

/**
 * Extract documentStore metadata and counts from a decoded chart value.
 *
 * The note total prefers the sum of every line's `notes` array whenever at
 * least one judge line carries a `notes` array, falling back to
 * `META.numOfNotes` otherwise, matching the Go documentStore scanner.
 */
export function extractMeta(chart: unknown): ChartMeta {
  const meta: ChartMeta = {
    charter: "",
    composer: "",
    level: "",
    background: "",
    song: "",
    noteCount: 0,
    eventCount: 0,
  };
  if (!isRecord(chart)) {
    return meta;
  }
  const metaObject = isRecord(chart.META) ? chart.META : {};
  const lines = Array.isArray(chart.judgeLineList) ? chart.judgeLineList : null;
  let count = 0;
  let events = 0;
  let sawNotes = false;
  if (lines) {
    for (const line of lines) {
      if (!isRecord(line)) {
        continue;
      }
      if (Array.isArray(line.notes)) {
        sawNotes = true;
        count += line.notes.length;
      }
      if (Array.isArray(line.eventLayers)) {
        for (const layer of line.eventLayers) {
          if (isRecord(layer)) {
            events += countTrackEvents(layer);
          }
        }
      }
      if (isRecord(line.extended)) {
        events += countTrackEvents(line.extended);
      }
      events += countTrackEvents(line);
    }
  }
  meta.eventCount = events;
  if (sawNotes) {
    meta.noteCount = count;
  } else if (metaObject.numOfNotes !== undefined) {
    meta.noteCount = metaInt(metaObject.numOfNotes);
  }
  meta.charter = metaString(metaObject.charter);
  meta.composer = metaString(metaObject.composer);
  meta.level = metaString(metaObject.level);
  meta.background = metaString(metaObject.background);
  meta.song = metaString(metaObject.song);
  return meta;
}
