/** Owns the core declarative script-node catalogue shared by the editor and tests. */
import { memberExpression } from "./scriptBlocks.ts";
import type { ExtensionCapability } from "./capabilities.ts";
import type {
  BatchEditStep,
  BlockAreaStep,
  CreateObjectStep,
  ExtensionScriptStep,
  IfStep,
  NoticeStep,
  ShaderEffectStep,
  StepSchemaField,
} from "./steps.ts";

export {
  BUILTIN_SCRIPT_TEMPLATES,
  SPLIT_LINE_SCRIPT_TEMPLATE,
  createForkableScriptTemplate,
  getBuiltinScriptTemplate,
  type BuiltinScriptTemplate,
} from "./scriptTemplates.ts";

/** Palette groups exposed by the product-owned script editor. */
export type ScriptNodeCategory = "notes" | "events" | "control" | "other";

/** One public API path and the visual-editor status assigned to it. */
export interface ScriptApiMapping {
  readonly path: string;
  readonly status: "supported" | "host-only" | "deferred";
  readonly capabilities: readonly ExtensionCapability[];
}

/** The small, framework-free interface used by the React palette adapter. */
export interface ScriptNodeDefinition {
  readonly id: string;
  readonly category: ScriptNodeCategory;
  readonly labelKey: string;
  readonly capabilities: readonly ExtensionCapability[];
  readonly create: () => ExtensionScriptStep;
}

function assignment(kind: "lines" | "notes" | "events"): ExtensionScriptStep {
  const object = kind;
  const binding = kind === "lines" ? "line" : kind === "notes" ? "note" : "event";
  const fieldName = kind === "lines" ? "Name" : kind === "notes" ? "positionX" : "startTime";
  const defaultValue = kind === "lines" ? "" : kind === "notes" ? 0 : [0, 0, 1];
  return {
    op: "forEach",
    source: {
      kind: "member",
      receiver: { kind: "selection" },
      name: object,
    },
    binding,
    steps: [
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "identifier", name: binding },
          name: fieldName,
        },
        value: defaultValue,
      },
    ],
  };
}

function notice(): NoticeStep {
  return { op: "notice", message: "" };
}

function conditional(): IfStep {
  return {
    op: "if",
    condition: {
      source: "selection",
      kind: "notes",
      test: "count",
      operator: "greater",
      value: 0,
    },
    then: [assignment("notes")],
  };
}

/** One filled record field, as the palette's default node spells it. */
function field(name: string, value: StepSchemaField["value"]): StepSchemaField {
  return { field: name, value };
}

/** Return the clean default binding name for the object created by a palette step. */
function generatedCreateBinding(object: "notes" | "events"): string {
  return object === "notes" ? "newNote" : "newEvent";
}

/** Read one field of the loop-bound object, so a patch or delete addresses it by id. */
function boundId(object: "lines" | "notes" | "events", binding: string) {
  return memberExpression("id", object, binding);
}

/**
 * The default note insert: one note on every selected judge line.
 *
 * The wrapper is what makes the added node runnable as it stands — an insert has
 * to name the line it belongs to, and a selection is the only line list a fresh
 * program has.
 */
function createNote(): ExtensionScriptStep {
  const create: CreateObjectStep = {
    op: "create",
    object: "notes",
    binding: generatedCreateBinding("notes"),
    fields: [
      field("lineId", memberExpression("id", "lines", "line")),
      field("type", 1),
      field("startTime", [0, 0, 1]),
      field("endTime", [0, 0, 1]),
      field("positionX", 0),
    ],
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
    binding: "line",
    steps: [create],
  };
}

/** The default event insert: one event on every selected judge line. */
function createEvent(): ExtensionScriptStep {
  const create: CreateObjectStep = {
    op: "create",
    object: "events",
    binding: generatedCreateBinding("events"),
    fields: [
      field("lineId", memberExpression("id", "lines", "line")),
      field("eventType", "moveXEvents"),
      field("startTime", [0, 0, 1]),
      field("endTime", [1, 0, 1]),
      field("start", 0),
      field("end", 0),
    ],
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
    binding: "line",
    steps: [create],
  };
}

/** The default removal: every selected event. */
function deleteEvents(): ExtensionScriptStep {
  return deleteObjects("events", "event");
}

function deleteNotes(): ExtensionScriptStep {
  return deleteObjects("notes", "note");
}

function deleteObjects(object: "lines" | "notes" | "events", binding: string): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: object },
    binding,
    steps: [{ op: "delete", object, id: boundId(object, binding) }],
  };
}

/** Create one root shader event entry. */
function shaderEvent(): ShaderEffectStep {
  return {
    op: "shaderEvent",
    action: "create",
    shader: "chromatic",
    line: 0,
    startTime: [0, 0, 1],
    endTime: [4, 0, 1],
  };
}

/** Create one root chart effect entry. */
function effect(): ShaderEffectStep {
  return {
    op: "effect",
    action: "create",
    shader: "glitch",
    line: 0,
    startTime: [0, 0, 1],
    endTime: [4, 0, 1],
  };
}

/** Create one native noise-area (`blockAreaList`) step. */
function blockArea(): BlockAreaStep {
  return {
    op: "blockArea",
    action: "create",
    fields: [
      { field: "Name", value: "Noise Area" },
      { field: "width", value: 300 },
      { field: "height", value: 300 },
    ],
  };
}

/** Create a structured batch edit step with a typed note target by default. */
function batchEdit(): BatchEditStep {
  return {
    op: "batchEdit",
    target: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    recipe: {
      mode: "edit",
      field: "positionX",
      operation: "By",
      lower: "0",
      upper: "0",
      easingType: 1,
      cycle: "1",
      disturbance: "0",
      eventApplicationMode: "per-line",
      eventTypes: [],
    },
  };
}

/** Every node that can currently be created from the visual editor palette. */
export const SCRIPT_NODE_REGISTRY: readonly ScriptNodeDefinition[] = Object.freeze([
  {
    id: "notice",
    category: "control",
    labelKey: "workspace.scripts.studio.node.notice",
    capabilities: ["ui.notice"],
    create: notice,
  },
  {
    id: "create-note",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.createNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: createNote,
  },
  {
    id: "create-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.createEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: createEvent,
  },
  {
    id: "update-note",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.updateNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("notes"),
  },
  {
    id: "update-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.updateEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("events"),
  },
  {
    id: "delete-notes",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.deleteNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: deleteNotes,
  },
  {
    id: "delete-events",
    category: "events",
    labelKey: "workspace.scripts.studio.node.deleteEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: deleteEvents,
  },
  {
    id: "if",
    category: "control",
    labelKey: "workspace.scripts.studio.node.if",
    capabilities: ["selection.read"],
    create: conditional,
  },
  {
    id: "repeat",
    category: "control",
    labelKey: "workspace.scripts.studio.node.repeat",
    capabilities: [],
    create: (): ExtensionScriptStep => ({ op: "repeat", count: 2, steps: [assignment("notes")] }),
  },
  {
    id: "forEach",
    category: "control",
    labelKey: "workspace.scripts.studio.node.forEach",
    capabilities: ["chart.read"],
    create: (): ExtensionScriptStep => ({
      op: "forEach",
      source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
      binding: "note",
      steps: [],
    }),
  },
  {
    id: "define-variable",
    category: "control",
    labelKey: "workspace.scripts.studio.node.defineVariable",
    capabilities: [],
    create: (): ExtensionScriptStep => ({ op: "define", name: "value", value: 0 }),
  },
  {
    id: "set-variable",
    category: "control",
    labelKey: "workspace.scripts.studio.node.setVariable",
    capabilities: ["chart.read"],
    create: (): ExtensionScriptStep => ({ op: "set", name: "value", value: 0 }),
  },
  {
    id: "shader-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.shaderEvent",
    capabilities: ["chart.read", "chart.write"],
    create: shaderEvent,
  },
  {
    id: "effect",
    category: "events",
    labelKey: "workspace.scripts.studio.node.effect",
    capabilities: ["chart.read", "chart.write"],
    create: effect,
  },
  {
    id: "block-area",
    category: "events",
    labelKey: "workspace.scripts.studio.node.blockArea",
    capabilities: ["chart.read", "chart.write"],
    create: blockArea,
  },
  {
    id: "batch-edit",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.batchEdit",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: batchEdit,
  },
  {
    id: "goto",
    category: "control",
    labelKey: "workspace.scripts.studio.node.goto",
    capabilities: [],
    create: (): ExtensionScriptStep => ({ op: "goto", target: "" }),
  },
]);

/** Inventory of the public chart-script seam, including intentionally deferred host APIs. */
export const SCRIPT_API_MAPPING: readonly ScriptApiMapping[] = Object.freeze([
  { path: "chart.state", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.range", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.read", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.resources", status: "deferred", capabilities: ["chart.read"] },
  { path: "chart.lineGroups", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.bpmList", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.markers", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.effects", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.shaderEvents", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.blockAreas", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.blockArea", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.line", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.parentId", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.note", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.event", status: "supported", capabilities: ["chart.read"] },
  { path: "selection.state", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.lines", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.notes", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.events", status: "supported", capabilities: ["selection.read"] },
  { path: "transaction.write.apply", status: "supported", capabilities: ["chart.write"] },
  { path: "transaction.write.preview", status: "supported", capabilities: ["chart.write"] },
  { path: "document", status: "host-only", capabilities: ["document.read"] },
  { path: "playback", status: "host-only", capabilities: ["playback.read"] },
  { path: "sidebar", status: "host-only", capabilities: ["ui.sidebar"] },
  { path: "toolbar", status: "host-only", capabilities: ["ui.toolbar"] },
  { path: "project", status: "host-only", capabilities: ["project.read"] },
]);
