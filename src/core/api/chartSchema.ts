/**
 * Machine-readable chart schema for agents and host tooling.
 *
 * The public chart facade, the guide, and MCP all describe the same RPE chart
 * shape. Keeping the JSON Schema here gives those surfaces one source of truth
 * instead of another hand-written TypeScript excerpt.
 */

/** Schema documents currently published by `redux.chart.schema`. */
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
    multiLineString: { type: "string" },
    judgeLineList: { type: "array", items: { $ref: "#/$defs/JudgeLine" } },
    blockAreaList: { type: "array", items: { type: "object", additionalProperties: true } },
  },
  $defs: {
    Beat: BEAT_SCHEMA,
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
        easingType: { type: "number" },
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
  type: "object",
  additionalProperties: true,
  properties: {
    expectedGeneration: { type: "number" },
    label: { type: "string" },
    metadata: { type: "object", additionalProperties: true },
    timing: { type: "object", additionalProperties: true },
    lines: { type: "object", additionalProperties: true },
    lineGroups: { type: "object", additionalProperties: true },
    notes: { type: "object", additionalProperties: true },
    events: { type: "object", additionalProperties: true },
    shaderEvents: { type: "object", additionalProperties: true },
    effects: { type: "object", additionalProperties: true },
    blockAreas: { type: "object", additionalProperties: true },
    markers: { type: "object", additionalProperties: true },
    curveNotes: { type: "array", items: { type: "object", additionalProperties: true } },
    workspaceShaders: { type: "object", additionalProperties: true },
  },
});

const SCRIPT_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rpe-redux.local/schema/script@1",
  title: "RPE Redux declarative script",
  type: "object",
  additionalProperties: true,
  properties: {
    name: { type: "string" },
    steps: { type: "array", items: { $ref: "#/$defs/Step" } },
    program: { type: "object", additionalProperties: true },
    parameters: { type: "object", additionalProperties: true },
  },
  $defs: {
    Step: {
      type: "object",
      required: ["op"],
      additionalProperties: true,
      properties: {
        op: {
          type: "string",
          description:
            "Declarative operation name; use the Workbench step catalog for the current vocabulary.",
        },
      },
    },
  },
});

/** Return one versioned schema document. */
export function chartSchema(kind: ChartSchemaKind = "chart"): ChartSchemaDocument {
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
      ]),
    });
  }
  if (kind === "transaction") {
    return Object.freeze({
      id: "transaction",
      version: "transaction@1",
      jsonSchema: TRANSACTION_SCHEMA,
      examples: Object.freeze([
        { label: "Add one tap", notes: { insert: [] } },
        { label: "Update metadata", metadata: { name: "Untitled" } },
      ]),
      notes: Object.freeze([
        "The top level groups operations by family: metadata, timing, lines, lineGroups, notes, events, shaderEvents, effects, blockAreas, markers, curveNotes, workspaceShaders.",
        "Each operation group follows the transaction contract; inspect an existing preview result before applying.",
        "Use expectedGeneration when the caller has already read a specific revision.",
      ]),
    });
  }
  if (kind === "script") {
    return Object.freeze({
      id: "script",
      version: "script@1",
      jsonSchema: SCRIPT_SCHEMA,
      examples: Object.freeze([
        {
          name: "Shift selected notes",
          steps: [{ op: "assign", target: {}, value: 0 }],
        },
      ]),
      notes: Object.freeze([
        "A declarative script carries steps or a compiled program; steps are the editable source of truth.",
        "Step operations are intentionally open-ended here; use the Workbench catalog and compiler diagnostics for the exact vocabulary.",
        "Preview a script before saving or running it; the preview is detached and never mutates the live chart.",
      ]),
    });
  }
  throw new RangeError(`Unknown chart schema kind: ${String(kind)}`);
}
