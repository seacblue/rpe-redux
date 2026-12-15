/**
 * AI-facing chart read projection.
 *
 * Every value actually present in the chart stays readable; advanced-editing
 * switches only gate writes. Optional fields whose value is absent or still the
 * format default are omitted so AI works from the chart's authored vocabulary,
 * not a generated list of defaults. Fake notes remain present; only their
 * default `isFake` value is omitted until the note is actually marked fake.
 */
import type { ReduxApi } from "../api/index.ts";
import type { ApiResult } from "../api/contract.ts";
import type { ChartSchemaDocument } from "../api/chartSchema.ts";
import type {
  ChartReadLineSummary,
  ChartReadPage,
  ChartReadItem,
  ChartReadCollection,
  ChartReadSnapshot,
  ChartEventReadRef,
  ChartNoteReadRef,
} from "../edit/chart/api.ts";
import {
  EVENT_FIELD_FEATURES,
  LINE_FIELD_FEATURES,
  NOTE_FIELD_FEATURES,
} from "../edit/aiEditingPolicy.ts";
import {
  eventHasLinkGroup,
  eventUsesBezier,
  lineHasCustomAnchor,
  lineHasCustomBpmFactor,
  lineHasEventLayer,
  lineHasExtendedEvents,
  lineHasParent,
  noteHasColor,
  noteHasCustomAlpha,
  noteHasCustomSize,
  noteHasCustomSpeed,
  noteHasCustomVisibleTime,
  noteHasCustomYOffset,
  noteHasHitSound,
  noteIsFake,
} from "../global/chart/optionalFeatures.ts";
import { EXTENDED_TYPES } from "../global/chart/chart.ts";
import type { Chart, JudgeLine, JudgeLineEvent, JudgeLineNote } from "../global/chart/chart.ts";
import type { EditingFeature } from "../settings/editingFeatureKeys.ts";

type Mutable = Record<string, unknown>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        deepFreeze(entry);
      }
    } else {
      for (const entry of Object.values(value as Record<string, unknown>)) {
        deepFreeze(entry);
      }
    }
    Object.freeze(value);
  }
  return value;
}

/** A colour equal to the renderer's white default is absence, not authored RGB. */
function noteHasCustomColor(note: JudgeLineNote | undefined): boolean {
  if (!noteHasColor(note)) {
    return false;
  }
  const value = note as (JudgeLineNote & { tint?: unknown }) | undefined;
  const color = (value?.color ?? value?.tint) as unknown;
  if (!Array.isArray(color)) {
    return false;
  }
  return !(
    Number(color[0]) === 255 &&
    Number(color[1]) === 255 &&
    Number(color[2]) === 255 &&
    (color[3] === undefined || Number(color[3]) === 255)
  );
}

/** Project one stored note, dropping optional fields equal to format defaults. */
export function projectAiNote(note: JudgeLineNote): JudgeLineNote {
  const copy: Mutable = { ...note };
  if (!noteHasCustomSpeed(note)) {
    delete copy.speed;
  }
  if (!noteHasCustomSize(note)) {
    delete copy.size;
  }
  if (!noteHasCustomAlpha(note)) {
    delete copy.alpha;
  }
  if (!noteHasCustomYOffset(note)) {
    delete copy.yOffset;
  }
  if (!noteHasCustomVisibleTime(note)) {
    delete copy.visibleTime;
  }
  if (!noteIsFake(note)) {
    delete copy.isFake;
  }
  if (!noteHasCustomColor(note)) {
    delete copy.color;
    delete copy.tint;
  }
  if (!noteHasHitSound(note)) {
    delete copy.hitSound;
    delete copy.hitsound;
  }
  return deepFreeze(copy as JudgeLineNote);
}

/** Project one stored event, dropping default link/easing/bezier fields. */
export function projectAiEvent(event: JudgeLineEvent): JudgeLineEvent {
  const copy: Mutable = { ...event };
  if (!eventHasLinkGroup(event)) {
    delete copy.linkgroup;
  }
  if (Number(event.easingLeft ?? 0) === 0) {
    delete copy.easingLeft;
  }
  if (Number(event.easingRight ?? 1) === 1) {
    delete copy.easingRight;
  }
  if (!eventUsesBezier(event)) {
    delete copy.bezier;
    delete copy.bezierPoints;
  }
  if (typeof event.font !== "string" || !event.font) {
    delete copy.font;
  }
  return deepFreeze(copy as JudgeLineEvent);
}

function projectEventLayer(
  layer: object | null | undefined,
): Readonly<Record<string, unknown>> | null | undefined {
  if (!layer) {
    return layer;
  }
  const copy: Mutable = { ...layer };
  for (const [track, events] of Object.entries(layer as Readonly<Record<string, unknown>>)) {
    if (Array.isArray(events)) {
      copy[track] = events.map((event) =>
        event && typeof event === "object" ? projectAiEvent(event as JudgeLineEvent) : event,
      );
    }
  }
  return deepFreeze(copy);
}

/** Project one stored line, its notes, and its event layers. */
export function projectAiLine(line: JudgeLine): JudgeLine {
  const copy: Mutable = { ...line };
  if (!lineHasParent(line)) {
    delete copy.father;
    delete copy.rotateWithFather;
  } else if (!line.rotateWithFather) {
    delete copy.rotateWithFather;
  }
  if (!lineHasCustomBpmFactor(line)) {
    delete copy.bpmfactor;
  }
  if (!lineHasCustomAnchor(line)) {
    delete copy.anchor;
  }
  if (Number(line.isCover ?? 1) === 1) {
    delete copy.isCover;
  }
  if (Number(line.zOrder ?? 0) === 0) {
    delete copy.zOrder;
  }
  if (!line.isGif) {
    delete copy.isGif;
  }
  if (!line.attachUI) {
    delete copy.attachUI;
  }
  if (line.notes) {
    copy.notes = line.notes.map(projectAiNote);
  }
  if (line.eventLayers) {
    copy.eventLayers = line.eventLayers.map((layer, index) =>
      index > 0 && !lineHasEventLayer(line, index) ? null : projectEventLayer(layer),
    );
  }
  if (line.extended) {
    if (!lineHasExtendedEvents(line)) {
      delete copy.extended;
    } else {
      copy.extended = projectEventLayer(line.extended);
    }
  }
  return deepFreeze(copy as JudgeLine);
}

function projectNoteRef(ref: ChartNoteReadRef): ChartNoteReadRef {
  const note = projectAiNote(ref.note as JudgeLineNote);
  return deepFreeze({ ...ref, note });
}

function projectEventRef(ref: ChartEventReadRef): ChartEventReadRef {
  const event = projectAiEvent(ref.event as JudgeLineEvent);
  return deepFreeze({ ...ref, event });
}

function projectChart(chart: ChartReadSnapshot): ChartReadSnapshot {
  if (!chart.judgeLineList) {
    return chart;
  }
  return deepFreeze({
    ...chart,
    judgeLineList: chart.judgeLineList.map((line) => projectAiLine(line as JudgeLine)),
  });
}

interface SchemaPresence {
  readonly fields: ReadonlySet<string>;
  readonly eventLayers: boolean;
  readonly extendedEvents: boolean;
}

/** Collect optional fields that are authored/custom in the current chart. */
function presentSchema(chart: Chart | null): SchemaPresence {
  const fields = new Set<string>();
  let eventLayers = false;
  let extendedEvents = false;
  if (!chart) {
    return { fields, eventLayers, extendedEvents };
  }
  const collectEvents = (layer: unknown): void => {
    if (!layer || typeof layer !== "object") {
      return;
    }
    for (const events of Object.values(layer as Record<string, unknown>)) {
      if (!Array.isArray(events)) {
        continue;
      }
      for (const raw of events) {
        if (!raw || typeof raw !== "object") {
          continue;
        }
        const event = raw as JudgeLineEvent;
        if (eventHasLinkGroup(event)) {
          fields.add("linkgroup");
        }
        if (Number(event.easingLeft ?? 0) !== 0) {
          fields.add("easingLeft");
        }
        if (Number(event.easingRight ?? 1) !== 1) {
          fields.add("easingRight");
        }
        if (eventUsesBezier(event)) {
          fields.add("bezier");
          fields.add("bezierPoints");
        }
        if (typeof event.font === "string" && event.font) {
          fields.add("font");
        }
      }
    }
  };
  for (const line of chart.judgeLineList ?? []) {
    if (lineHasParent(line)) {
      fields.add("father");
      if (line.rotateWithFather) {
        fields.add("rotateWithFather");
      }
    }
    if (lineHasCustomBpmFactor(line)) {
      fields.add("bpmfactor");
    }
    if (lineHasCustomAnchor(line)) {
      fields.add("anchor");
    }
    if (Number(line.isCover ?? 1) !== 1) {
      fields.add("isCover");
    }
    if (Number(line.zOrder ?? 0) !== 0) {
      fields.add("zOrder");
    }
    if (line.isGif) {
      fields.add("isGif");
    }
    if (line.attachUI) {
      fields.add("attachUI");
    }
    for (const note of line.notes ?? []) {
      if (noteHasCustomSpeed(note)) {
        fields.add("speed");
      }
      if (noteHasCustomSize(note)) {
        fields.add("size");
      }
      if (noteHasCustomAlpha(note)) {
        fields.add("alpha");
      }
      if (noteHasCustomYOffset(note)) {
        fields.add("yOffset");
      }
      if (noteHasCustomVisibleTime(note)) {
        fields.add("visibleTime");
      }
      if (noteIsFake(note)) {
        fields.add("isFake");
      }
      if (noteHasCustomColor(note)) {
        fields.add("color");
      }
      if (noteHasHitSound(note)) {
        fields.add("hitSound");
        fields.add("hitsound");
      }
    }
    (line.eventLayers ?? []).forEach((layer, index) => {
      if (index > 0 && lineHasEventLayer(line, index)) {
        eventLayers = true;
      }
      collectEvents(layer);
    });
    if (lineHasExtendedEvents(line)) {
      extendedEvents = true;
      collectEvents(line.extended);
    }
  }
  return { fields, eventLayers, extendedEvents };
}

function projectSchema(document: ChartSchemaDocument, chart: Chart | null): ChartSchemaDocument {
  if (document.id !== "chart") {
    return document;
  }
  const present = presentSchema(chart);
  const jsonSchema = structuredClone(document.jsonSchema) as {
    $defs?: Record<string, { properties?: Record<string, unknown> }>;
  };
  const defs = jsonSchema.$defs;
  if (!defs) {
    return document;
  }
  const removeAbsent = (
    target: Record<string, unknown> | undefined,
    features: Readonly<Record<string, EditingFeature>>,
  ): void => {
    if (!target) {
      return;
    }
    for (const field of Object.keys(features)) {
      if (!present.fields.has(field)) {
        delete target[field];
      }
    }
  };
  removeAbsent(defs.Note?.properties, NOTE_FIELD_FEATURES);
  removeAbsent(defs.Event?.properties, EVENT_FIELD_FEATURES);
  removeAbsent(defs.JudgeLine?.properties, LINE_FIELD_FEATURES);
  if (!present.eventLayers) {
    delete defs.JudgeLine?.properties?.eventLayers;
  }
  if (!present.extendedEvents) {
    delete defs.JudgeLine?.properties?.extended;
    for (const track of EXTENDED_TYPES) {
      delete defs.EventLayer?.properties?.[track];
    }
  }
  return deepFreeze({ ...document, jsonSchema });
}

function mapResult<T, R>(result: ApiResult<T>, project: (value: T) => R): ApiResult<R> {
  return result.ok ? { ok: true, value: project(result.value) } : result;
}

/** Build the AI-visible chart handle on top of the mounted chart API. */
export function createAiChartView(base: ReduxApi["chart"]): ReduxApi["chart"] {
  const view: ReduxApi["chart"] = {
    ...base,
    schema(kind = "chart") {
      const snapshot = base.snapshot();
      const chart = snapshot.ok && snapshot.value ? (snapshot.value as Chart) : null;
      return mapResult(base.schema(kind), (document) => projectSchema(document, chart));
    },
    snapshot() {
      return mapResult(base.snapshot(), (chart) => (chart ? projectChart(chart) : chart));
    },
    lines() {
      return mapResult(base.lines(), (lines) =>
        lines.map((line) => projectAiLine(line as JudgeLine)),
      );
    },
    line(id) {
      return mapResult(base.line(id), (line) => (line ? projectAiLine(line as JudgeLine) : line));
    },
    lineSummaries() {
      return mapResult(base.lineSummaries(), (summaries) => summaries.map(projectLineSummary));
    },
    notes() {
      return mapResult(base.notes(), (notes) => notes.map(projectNoteRef));
    },
    note(id) {
      return mapResult(base.note(id), (ref) => (ref ? projectNoteRef(ref) : ref));
    },
    events() {
      return mapResult(base.events(), (events) => events.map(projectEventRef));
    },
    event(id) {
      return mapResult(base.event(id), (ref) => (ref ? projectEventRef(ref) : ref));
    },
    read<Collection extends ChartReadCollection>(
      collection: Collection,
      options?: Parameters<ReduxApi["chart"]["read"]>[1],
    ) {
      return mapResult(base.read(collection, options), (page) => projectPage(page, collection));
    },
    readAll<Collection extends ChartReadCollection>(
      collection: Collection,
      options?: Parameters<ReduxApi["chart"]["readAll"]>[1],
    ) {
      return mapResult(base.readAll(collection, options), (items) =>
        items.map((item) => projectItem(collection, item)),
      );
    },
  };
  return Object.freeze(view);
}

function projectItem<Collection extends ChartReadCollection>(
  collection: Collection,
  item: ChartReadItem<Collection>,
): ChartReadItem<Collection> {
  switch (collection) {
    case "lines":
      return projectAiLine(item as JudgeLine) as ChartReadItem<Collection>;
    case "notes":
      return projectNoteRef(item as ChartNoteReadRef) as ChartReadItem<Collection>;
    case "events":
      return projectEventRef(item as ChartEventReadRef) as ChartReadItem<Collection>;
    default:
      return item;
  }
}

function projectPage<Collection extends ChartReadCollection>(
  page: ChartReadPage<ChartReadItem<Collection>>,
  collection: Collection,
): ChartReadPage<ChartReadItem<Collection>> {
  if (page.status !== "ok") {
    return page;
  }
  return deepFreeze({
    ...page,
    items: page.items.map((item) => projectItem(collection, item)),
  });
}

function projectLineSummary(summary: ChartReadLineSummary): ChartReadLineSummary {
  if (summary.parentId !== null) {
    return deepFreeze(summary);
  }
  const copy = { ...summary } as Record<string, unknown>;
  delete copy.father;
  delete copy.parentId;
  return deepFreeze(copy as unknown as ChartReadLineSummary);
}
