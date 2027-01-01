/**
 * The chart shape written into JSON document saves and PEZ exports.
 *
 * The projection preserves the chart's declared RPE layout version, keeps
 * native `blockAreaList` noise areas, and fills the package identity plus the
 * line, note and event defaults native RPE always writes. Runtime-only object
 * ids and Redux metadata are removed from the returned export projection.
 */
import { BUILD_APP_VERSION } from "../../platform/buildInfo.ts";
import { isRecord } from "../../utils/guards.ts";
import {
  CURRENT_RPE_VERSION,
  DEFAULT_BEZIER_POINTS,
  EVENT_TRACKS,
  HOOK_TAIL_FIELD,
  NO_LINE_PARENT,
  serializeChart,
  type Chart,
  type ControlPoint,
  type EventTrackName,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type LineEventLayer,
} from "./chart.ts";
import { CONTROL_TRACKS, type ControlTrackField } from "./chartTracks.ts";
import { NOTE_ABOVE } from "./noteDirection.ts";
import { BLOCK_AREA_EVENT_TRACKS, type BlockArea, type BlockAreaEvent } from "./noise/blockArea.ts";
import { mediaElementAssetName, type MediaElement } from "./media/mediaElement.ts";
import type { Beat } from "./timing/beat.ts";

/** Range for the 16-digit numeric package ids native RPE uses. */
const PACKAGE_ID_MODULUS = 10_000_000_000_000_000n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const FNV_MASK = 0xffffffffffffffffn;

/** Native RPE's end distance for the synthetic control tracks. */
const CONTROL_X_END = 9_999_999;

/** Finite chart beat used as the tail of a static media-element line. */
const MEDIA_EXPORT_END: Beat = [1_000_000, 0, 1];

/** Chart start beat shared by generated media-element tracks. */
const CHART_START: Beat = [0, 0, 1];

/** One entry of the shared control-track catalog. */
type ControlTrack = (typeof CONTROL_TRACKS)[number];

/** A line's complete control-track set, keyed by stored field. */
type ControlDefaults = Record<ControlTrackField, ControlPoint[]>;

/**
 * A stable numeric id for a chart that has not authored one.
 *
 * RPE 1.5 and later scan only numeric folders under `Resources`, so a package
 * needs a numeric `META.id`, `Path`, and chart stem to appear after import.
 * The first judge line's object id is stable for the life of the working chart;
 * charts without object ids fall back to package metadata.
 */
function generatedChartId(chart: Chart, chartName: string): string {
  const lineId = String(chart.judgeLineList?.[0]?.id ?? "").trim();
  const source = lineId
    ? lineId
    : [
        chartName.replaceAll("\\", "/").split("/").at(-1) ?? "",
        String(chart.META.name ?? ""),
        String(chart.META.song ?? ""),
        String(chart.META.charter ?? ""),
        String(chart.META.composer ?? ""),
      ].join("\u0000");
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(source)) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & FNV_MASK;
  }
  return (hash % PACKAGE_ID_MODULUS).toString().padStart(16, "0");
}

/**
 * Resolve an author-supplied package id, or null when the chart needs one.
 *
 * The id must be a legal single path segment so it can name the Resources
 * folder, the chart entry, and the Info.txt `Path`.
 */
function declaredChartId(chart: Chart): string | null {
  const declared = String(chart.META.id ?? "").trim();
  if (declared && declared !== "." && declared !== ".." && !/[\\/:*?"<>|\0]/.test(declared)) {
    return declared;
  }
  return null;
}

/**
 * Resolve the package id used by `META.id`, `Path`, and the chart entry stem.
 *
 * An id authored by RPE or a previous Redux export is preserved when it is a
 * legal single path segment. Otherwise the chart receives a stable 16-digit
 * numeric id so native RPE can discover the imported Resources folder.
 */
export function chartExportId(chart: Chart, chartName = ""): string {
  return declaredChartId(chart) ?? generatedChartId(chart, chartName);
}

/** One pair of native control points, shared by every line that lacks a track. */
function defaultControls(track: ControlTrack): ControlPoint[] {
  const value = track.neutral;
  return [
    { x: 0, [track.property]: value, easing: 1 },
    { x: CONTROL_X_END, [track.property]: value, easing: 1 },
  ];
}

/** One line after the projection, plus which defaults it needed. */
interface NormalizedLine {
  line: JudgeLine;
  addedControls: boolean;
  addedIncline: boolean;
  addedExtended: boolean;
  addedNotes: boolean;
  addedEvents: boolean;
}

/** Fill the control tracks, notes and event layers native RPE expects on a line. */
function normalizeLine(
  line: JudgeLine,
  defaults: ReturnType<typeof createControlDefaults>,
): NormalizedLine {
  const addedControls = CONTROL_TRACKS.some(({ field }) => !Array.isArray(line[field]));
  const addedIncline = line.extended?.inclineEvents == null;
  const addedExtended = line.extended == null;
  let addedNotes = false;
  const notes = line.notes?.map((note) => {
    const normalized = withNoteDefaults(note);
    if (normalized.added) {
      addedNotes = true;
    }
    return normalized.note;
  });
  let addedEvents = false;
  const eventLayers = line.eventLayers?.map((layer) => {
    if (!layer) {
      return layer;
    }
    const normalized = withLayerDefaults(layer);
    if (normalized.added) {
      addedEvents = true;
    }
    return normalized.layer;
  });
  const extendedSource: LineEventLayer = {
    ...line.extended,
    inclineEvents: line.extended?.inclineEvents ?? [],
  };
  const extended = withLayerDefaults(extendedSource);
  if (extended.added) {
    addedEvents = true;
  }
  const controls = Object.fromEntries(
    CONTROL_TRACKS.map(({ field }) => [
      field,
      Array.isArray(line[field]) ? line[field] : defaults[field],
    ]),
  ) as ControlDefaults;
  return {
    line: {
      ...line,
      ...controls,
      ...(notes ? { notes } : {}),
      ...(eventLayers ? { eventLayers } : {}),
      extended: extended.layer,
    },
    addedControls,
    addedIncline,
    addedExtended,
    addedNotes,
    addedEvents,
  };
}

/** Create the five neutral tracks once per export and share them across lines. */
function createControlDefaults(): ControlDefaults {
  return Object.fromEntries(
    CONTROL_TRACKS.map((track) => [track.field, defaultControls(track)]),
  ) as ControlDefaults;
}

/**
 * Native RPE's spelling of an event's unused bezier controls.
 *
 * RPE reads `bezierPoints` only when `bezier` is truthy, so this array is inert.
 * The working chart uses `DEFAULT_BEZIER_POINTS`; deriving the export spelling
 * keeps one working default while preserving the bytes native RPE has always
 * received.
 */
const NATIVE_EXPORT_BEZIER_POINTS = Object.freeze(DEFAULT_BEZIER_POINTS.map(() => 0));

/**
 * Fill the note fields native RPE always writes.
 *
 * RPE expects a complete note record even though the documented defaults are
 * neutral. An imported chart may omit them, which makes its notes invisible or
 * unmoving in RPE; the export view therefore materializes the same values.
 * The version-170 tint and judge-area fields stay optional.
 */
function withNoteDefaults(note: JudgeLineNote): { note: JudgeLineNote; added: boolean } {
  const { id: _id, ...next } = note;
  let added = false;
  if (next.above == null) {
    next.above = NOTE_ABOVE;
    added = true;
  }
  if (next.isFake == null) {
    next.isFake = 0;
    added = true;
  }
  if (next.speed == null) {
    next.speed = 1;
    added = true;
  }
  if (next.size == null) {
    next.size = 1;
    added = true;
  }
  if (next.yOffset == null) {
    next.yOffset = 0;
    added = true;
  }
  if (next.visibleTime == null) {
    next.visibleTime = 999_999;
    added = true;
  }
  if (next.alpha == null) {
    next.alpha = 255;
    added = true;
  }
  return { note: next, added };
}

/**
 * Fill the fields native RPE writes for one ordinary event.
 *
 * Speed tracks omit bezier fields in native output; every track still gets the
 * easing range and link group so RPE does not read a missing right boundary as
 * zero and collapse the event.
 *
 * A hook's cached tail is editor-only, so it is removed here; the file carries
 * the pinned pair that other RPE-compatible tools expect.
 */
function withEventDefaults(
  event: JudgeLineEvent,
  type: EventTrackName,
): { event: JudgeLineEvent; added: boolean } {
  const { id: _id, ...next } = event;
  if (type === "paintEvents") {
    return { event: next, added: false };
  }
  let added = false;
  delete next[HOOK_TAIL_FIELD];
  if (next.linkgroup == null) {
    next.linkgroup = 0;
    added = true;
  }
  if (next.easingLeft == null) {
    next.easingLeft = 0;
    added = true;
  }
  if (next.easingRight == null) {
    next.easingRight = 1;
    added = true;
  }
  if (next.easingType == null) {
    next.easingType = 1;
    added = true;
  }
  if (type !== "speedEvents") {
    if (next.bezier == null) {
      next.bezier = 0;
      added = true;
    }
    if (next.bezierPoints == null) {
      next.bezierPoints = [...NATIVE_EXPORT_BEZIER_POINTS];
      added = true;
    }
  }
  return { event: next, added };
}

/** Fill every ordinary track on one layer; shader paint events keep their own shape. */
function withLayerDefaults(layer: LineEventLayer): {
  layer: LineEventLayer;
  added: boolean;
} {
  const next: LineEventLayer = { ...layer };
  let added = false;
  for (const type of EVENT_TRACKS) {
    const events = layer[type];
    if (!Array.isArray(events)) {
      continue;
    }
    next[type] = events.map((event) => {
      if (!isRecord(event)) {
        return event;
      }
      const result = withEventDefaults(event as JudgeLineEvent, type);
      if (result.added) {
        added = true;
      }
      return result.event;
    });
  }
  return { layer: next, added };
}

/** Copy a noise area with native event defaults and without editor-only ids or hook tail caches. */
function stripBlockAreaForExport(area: BlockArea): BlockArea {
  if (!isRecord(area)) {
    return area;
  }
  const next: BlockArea = { ...area };
  delete next.id;
  delete next.Group;
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const events = area[track];
    if (!Array.isArray(events)) {
      continue;
    }
    next[track] = events.map((event) => {
      if (!isRecord(event)) {
        return event;
      }
      const normalized = withEventDefaults(event as BlockAreaEvent, track).event;
      const copied: BlockAreaEvent =
        normalized === event ? { ...event } : (normalized as BlockAreaEvent);
      delete copied.id;
      delete copied[HOOK_TAIL_FIELD];
      return copied;
    });
  }
  return next;
}

/** Create one flat native event without assigning an editor-only object id. */
function mediaLineEvent(startTime: Beat, endTime: Beat, value: number): JudgeLineEvent {
  return {
    startTime: [...startTime],
    endTime: [...endTime],
    start: value,
    end: value,
    easingType: 1,
    easingLeft: 0,
    easingRight: 1,
    bezier: 0,
    bezierPoints: [...DEFAULT_BEZIER_POINTS],
    linkgroup: 0,
  };
}

/** Convert one editor-only media element into the native judge-line shape. */
function mediaElementToJudgeLine(
  element: MediaElement,
  index: number,
  fallbackZOrder: number,
): JudgeLine {
  const assetName = mediaElementAssetName(element) ?? "line.png";
  const x = Number(element.position.x);
  const y = Number(element.position.y);
  const rotation = Number(element.rotation);
  const scaleX = Number(element.scale.x);
  const scaleY = Number(element.scale.y);
  const positionZ = Number(element.position.z);
  const zOrder = Number.isFinite(positionZ) ? positionZ : fallbackZOrder;
  const displayName = String(element.Name ?? "").trim() || assetName || `Media ${index + 1}`;
  const layer: LineEventLayer = {
    moveXEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, x)],
    moveYEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, y)],
    rotateEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, rotation)],
    alphaEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, 1)],
    speedEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, 10)],
  };
  return {
    Name: displayName,
    Group: element.Group ?? 0,
    Texture: assetName,
    ...(element.attachUI ? { attachUI: element.attachUI } : {}),
    bpmfactor: 1,
    father: NO_LINE_PARENT,
    rotateWithFather: false,
    isCover: 1,
    zOrder,
    anchor: [0.5, 0.5],
    isGif: /\.gif$/iu.test(assetName),
    eventLayers: [layer],
    extended: {
      scaleXEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, scaleX)],
      scaleYEvents: [mediaLineEvent(CHART_START, MEDIA_EXPORT_END, scaleY)],
    },
    notes: [],
    numOfNotes: 0,
  };
}

/**
 * Write the export marker and the native RPE package defaults directly.
 *
 * The working document is never mutated. `chartName` only seeds a generated id
 * and is not stored; a chart that already carries `META.id` keeps it.
 */
function projectChartForExportCore(chart: Chart, chartName = ""): Chart {
  const projected = chart;
  const declared = projected.META.RPEVersion;
  const declaredId = declaredChartId(projected);
  const id = declaredId ?? generatedChartId(projected, chartName);
  const judgeLineGroup = Array.isArray(projected.judgeLineGroup)
    ? projected.judgeLineGroup
    : ["Default"];
  const sourceLines = Array.isArray(projected.judgeLineList) ? projected.judgeLineList : [];
  const mediaElements = Array.isArray(projected.mediaElementList) ? projected.mediaElementList : [];
  const existingZOrder = sourceLines.reduce(
    (maximum, line) =>
      Math.max(maximum, Number.isFinite(Number(line.zOrder)) ? Number(line.zOrder) : 0),
    0,
  );
  const mediaLines = mediaElements.map((element, index) =>
    mediaElementToJudgeLine(element, index, existingZOrder + index + 1),
  );
  const controlDefaults = createControlDefaults();
  const lines = [...sourceLines, ...mediaLines].map((line) => {
    const normalized = normalizeLine(line, controlDefaults).line;
    delete normalized.id;
    return normalized;
  });
  const blockAreaList = Array.isArray(projected.blockAreaList)
    ? projected.blockAreaList.map((area) => stripBlockAreaForExport(area))
    : undefined;
  const meta = { ...projected.META };
  delete meta.ReduxExportDefaults;
  const fileChart: Chart = {
    ...projected,
    META: {
      ...meta,
      // A layout version newer than this editor is preserved.
      RPEVersion:
        typeof declared === "number" && declared > CURRENT_RPE_VERSION
          ? declared
          : CURRENT_RPE_VERSION,
      // The marker describes the exporting application, not the working chart.
      ReduxVersion: BUILD_APP_VERSION,
      id,
    },
    judgeLineGroup,
    judgeLineList: lines,
    ...(blockAreaList !== undefined ? { blockAreaList } : {}),
  };
  // Media elements and folder names are editor-owned working-chart fields. The
  // export contract has only native judge lines and noise fields, so media rows
  // are emitted above as judge lines and the source collections stay private.
  delete fileChart.mediaElementList;
  delete fileChart.reduxMediaElementGroups;
  delete fileChart.reduxNoiseAreaGroups;
  return fileChart;
}

/** Project a chart into the native export shape without Extension-owned output rules. */
export function projectChartForExportWithWarnings(
  chart: Chart,
  chartName = "",
): { readonly chart: Chart; readonly warnings: readonly { code: string; message: string }[] } {
  return {
    chart: projectChartForExportCore(chart, chartName),
    warnings: [],
  };
}

/** Project a chart for a native file without exposing the warning report. */
export function projectChartForExport(chart: Chart, chartName = ""): Chart {
  return projectChartForExportWithWarnings(chart, chartName).chart;
}

/** Serialize the chart exactly as a JSON document or PEZ package should contain it. */
export function serializeChartForExport(chart: Chart, chartName = ""): string {
  return serializeChart(projectChartForExport(chart, chartName));
}

/** Remove the Redux export marker from a chart being opened.
 *
 * RPER defaults are part of the file format, so reopening does not need a
 * second export-defaults layer. Hook tail caches are editor-only and are
 * intentionally not persisted across file exports.
 */
export function stripReduxExportVersion(chart: unknown): void {
  if (!isRecord(chart) || !isRecord(chart.META)) {
    return;
  }
  delete chart.META.ReduxVersion;
  delete chart.META.ReduxExportDefaults;
}
