/**
 * Builds the per-line summaries and chart header used by the streaming
 * document. A line is parsed once here, summarized, and discarded; the summary
 * carries the counts, time bounds, parent/group identity, and content digest
 * needed by paging, rendering, and save without retaining note objects.
 */
import { isRecord } from "../../../utils/guards.ts";
import { EVENT_TRACKS } from "../chartVocabulary.ts";
import { lineParentIndex, type BpmEntry, type ChartMeta, type JudgeLine } from "../chart.ts";
import { assertJudgeLineStructure } from "../chartValidation.ts";
import type { BlockArea } from "../noise/blockArea.ts";
import { NOISE_LINE_FIELD } from "../noise/noiseLineSettings.ts";
import { beatValue } from "../timing/beat.ts";
import { TempoMap, tempoForBpmFactor, type TempoSource } from "../timing/tempo.ts";
import { isChartObjectId } from "../identity.ts";
import { lineContentFingerprintParts, headerContentFingerprint } from "../chartContentHash.ts";
import type { ChartJsonScan } from "./chartJsonScanner.ts";
import {
  LINE_FLAG_IDS,
  LINE_FLAG_INVALID,
  LINE_FLAG_SHADER,
  LINE_FLAG_STATIC,
  LINE_FLAG_UNBOUNDED,
  type ChartHeader,
  type ChartIndex,
  type ChartLineSummary,
} from "./chartStreamTypes.ts";

/** Seconds for a beat tuple, or null when the tuple is malformed. */
function secondsOf(value: unknown, tempo: TempoSource): number | null {
  try {
    const beat = Array.isArray(value) ? beatValue(value) : Number(value);
    return Number.isFinite(beat) ? tempo.seconds(beat) : null;
  } catch {
    return null;
  }
}

/** Extend a running time bound with one finite value. */
function extend(
  bounds: { start: number; end: number; timed: boolean },
  seconds: number | null,
): void {
  if (seconds === null || !Number.isFinite(seconds)) {
    return;
  }
  bounds.start = Math.min(bounds.start, seconds);
  bounds.end = Math.max(bounds.end, seconds);
  bounds.timed = true;
}

/** Parse a beat tuple/number for line bounds, ignoring malformed values. */
function beatOf(value: unknown): number | null {
  try {
    const beat = Array.isArray(value) ? beatValue(value) : Number(value);
    return Number.isFinite(beat) ? beat : null;
  } catch {
    return null;
  }
}

/** Extend one finite beat bound. */
function extendBeatBounds(
  bounds: { start: number; end: number; timed: boolean },
  beat: number | null,
): void {
  if (beat === null) {
    return;
  }
  bounds.start = Math.min(bounds.start, beat);
  bounds.end = Math.max(bounds.end, beat);
  bounds.timed = true;
}

/** Add one finite interval to a line's activity list. */
function addInterval(
  intervals: [number, number][],
  start: number | null,
  end: number | null,
): void {
  if (start === null || end === null || !Number.isFinite(start) || !Number.isFinite(end)) {
    return;
  }
  intervals.push([Math.max(0, start), Math.max(start, end)]);
}

/** Merge sorted or unsorted intervals into disjoint ranges. */
function mergeIntervals(intervals: readonly [number, number][]): [number, number][] {
  if (intervals.length <= 1) {
    return [...intervals];
  }
  let ordered = true;
  for (let index = 1; index < intervals.length; index++) {
    const previous = intervals[index - 1];
    const current = intervals[index];
    if (current[0] < previous[0] || (current[0] === previous[0] && current[1] < previous[1])) {
      ordered = false;
      break;
    }
  }
  const source = ordered
    ? intervals
    : [...intervals].sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  const first = source[0];
  if (!first) {
    return [];
  }
  const merged: [number, number][] = [[first[0], first[1]]];
  for (let index = 1; index < source.length; index += 1) {
    const interval = source[index];
    if (!interval) {
      continue;
    }
    const current = merged[merged.length - 1];
    if (interval[0] <= current[1]) {
      current[1] = Math.max(current[1], interval[1]);
    } else {
      merged.push([...interval]);
    }
  }
  return merged;
}

/**
 * Summarize one line without retaining any note or event object.
 *
 * Every authored beat resolves through the chart's global `BPMList` scaled by
 * the line's relative `bpmfactor`.
 */
export function summarizeChartLine(
  line: unknown,
  index: number,
  tempo: TempoMap,
  byteOffset = 0,
  byteLength = 0,
  options: { includeFingerprint?: boolean } = {},
): ChartLineSummary {
  const includeFingerprint = options.includeFingerprint !== false;
  const fingerprint = includeFingerprint ? lineContentFingerprintParts(line) : undefined;
  const digest = fingerprint?.digest ?? "";
  const childDigests = fingerprint?.childDigests;
  if (!isRecord(line)) {
    return {
      index,
      byteOffset,
      byteLength,
      noteCount: 0,
      eventCount: 0,
      speedEventCount: 0,
      startSeconds: null,
      endSeconds: null,
      startBeat: null,
      endBeat: null,
      digest,
      childDigests,
      flags: LINE_FLAG_INVALID | LINE_FLAG_UNBOUNDED,
      group: 0,
      father: -1,
    };
  }
  const lineTempo = tempoForBpmFactor(tempo, Number(line.bpmfactor ?? 1));

  const bounds = { start: Number.POSITIVE_INFINITY, end: Number.NEGATIVE_INFINITY, timed: false };
  const beatBounds = {
    start: Number.POSITIVE_INFINITY,
    end: Number.NEGATIVE_INFINITY,
    timed: false,
  };
  const intervals: [number, number][] = [];
  let eventCount = 0;
  let speedEventCount = 0;
  let hasAlphaEvents = false;
  let lastAlphaEnd: number | null = null;
  let lastAlphaEndValue = Number.NaN;
  let hasShader = false;
  let allIds = isChartObjectId(line.id);

  const notes = Array.isArray(line.notes) ? line.notes : [];
  const noteCount = notes.length;
  const layers = [...(Array.isArray(line.eventLayers) ? line.eventLayers : []), line.extended];
  for (const note of notes) {
    if (!isRecord(note)) {
      continue;
    }
    if (!isChartObjectId(note.id)) {
      allIds = false;
    }
    const start = secondsOf(note.startTime, lineTempo);
    const end = Number(note.type) === 2 ? secondsOf(note.endTime, lineTempo) : start;
    const startBeat = beatOf(note.startTime);
    const endBeat = Number(note.type) === 2 ? beatOf(note.endTime) : startBeat;
    extend(bounds, start);
    extend(bounds, end);
    extendBeatBounds(beatBounds, startBeat);
    extendBeatBounds(beatBounds, endBeat);
    const visibleTime = Number(note.visibleTime ?? 999999);
    if (start !== null && Number.isFinite(visibleTime)) {
      extend(bounds, start - visibleTime);
      addInterval(intervals, start - visibleTime, end);
    } else {
      addInterval(intervals, start, end);
    }
  }

  for (const layer of layers) {
    if (!isRecord(layer)) {
      continue;
    }
    for (const type of EVENT_TRACKS) {
      const events = layer[type];
      if (!Array.isArray(events)) {
        continue;
      }
      eventCount += events.length;
      if (type === "speedEvents") {
        speedEventCount += events.length;
      }
      if (type === "paintEvents" && events.length) {
        hasShader = true;
      }
      for (const event of events) {
        if (!isRecord(event)) {
          continue;
        }
        if (!isChartObjectId(event.id)) {
          allIds = false;
        }
        const start = secondsOf(event.startTime, lineTempo);
        const end = secondsOf(event.endTime, lineTempo);
        extendBeatBounds(beatBounds, beatOf(event.startTime));
        extendBeatBounds(beatBounds, beatOf(event.endTime));
        extend(bounds, start);
        extend(bounds, end);
        addInterval(intervals, start, end);
        if (type === "alphaEvents") {
          hasAlphaEvents = true;
          if (end !== null && (lastAlphaEnd === null || end >= lastAlphaEnd)) {
            lastAlphaEnd = end;
            lastAlphaEndValue = Number(event.end);
          }
        }
      }
    }
  }

  const unbounded =
    !hasAlphaEvents ||
    lastAlphaEnd === null ||
    !Number.isFinite(lastAlphaEndValue) ||
    lastAlphaEndValue > 0;
  let flags = 0;
  if (unbounded) {
    flags |= LINE_FLAG_UNBOUNDED;
  }
  if (!bounds.timed) {
    flags |= LINE_FLAG_STATIC;
  }
  if (hasShader) {
    flags |= LINE_FLAG_SHADER;
  }
  if (allIds) {
    flags |= LINE_FLAG_IDS;
  }

  const startSeconds = bounds.timed ? Math.max(0, bounds.start) : null;
  const endSeconds = unbounded || !bounds.timed ? null : Math.max(bounds.start, bounds.end);
  const startBeat = beatBounds.timed ? beatBounds.start : null;
  const endBeat = beatBounds.timed ? beatBounds.end : null;
  if (unbounded) {
    intervals.push([
      lastAlphaEnd === null ? 0 : Math.max(0, lastAlphaEnd),
      Number.MAX_SAFE_INTEGER,
    ]);
  }
  return {
    index,
    byteOffset,
    byteLength,
    noteCount,
    eventCount,
    speedEventCount,
    startSeconds,
    endSeconds,
    startBeat,
    endBeat,
    intervals: mergeIntervals(intervals),
    digest,
    childDigests,
    flags,
    group: Number.isFinite(Number(line.Group)) ? Number(line.Group) : 0,
    father: lineParentIndex(line.father),
    ...(typeof line.id === "string" ? { id: line.id } : {}),
    ...(Object.hasOwn(line, NOISE_LINE_FIELD) ? { legacyNoise: true } : {}),
  };
}

/**
 * Refresh a dirty line's structural summary without rescanning every event time.
 *
 * The line is already materialized and therefore cannot be missed by rendering.
 * Its time directory is conservatively invalidated; a later paging query will
 * include the line and the next full source rebuild restores precise intervals.
 */
export function summarizeChartLineIncremental(
  previous: ChartLineSummary,
  line: JudgeLine,
  index: number,
  previousLine?: JudgeLine,
): ChartLineSummary {
  const { digest, childDigests } = lineContentFingerprintParts(line);
  const notes = Array.isArray(line.notes) ? line.notes : [];
  const eventSourcesUnchanged =
    previousLine &&
    line.eventLayers === previousLine.eventLayers &&
    line.extended === previousLine.extended;
  let eventCount = previous.eventCount;
  let speedEventCount = previous.speedEventCount ?? 0;
  let hasShader = (previous.flags & LINE_FLAG_SHADER) !== 0;
  if (!eventSourcesUnchanged) {
    const layers = [...(Array.isArray(line.eventLayers) ? line.eventLayers : []), line.extended];
    eventCount = 0;
    speedEventCount = 0;
    hasShader = false;
    for (const layer of layers) {
      if (!isRecord(layer)) {
        continue;
      }
      for (const type of EVENT_TRACKS) {
        const events = layer[type];
        if (Array.isArray(events)) {
          eventCount += events.length;
          if (type === "speedEvents") {
            speedEventCount += events.length;
          }
          hasShader ||= type === "paintEvents" && events.length > 0;
        }
      }
    }
  }
  let flags = previous.flags | LINE_FLAG_UNBOUNDED;
  flags &= ~LINE_FLAG_STATIC;
  if (hasShader) {
    flags |= LINE_FLAG_SHADER;
  } else {
    flags &= ~LINE_FLAG_SHADER;
  }
  return {
    ...previous,
    index,
    noteCount: notes.length,
    eventCount,
    speedEventCount,
    startSeconds: null,
    endSeconds: null,
    startBeat: null,
    endBeat: null,
    intervals: undefined,
    digest,
    childDigests,
    flags,
    group: Number.isFinite(Number(line.Group)) ? Number(line.Group) : 0,
    father: lineParentIndex(line.father),
    ...(typeof line.id === "string" ? { id: line.id } : {}),
    legacyNoise: Object.hasOwn(line, NOISE_LINE_FIELD) ? true : undefined,
  };
}

/** Build a header from the scanner's top-level values. */
export function chartHeaderFromScan(scan: ChartJsonScan): ChartHeader {
  const values = scan.header;
  const extras: Record<string, unknown> = { ...values };
  delete extras.META;
  delete extras.BPMList;
  delete extras.judgeLineGroup;
  delete extras.blockAreaList;
  delete extras.mediaElementList;
  delete extras.effects;
  delete extras.shaderEvents;
  delete extras.markers;
  return {
    META: (isRecord(values.META) ? values.META : {}) as ChartMeta,
    BPMList: Array.isArray(values.BPMList) ? (values.BPMList as BpmEntry[]) : [],
    ...(Array.isArray(values.judgeLineGroup)
      ? { judgeLineGroup: values.judgeLineGroup as string[] }
      : {}),
    ...(Array.isArray(values.blockAreaList)
      ? { blockAreaList: values.blockAreaList as BlockArea[] }
      : {}),
    ...(Array.isArray(values.mediaElementList)
      ? { mediaElementList: values.mediaElementList as ChartHeader["mediaElementList"] }
      : {}),
    ...(Array.isArray(values.effects) ? { effects: values.effects } : {}),
    ...(Array.isArray(values.shaderEvents) ? { shaderEvents: values.shaderEvents } : {}),
    ...(Array.isArray(values.markers) ? { markers: values.markers } : {}),
    extras,
    lineCount: scan.lineRanges.length,
  };
}

/** Collect chart asset names from the header and one parsed line. */
function collectAssetNames(line: unknown, names: Set<string>): void {
  if (!isRecord(line)) {
    return;
  }
  for (const field of ["Texture", "attachUI"] as const) {
    if (typeof line[field] === "string") {
      names.add(line[field] as string);
    }
  }
  if (!Array.isArray(line.notes)) {
    return;
  }
  for (const note of line.notes) {
    if (!isRecord(note)) {
      continue;
    }
    for (const field of ["hitSound", "hitsound"] as const) {
      if (typeof note[field] === "string") {
        names.add(note[field] as string);
      }
    }
  }
}

/**
 * Build a line index from one scanned chart text.
 *
 * Every line is parsed once so counts and digests are exact; the parsed object
 * is discarded immediately and never retained by the index.
 */
export function buildChartIndex(
  scan: ChartJsonScan,
  tempo: TempoMap,
  options: { includeFingerprints?: boolean } = {},
): ChartIndex {
  const includeFingerprints = options.includeFingerprints !== false;
  const header = chartHeaderFromScan(scan);
  const headerChart = { ...scan.header, judgeLineList: [] };
  const headerDigest = headerContentFingerprint(headerChart);
  const names = new Set<string>();
  for (const field of ["song", "background"] as const) {
    if (typeof header.META[field] === "string") {
      names.add(header.META[field] as string);
    }
  }
  const lines: ChartLineSummary[] = [];
  for (const [index, range] of scan.lineRanges.entries()) {
    let line: unknown;
    try {
      line = JSON.parse(scan.text.slice(range.start, range.end));
    } catch {
      line = null;
    }
    collectAssetNames(line, names);
    const summary = summarizeChartLine(line, index, tempo, range.start, range.end - range.start, {
      includeFingerprint: includeFingerprints,
    });
    if (line !== null) {
      try {
        assertJudgeLineStructure(line as JudgeLine, index);
      } catch {
        lines.push({ ...summary, flags: summary.flags | LINE_FLAG_INVALID });
        continue;
      }
    }
    lines.push(summary);
  }
  return {
    version: 1,
    headerDigest,
    lines,
    assetNames: [...names].sort(),
    totalBytes: scan.text.length,
    canonical: false,
    ...(includeFingerprints ? {} : { fingerprintsPending: true }),
  };
}
