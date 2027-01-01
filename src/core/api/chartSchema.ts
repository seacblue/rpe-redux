/* eslint-disable max-lines -- the public chart and transaction schema stay versioned together. */
/**
 * Machine-readable chart schema for agents and host tooling.
 *
 * The public chart facade, the guide, and MCP all describe the same RPE chart
 * shape. Keeping the JSON Schema here gives those surfaces one source of truth
 * instead of another hand-written TypeScript excerpt.
 */
import { EVENT_TYPES, EXTENDED_TYPES, EVENT_TRACKS } from "../global/chart/chartVocabulary.ts";
import {
  EASING_TYPE_GUIDE,
  EASING_TYPE_IDS,
  EASING_TYPE_MAX,
  EASING_TYPE_MIN,
} from "../utils/easing.ts";
import { scriptSchemaDocument } from "./scriptSchema.ts";

const EASING_TYPE_ENUM = Object.freeze([...EASING_TYPE_IDS]);
const EASING_TYPE_DESCRIPTION =
  `RPE easing preset ${EASING_TYPE_MIN}-${EASING_TYPE_MAX}: ${EASING_TYPE_GUIDE}. ` +
  `"Out" presets start fast and settle, "In" presets start slow, and "InOut" presets blend both. ` +
  `Ids outside the range render as Linear (1).`;

/** Schema documents currently published by `redux.schema.get`. */
export type ChartSchemaKind = "chart" | "transaction" | "script";

/** One versioned schema document with examples and authoring notes. */
export interface ChartSchemaDocument {
  readonly id: ChartSchemaKind;
  readonly version: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
  readonly examples: readonly unknown[];
  readonly notes: readonly string[];
}

const BEAT_SCHEMA = Object.freeze({
  type: "array",
  prefixItems: [{ type: "number" }, { type: "integer" }, { type: "integer" }],
  minItems: 3,
  maxItems: 3,
  items: false,
  description: "Reduced beat triple [whole, numerator, denominator].",
});

const EVENT_VALUE_SCHEMA = Object.freeze({
  description: "Number, colour array, text template, or opaque shader payload.",
  oneOf: [
    { type: "number" },
    { type: "array", items: { type: "number" } },
    { type: "string" },
    { type: "null" },
    { type: "object" },
  ],
});

const EVENT_LAYER_SCHEMA = Object.freeze({
  description: `Base layers 0-3 hold ${EVENT_TYPES.join(", ")}. Extended tracks (${EXTENDED_TYPES.join(", ")}) live in the line's extended layer: omit layer or pass "extended", never a number.`,
  oneOf: [{ type: "integer", minimum: 0, maximum: 3 }, { const: "extended" }],
});

const OBJECT_UPDATE_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["id", "patch"],
  properties: {
    id: { type: "string" },
    patch: { type: "object", additionalProperties: true },
  },
});

const EVENT_INSERT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["eventType", "event"],
  properties: {
    lineId: {
      type: "string",
      description: "Owning judge line id; use lineIndex when the id is unknown.",
    },
    lineIndex: { type: "integer", minimum: 0 },
    eventType: { type: "string", enum: [...EVENT_TRACKS] },
    layer: EVENT_LAYER_SCHEMA,
    event: {
      type: "object",
      additionalProperties: true,
      required: ["startTime", "endTime"],
      properties: {
        id: { type: "string", description: "Optional; the editor assigns an id when omitted." },
        startTime: { $ref: "#/$defs/Beat" },
        endTime: { $ref: "#/$defs/Beat" },
        start: { description: "Track value at startTime; defaults to 0." },
        end: { description: "Track value at endTime; defaults to 0." },
        easingType: {
          type: "integer",
          enum: EASING_TYPE_ENUM,
          description: EASING_TYPE_DESCRIPTION,
        },
        easingLeft: { type: "number" },
        easingRight: { type: "number" },
        bezier: { oneOf: [{ type: "number" }, { type: "boolean" }] },
        bezierPoints: { type: "array", items: { type: "number" } },
        linkgroup: { type: "number" },
        font: { type: "string" },
      },
    },
  },
});

const NOTE_INSERT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["note"],
  properties: {
    lineId: {
      type: "string",
      description: "Owning judge line id; use lineIndex when the id is unknown.",
    },
    lineIndex: { type: "integer", minimum: 0 },
    note: {
      type: "object",
      additionalProperties: true,
      required: ["type", "startTime", "endTime"],
      properties: {
        id: { type: "string", description: "Optional; the editor assigns an id when omitted." },
        type: {
          type: "integer",
          enum: [1, 2, 3, 4],
          description: "1 tap, 2 hold, 3 flick, 4 drag.",
        },
        startTime: { $ref: "#/$defs/Beat" },
        endTime: { $ref: "#/$defs/Beat" },
        positionX: { type: "number", description: "Chart units from -675 (left) to 675 (right)." },
        above: { oneOf: [{ type: "number" }, { type: "string" }, { type: "null" }] },
        isFake: { type: "number" },
        speed: { type: "number" },
        size: { type: "number" },
        yOffset: { type: "number" },
        visibleTime: { type: "number" },
        alpha: { type: "number" },
        color: { type: "array", items: { type: "number" } },
      },
    },
  },
});

const LINE_INSERT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["line"],
  properties: {
    line: {
      type: "object",
      additionalProperties: true,
      description:
        "Line fields to create; id is optional. Editable fields include Name, Texture, Group, father, isCover, isGif, zOrder, anchor, bpmfactor, rotateWithFather, and the control-point arrays.",
    },
  },
});

const EVENT_MOVE_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["id"],
  properties: {
    id: { type: "string" },
    lineId: { type: "string" },
    lineIndex: { type: "integer", minimum: 0 },
    eventType: { type: "string", enum: [...EVENT_TRACKS] },
    layer: EVENT_LAYER_SCHEMA,
    patch: { type: "object", additionalProperties: true },
  },
});

const NOTE_MOVE_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["id"],
  properties: {
    id: { type: "string" },
    lineId: { type: "string" },
    lineIndex: { type: "integer", minimum: 0 },
    patch: { type: "object", additionalProperties: true },
  },
});

const BLOCK_AREA_POINT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["x", "y"],
  properties: {
    x: { type: "number" },
    y: { type: "number" },
  },
  description: "2D coordinate point in RPE pixels.",
});

const BLOCK_AREA_INTERVAL_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["startTime", "endTime"],
  properties: {
    startTime: { $ref: "#/$defs/Beat" },
    endTime: { $ref: "#/$defs/Beat" },
    readyFlash: {
      oneOf: [{ type: "number", minimum: 0 }, { type: "boolean" }],
      description:
        "Lead-in flash before startTime in seconds, or a boolean (default 0.5s when omitted or true; false disables).",
    },
  },
  description: "One activation window during which a noise block area is active.",
});

const BLOCK_AREA_EVENT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["startTime", "endTime", "start", "end"],
  properties: {
    id: { type: "string", description: "Optional; the editor assigns an id when omitted." },
    startTime: { $ref: "#/$defs/Beat" },
    endTime: { $ref: "#/$defs/Beat" },
    start: {
      type: "number",
      description:
        "Numeric track value at startTime. On scaleXEvents/scaleYEvents this is a multiplier relative to the base box width/height (default 1), not pixels unless the box is a 1x1 unit square.",
    },
    end: {
      type: "number",
      description:
        "Numeric track value at endTime. On scaleXEvents/scaleYEvents this is a multiplier relative to the base box width/height (default 1), not pixels unless the box is a 1x1 unit square.",
    },
    easingType: {
      type: "integer",
      enum: EASING_TYPE_ENUM,
      description: EASING_TYPE_DESCRIPTION,
    },
    easingLeft: { type: "number" },
    easingRight: { type: "number" },
    bezier: { oneOf: [{ type: "number" }, { type: "boolean" }] },
    bezierPoints: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 },
    anchor: { $ref: "#/$defs/BlockAreaPoint" },
    transformStart: { type: "number" },
    transformEnd: { type: "number" },
    transformStep: { type: "boolean" },
  },
  description: "One numeric transform event on a noise block area.",
});

const BLOCK_AREA_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["bottomLeft", "topRight", "appearTime", "disappearTime"],
  properties: {
    id: { type: "string", description: "Optional; the editor assigns an id when omitted." },
    Group: {
      oneOf: [{ type: "number" }, { type: "string" }],
      description: "Redux-owned flat folder index for editor organization.",
    },
    Name: { type: "string" },
    color: {
      description:
        "Optional #RRGGBB hex string, RGB numeric array (0..1 or 0..255), { r, g, b } object, or null.",
      oneOf: [
        { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
        { type: "array", items: { type: "number" }, minItems: 3 },
        {
          type: "object",
          required: ["r", "g", "b"],
          additionalProperties: true,
          properties: {
            r: { type: "number" },
            g: { type: "number" },
            b: { type: "number" },
          },
        },
        { type: "null" },
      ],
    },
    bottomLeft: { $ref: "#/$defs/BlockAreaPoint" },
    topRight: { $ref: "#/$defs/BlockAreaPoint" },
    appearTime: { $ref: "#/$defs/Beat" },
    disappearTime: {
      $ref: "#/$defs/Beat",
      description:
        'Disappear beat. The default open-ended sentinel [1000000, 0, 1] matches any beat window on chart.read("blockAreas").',
    },
    activeIntervals: { type: "array", items: { $ref: "#/$defs/BlockAreaInterval" } },
    isInvert: {
      type: "boolean",
      description: "Invert the noise mask inside this area. Use isInvert, never isSubtract.",
    },
    moveXEvents: { type: "array", items: { $ref: "#/$defs/BlockAreaEvent" } },
    moveYEvents: { type: "array", items: { $ref: "#/$defs/BlockAreaEvent" } },
    rotateEvents: { type: "array", items: { $ref: "#/$defs/BlockAreaEvent" } },
    scaleXEvents: {
      type: "array",
      items: { $ref: "#/$defs/BlockAreaEvent" },
      description:
        "Horizontal scale multiplier relative to the base box width (default 1), not pixels unless the box is a 1x1 unit square.",
    },
    scaleYEvents: {
      type: "array",
      items: { $ref: "#/$defs/BlockAreaEvent" },
      description:
        "Vertical scale multiplier relative to the base box height (default 1), not pixels unless the box is a 1x1 unit square.",
    },
  },
  description:
    "Native noise block area stored in chart.blockAreaList. Always use isInvert (never isSubtract).",
});

const BLOCK_AREA_PATCH_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  properties: BLOCK_AREA_SCHEMA.properties,
  description:
    "Partial noise block area fields to update; id stays immutable and unknown fields are kept. Use isInvert (never isSubtract).",
});

const MEDIA_ELEMENT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["position", "rotation", "scale"],
  properties: {
    id: { type: "string", description: "Optional; the editor assigns an id when omitted." },
    Group: {
      oneOf: [{ type: "number" }, { type: "string" }],
      description: "Redux-owned flat folder index for editor organization.",
    },
    Name: { type: "string" },
    assetName: { type: "string", description: "Chart-relative png, jpg, jpeg, or gif resource." },
    source: { type: "string", description: "Compatibility alias for assetName." },
    Texture: { type: "string", description: "Media texture alias kept in sync with assetName." },
    attachUI: { type: "string", description: "Optional game-UI binding." },
    position: {
      type: "object",
      required: ["x", "y"],
      additionalProperties: true,
      properties: { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } },
    },
    rotation: { type: "number" },
    scale: {
      type: "object",
      required: ["x", "y"],
      additionalProperties: true,
      properties: { x: { type: "number" }, y: { type: "number" } },
    },
  },
  description:
    "Placed image/media content stored in chart.mediaElementList; media elements do not own notes or noise-area timing windows.",
});

const MEDIA_ELEMENT_PATCH_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  properties: MEDIA_ELEMENT_SCHEMA.properties,
  description:
    "Partial media-element fields to update; id stays immutable and notes are forbidden.",
});

const CHART_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rpe-redux.local/schema/chart@1",
  title: "RPE Redux chart",
  type: "object",
  required: ["META", "BPMList"],
  additionalProperties: true,
  properties: {
    META: { $ref: "#/$defs/ChartMeta" },
    BPMList: { type: "array", items: { $ref: "#/$defs/BpmEntry" } },
    chartTime: { type: "number" },
    judgeLineGroup: { type: "array", items: { type: "string" } },
    reduxNoiseAreaGroups: {
      type: "array",
      items: { type: "string" },
      description: "Redux-owned flat folder names for noise areas.",
    },
    reduxMediaElementGroups: {
      type: "array",
      items: { type: "string" },
      description: "Redux-owned flat folder names for media elements.",
    },
    multiLineString: { type: "string" },
    judgeLineList: { type: "array", items: { $ref: "#/$defs/JudgeLine" } },
    blockAreaList: {
      type: "array",
      items: { $ref: "#/$defs/BlockArea" },
      description: "Native noise block areas; legacy noise lines migrate into this list on open.",
    },
    mediaElementList: {
      type: "array",
      items: { $ref: "#/$defs/MediaElement" },
      description: "Placed media content; media elements do not own notes.",
    },
  },
  $defs: {
    Beat: BEAT_SCHEMA,
    BlockAreaPoint: BLOCK_AREA_POINT_SCHEMA,
    BlockAreaInterval: BLOCK_AREA_INTERVAL_SCHEMA,
    BlockAreaEvent: BLOCK_AREA_EVENT_SCHEMA,
    BlockArea: BLOCK_AREA_SCHEMA,
    MediaElement: MEDIA_ELEMENT_SCHEMA,
    ChartMeta: {
      type: "object",
      additionalProperties: true,
      properties: {
        RPEVersion: { type: "number" },
        ReduxVersion: { type: "string" },
        id: { type: "string" },
        name: { type: "string" },
        composer: { type: "string" },
        charter: { type: "string" },
        illustration: { type: "string" },
        level: { type: "string" },
        song: { type: "string" },
        background: { type: "string" },
        offset: { type: "number" },
        numOfNotes: { type: "number" },
      },
    },
    BpmEntry: {
      type: "object",
      required: ["bpm", "startTime"],
      additionalProperties: true,
      properties: {
        bpm: { type: "number" },
        startTime: { $ref: "#/$defs/Beat" },
      },
    },
    ControlPoint: {
      type: "object",
      additionalProperties: true,
      properties: {
        x: { type: "number" },
        alpha: { type: "number" },
        pos: { type: "number" },
        size: { type: "number" },
        skew: { type: "number" },
        y: { type: "number" },
        easing: { type: "number" },
      },
    },
    Note: {
      type: "object",
      required: ["type", "startTime", "endTime"],
      additionalProperties: true,
      properties: {
        id: { type: "string" },
        type: { type: "integer", description: "1 tap, 2 hold, 3 flick, 4 drag." },
        startTime: { $ref: "#/$defs/Beat" },
        endTime: { $ref: "#/$defs/Beat" },
        positionX: { type: "number" },
        above: { oneOf: [{ type: "number" }, { type: "string" }, { type: "null" }] },
        isFake: { type: "number" },
        speed: { type: "number" },
        size: { type: "number" },
        yOffset: { type: "number" },
        visibleTime: { type: "number" },
        alpha: { type: "number" },
        color: { type: "array", items: { type: "number" } },
      },
    },
    Event: {
      type: "object",
      required: ["startTime", "endTime", "start", "end"],
      additionalProperties: true,
      properties: {
        id: { type: "string" },
        startTime: { $ref: "#/$defs/Beat" },
        endTime: { $ref: "#/$defs/Beat" },
        start: { $ref: "#/$defs/EventValue" },
        end: { $ref: "#/$defs/EventValue" },
        easingType: {
          type: "integer",
          enum: EASING_TYPE_ENUM,
          description: EASING_TYPE_DESCRIPTION,
        },
        easingLeft: { type: "number" },
        easingRight: { type: "number" },
        bezier: { oneOf: [{ type: "number" }, { type: "boolean" }] },
        bezierPoints: { type: "array", items: { type: "number" } },
        linkgroup: { type: "number" },
        font: { type: "string" },
      },
    },
    EventValue: EVENT_VALUE_SCHEMA,
    EventLayer: {
      type: "object",
      additionalProperties: {
        type: "array",
        items: { $ref: "#/$defs/Event" },
      },
      properties: {
        moveXEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        moveYEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        rotateEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        alphaEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        speedEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        scaleXEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        scaleYEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        colorEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        paintEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        textEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        inclineEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
        gifEvents: { type: "array", items: { $ref: "#/$defs/Event" } },
      },
    },
    JudgeLine: {
      type: "object",
      additionalProperties: true,
      properties: {
        id: { type: "string" },
        Name: { type: "string" },
        Group: { oneOf: [{ type: "number" }, { type: "string" }] },
        Texture: { type: "string" },
        bpmfactor: { type: "number" },
        father: { oneOf: [{ type: "number" }, { type: "string" }, { type: "null" }] },
        rotateWithFather: { type: "boolean" },
        isCover: { type: "number" },
        zOrder: { type: "number" },
        anchor: { type: "array", items: { type: "number" } },
        isGif: { type: "boolean" },
        attachUI: { type: "string" },
        notes: { type: "array", items: { $ref: "#/$defs/Note" } },
        numOfNotes: { type: "number" },
        eventLayers: {
          type: "array",
          items: { oneOf: [{ $ref: "#/$defs/EventLayer" }, { type: "null" }] },
        },
        extended: { $ref: "#/$defs/EventLayer" },
        alphaControl: { type: "array", items: { $ref: "#/$defs/ControlPoint" } },
        posControl: { type: "array", items: { $ref: "#/$defs/ControlPoint" } },
        sizeControl: { type: "array", items: { $ref: "#/$defs/ControlPoint" } },
        skewControl: { type: "array", items: { $ref: "#/$defs/ControlPoint" } },
        yControl: { type: "array", items: { $ref: "#/$defs/ControlPoint" } },
      },
    },
  },
});

const TRANSACTION_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rpe-redux.local/schema/transaction@1",
  title: "RPE Redux chart transaction",
  description:
    "One atomic chart transaction. `expectedGeneration` inside this request is an optional guard; the tool-level `expectedChartFingerprint` is an independent guard. When both are supplied, both must match or the edit is rejected. Use only the documented top-level sections to edit the chart.",
  type: "object",
  additionalProperties: true,
  $defs: {
    Beat: BEAT_SCHEMA,
    BlockAreaPoint: BLOCK_AREA_POINT_SCHEMA,
    BlockAreaInterval: BLOCK_AREA_INTERVAL_SCHEMA,
    BlockAreaEvent: BLOCK_AREA_EVENT_SCHEMA,
    BlockArea: BLOCK_AREA_SCHEMA,
    BlockAreaPatch: BLOCK_AREA_PATCH_SCHEMA,
    MediaElement: MEDIA_ELEMENT_SCHEMA,
    MediaElementPatch: MEDIA_ELEMENT_PATCH_SCHEMA,
    EventValue: EVENT_VALUE_SCHEMA,
    EventInsert: EVENT_INSERT_SCHEMA,
    NoteInsert: NOTE_INSERT_SCHEMA,
    ObjectUpdate: OBJECT_UPDATE_SCHEMA,
  },
  properties: {
    expectedGeneration: { type: "number" },
    label: { type: "string" },
    metadata: {
      type: "object",
      additionalProperties: true,
      description: "Partial META fields to patch; unknown format fields are kept.",
    },
    timing: {
      type: "object",
      additionalProperties: true,
      description: "timing.bpmList is the complete replacement tempo map, sorted by beat on apply.",
      properties: {
        bpmList: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: true,
            required: ["bpm", "startTime"],
            properties: {
              bpm: { type: "number" },
              startTime: { $ref: "#/$defs/Beat" },
            },
          },
        },
      },
    },
    lines: {
      type: "object",
      additionalProperties: true,
      description:
        "lines.insert takes { line }; lines.update takes { id, patch }; lines.delete takes line ids. Editable fields include Name, Texture, Group, father, isCover, isGif, zOrder, anchor, bpmfactor, rotateWithFather, and the control-point arrays.",
      properties: {
        insert: { type: "array", items: LINE_INSERT_SCHEMA },
        update: { type: "array", items: { $ref: "#/$defs/ObjectUpdate" } },
        delete: { type: "array", items: { type: "string" } },
      },
    },
    lineGroups: {
      type: "object",
      additionalProperties: true,
      description:
        "lineGroups.create takes { name }; lineGroups.assign takes { group, lineIds? | lineIndices? }.",
    },
    notes: {
      type: "object",
      additionalProperties: true,
      description:
        "notes.insert appends a note to a line; notes.update patches by id; notes.move re-targets an existing note; notes.delete removes ids.",
      properties: {
        insert: { type: "array", items: { $ref: "#/$defs/NoteInsert" } },
        update: { type: "array", items: { $ref: "#/$defs/ObjectUpdate" } },
        move: { type: "array", items: NOTE_MOVE_SCHEMA },
        delete: { type: "array", items: { type: "string" } },
      },
    },
    events: {
      type: "object",
      additionalProperties: true,
      description:
        "events.insert appends an event to a track; events.update patches by id; events.move re-targets line, layer, or track; events.delete removes ids.",
      properties: {
        insert: { type: "array", items: { $ref: "#/$defs/EventInsert" } },
        update: { type: "array", items: { $ref: "#/$defs/ObjectUpdate" } },
        move: { type: "array", items: EVENT_MOVE_SCHEMA },
        delete: { type: "array", items: { type: "string" } },
      },
    },
    shaderEvents: {
      type: "object",
      additionalProperties: true,
      description: "Root shader event insert/update/delete.",
    },
    effects: {
      type: "object",
      additionalProperties: true,
      description: "Root effect insert/update/delete.",
    },
    blockAreas: {
      type: "object",
      additionalProperties: true,
      description:
        'Native noise block area insert/update/delete on chart.blockAreaList. scaleXEvents/scaleYEvents are multipliers relative to the base box width/height (default 1), not pixels unless using a 1x1 unit box. Always use isInvert (never isSubtract). readyFlash is in seconds or boolean (default 0.5s). chart.read("blockAreas") beat windows match appearTime..disappearTime, so the default open sentinel [1000000,0,1] hits every window.',
      properties: {
        insert: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["area"],
            properties: {
              area: { $ref: "#/$defs/BlockArea" },
            },
          },
        },
        update: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["patch"],
            anyOf: [{ required: ["id"] }, { required: ["index"] }],
            properties: {
              id: { type: "string" },
              index: { type: "integer", minimum: 0 },
              patch: { $ref: "#/$defs/BlockAreaPatch" },
            },
          },
        },
        delete: {
          type: "array",
          items: { oneOf: [{ type: "string" }, { type: "integer", minimum: 0 }] },
        },
      },
    },
    mediaElements: {
      type: "object",
      additionalProperties: true,
      description: "Atomic insert/update/delete operations on chart.mediaElementList.",
      properties: {
        insert: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["mediaElement"],
            properties: { mediaElement: { $ref: "#/$defs/MediaElement" } },
          },
        },
        update: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "patch"],
            properties: {
              id: { type: "string" },
              patch: { $ref: "#/$defs/MediaElementPatch" },
            },
          },
        },
        delete: { type: "array", items: { type: "string" } },
      },
    },
    markers: {
      type: "object",
      additionalProperties: true,
      description: "Timeline marker insert/update/delete.",
    },
    curveNotes: { type: "array", items: { type: "object", additionalProperties: true } },
  },
});

/** Return one versioned schema document. */
export function chartSchema(kind: ChartSchemaKind = "chart"): ChartSchemaDocument {
  if (kind === "script") {
    return scriptSchemaDocument;
  }
  if (kind === "chart") {
    return Object.freeze({
      id: "chart",
      version: "rpe@1",
      jsonSchema: CHART_SCHEMA,
      examples: Object.freeze([
        {
          META: { name: "Untitled", offset: 0, RPEVersion: 200 },
          BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
          judgeLineList: [],
        },
      ]),
      notes: Object.freeze([
        "Beats are reduced [whole, numerator, denominator] triples.",
        "META and each line/note/event keep RPE field spelling such as Name, Texture, and Group.",
        "Shader paint payloads and attachUI values are intentionally opaque; copy existing values instead of inventing them.",
        "Unknown extra fields are preserved; the schema allows additionalProperties for format compatibility.",
        "Base event layers hold moveXEvents, moveYEvents, rotateEvents, alphaEvents, and speedEvents; scaleXEvents, scaleYEvents, colorEvents, paintEvents, textEvents, inclineEvents, and gifEvents live under line.extended.",
        "Beat/seconds windows on chart reads use overlap tests: every note or event whose span intersects the closed window is returned, even when it extends outside the requested bounds.",
        "Each base layer samples alphaEvents independently in 0–255 units; a missing track contributes 0, a track holds its final end value, and RPE extends the first event before its start. The line's alpha is the sum across all base layers clamped to 0–255; alphaControl multiplies note opacity by floor distance and never controls line visibility.",
        "On one line, layer, and event track, intervals must not overlap; adjacent endpoints are valid and zero-length events never overlap. Different layers are independent and additive where sampled; each speed layer contributes an integrated floor distance.",
        'Native noise block areas live in blockAreaList: scaleXEvents/scaleYEvents are multipliers relative to the base box width/height (default 1), not pixels unless the box is a 1x1 unit square; always use isInvert (never isSubtract); readyFlash is in seconds or boolean (default 0.5s when omitted or true; false disables); chart.read("blockAreas") time windows overlap appearTime..disappearTime, so the default open-ended sentinel [1000000,0,1] matches any window.',
        `easingType is an authored RPE preset: ${EASING_TYPE_DESCRIPTION}`,
      ]),
    });
  }
  if (kind === "transaction") {
    return Object.freeze({
      id: "transaction",
      version: "transaction@1",
      jsonSchema: TRANSACTION_SCHEMA,
      examples: Object.freeze([
        {
          label: "Rotate line 0 over one beat",
          events: {
            insert: [
              {
                lineIndex: 0,
                eventType: "rotateEvents",
                event: {
                  startTime: [400, 0, 1],
                  endTime: [401, 0, 1],
                  start: 0,
                  end: 8,
                  easingType: 8,
                },
              },
            ],
          },
        },
        {
          label: "Scale line 0 on the extended layer",
          events: {
            insert: [
              {
                lineIndex: 0,
                layer: "extended",
                eventType: "scaleXEvents",
                event: {
                  startTime: [400, 0, 1],
                  endTime: [401, 1, 2],
                  start: 1,
                  end: 1.12,
                  easingType: 1,
                },
              },
            ],
          },
        },
        { label: "Update metadata", metadata: { name: "Untitled" } },
      ]),
      notes: Object.freeze([
        "The top level groups operations by family: metadata, timing, lines, lineGroups, notes, events, shaderEvents, effects, blockAreas, markers, and curveNotes.",
        "notes.insert entries are { lineId | lineIndex, note }; events.insert entries are { lineId | lineIndex, eventType, layer?, event }. notes.update, events.update, and lines.update entries are { id, patch }; *.delete arrays hold object ids.",
        `eventType is one of ${EVENT_TRACKS.join(", ")}. ${EVENT_TYPES.join(", ")} use base layers 0-3 (default 0); extended tracks ${EXTENDED_TYPES.join(", ")} use no layer or "extended", never a number.`,
        "On one line, layer, and event track, intervals must not overlap; adjacent endpoints are valid and zero-length events never overlap. Different layers are independent and additive where sampled. Each base layer samples alphaEvents independently in 0–255 units; a missing track contributes 0, a track holds its final end value, and RPE extends the first event before its start. The rendered line alpha is the sum across base layers clamped to 0–255, while alphaControl only multiplies note opacity by floor distance.",
        `easingType is an authored RPE preset: ${EASING_TYPE_DESCRIPTION} start and end hold the track values; for a decelerating "out" settle choose an Out preset such as 4 (Quad Out), 8 (Cubic Out), 16 (Expo Out), or 24 (Elastic Out). Inspect nearby events with redux_read view="page" and reuse their field layout before inventing complex values.`,
        "Use expectedGeneration when the caller has already read a specific revision; stale fingerprints are rejected with conflict. expectedGeneration (inside request) and expectedChartFingerprint (tool argument) are independent guards: when both are supplied, both must match.",
        'For blockAreas, use native blockAreaList entries (legacy _reduxNoiseLine is migrated on open and rejected in AI writes). scaleXEvents/scaleYEvents are multipliers relative to the base box width/height (default 1), not pixels unless the box is a 1x1 unit square; always use isInvert (never isSubtract); readyFlash is in seconds or boolean (default 0.5s); chart.read("blockAreas") time windows overlap appearTime..disappearTime, so the default open-ended sentinel [1000000,0,1] matches any window.',
      ]),
    });
  }
  throw new RangeError(`Unknown chart schema kind: ${String(kind)}`);
}
