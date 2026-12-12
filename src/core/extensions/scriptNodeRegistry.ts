/** Owns the declarative script-node catalogue shared by the editor and tests. */
import { memberExpression } from "./scriptBlocks.ts";
import type { ExtensionCapability } from "./capabilities.ts";
import type {
  AssignStep,
  CloneStep,
  CreateObjectStep,
  ExtensionScriptStep,
  IfStep,
  LineGroupStep,
  MarkerStep,
  MoveStep,
  NoticeStep,
  SelectStep,
  SetBpmStep,
  ShaderEffectStep,
  StepSchemaField,
  SwitchLineStep,
} from "./steps.ts";

export {
  BUILTIN_SCRIPT_TEMPLATES,
  SPLIT_LINE_SCRIPT_TEMPLATE,
  createForkableScriptTemplate,
  getBuiltinScriptTemplate,
  type BuiltinScriptTemplate,
} from "./scriptTemplates.ts";

/** Palette groups exposed by the product-owned script editor. */
export type ScriptNodeCategory = "selection" | "notes" | "events" | "control";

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
  return { op: "notice", message: "Selection inspected" };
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
function generatedCreateBinding(object: "lines" | "notes" | "events"): string {
  return object === "lines" ? "newLine" : object === "notes" ? "newNote" : "newEvent";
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

/** The default judge-line insert: one fresh line with the host's defaults. */
function createLine(): ExtensionScriptStep {
  return {
    op: "create",
    object: "lines",
    binding: generatedCreateBinding("lines"),
    fields: [],
  };
}

/** The default removal: every selected event. */
function deleteEvents(): ExtensionScriptStep {
  return deleteObjects("events", "event");
}

function deleteNotes(): ExtensionScriptStep {
  return deleteObjects("notes", "note");
}

function deleteLines(): ExtensionScriptStep {
  return deleteObjects("lines", "line");
}

function deleteObjects(object: "lines" | "notes" | "events", binding: string): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: object },
    binding,
    steps: [{ op: "delete", object, id: boundId(object, binding) }],
  };
}

function metadataAssignment(): AssignStep {
  return {
    op: "assign",
    target: {
      kind: "member",
      receiver: { kind: "metadata" },
      name: "name",
    },
    value: "",
  };
}

/** Move selected notes to a target judge line while preserving their original UUIDs. */
function moveNotes(): ExtensionScriptStep {
  const move: MoveStep = {
    op: "move",
    object: "notes",
    id: { kind: "identifier", name: "note" },
    lineIndex: 0,
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    binding: "note",
    steps: [move],
  };
}

/** Move selected events to a target judge line, layer, or track preserving their UUIDs. */
function moveEvents(): ExtensionScriptStep {
  const move: MoveStep = {
    op: "move",
    object: "events",
    id: { kind: "identifier", name: "event" },
    lineIndex: 0,
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "events" },
    binding: "event",
    steps: [move],
  };
}

/** Clone selected notes onto a target judge line with a fresh UUID. */
function cloneNotes(): ExtensionScriptStep {
  const clone: CloneStep = {
    op: "clone",
    object: "notes",
    id: { kind: "identifier", name: "note" },
    lineIndex: 0,
    as: generatedCreateBinding("notes"),
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    binding: "note",
    steps: [clone],
  };
}

/** Clone selected events onto a target judge line, layer, or track with a fresh UUID. */
function cloneEvents(): ExtensionScriptStep {
  const clone: CloneStep = {
    op: "clone",
    object: "events",
    id: { kind: "identifier", name: "event" },
    lineIndex: 0,
    as: generatedCreateBinding("events"),
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "events" },
    binding: "event",
    steps: [clone],
  };
}

/** Replace active editor selection with a chart/selection entity array. */
function selectObjects(): SelectStep {
  return {
    op: "setSelection",
    mode: "set",
    target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
  };
}

/** Switch the active editor judge line by index or id on commit. */
function switchLine(): SwitchLineStep {
  return {
    op: "switchLine",
    target: 0,
  };
}

/** Upsert a BPM point on `chart.BPMList`. */
function setBpm(): SetBpmStep {
  return {
    op: "setBpm",
    action: "set",
    startTime: [0, 0, 1],
    bpm: 120,
  };
}

/** Create a line group and assign the currently selected judge lines to it. */
function lineGroup(): LineGroupStep {
  return {
    op: "lineGroup",
    action: "createAndAssign",
    group: "Group 1",
    lines: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
  };
}

/** Create one timeline marker at beat zero. */
function marker(): MarkerStep {
  return {
    op: "marker",
    action: "create",
    beat: [0, 0, 1],
    name: "Section",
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
    id: "create-line",
    category: "control",
    labelKey: "workspace.scripts.studio.node.createLine",
    capabilities: ["chart.write"],
    create: createLine,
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
    id: "update-line",
    category: "control",
    labelKey: "workspace.scripts.studio.node.updateLine",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("lines"),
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
    id: "delete-lines",
    category: "control",
    labelKey: "workspace.scripts.studio.node.deleteLine",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: deleteLines,
  },
  {
    id: "edit-metadata",
    category: "control",
    labelKey: "workspace.scripts.studio.node.editMetadata",
    capabilities: ["chart.read", "chart.write"],
    create: metadataAssignment,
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
    id: "assign-field",
    category: "control",
    labelKey: "workspace.scripts.studio.node.assignField",
    capabilities: ["chart.read", "chart.write"],
    create: (): ExtensionScriptStep => ({
      op: "assign",
      target: {
        kind: "member",
        receiver: { kind: "identifier", name: "note" },
        name: "positionX",
      },
      value: 0,
    }),
  },
  {
    id: "for-loop",
    category: "control",
    labelKey: "workspace.scripts.studio.node.for",
    capabilities: [],
    create: (): ExtensionScriptStep => ({
      op: "for",
      variable: "i",
      from: 0,
      to: 10,
      step: 1,
      steps: [],
    }),
  },
  {
    id: "while-loop",
    category: "control",
    labelKey: "workspace.scripts.studio.node.while",
    capabilities: ["chart.read"],
    create: (): ExtensionScriptStep => ({
      op: "while",
      condition: false,
      maxIterations: 256,
      steps: [],
    }),
  },
  {
    id: "move-note",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.moveNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: moveNotes,
  },
  {
    id: "move-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.moveEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: moveEvents,
  },
  {
    id: "clone-note",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.cloneNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: cloneNotes,
  },
  {
    id: "clone-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.cloneEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: cloneEvents,
  },
  {
    id: "select-objects",
    category: "selection",
    labelKey: "workspace.scripts.studio.node.selectObjects",
    capabilities: ["chart.read", "selection.write"],
    create: selectObjects,
  },
  {
    id: "switch-line",
    category: "selection",
    labelKey: "workspace.scripts.studio.node.switchLine",
    capabilities: ["chart.read", "selection.write"],
    create: switchLine,
  },
  {
    id: "set-bpm",
    category: "control",
    labelKey: "workspace.scripts.studio.node.setBpm",
    capabilities: ["chart.read", "chart.write"],
    create: setBpm,
  },
  {
    id: "line-group",
    category: "control",
    labelKey: "workspace.scripts.studio.node.lineGroup",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: lineGroup,
  },
  {
    id: "marker",
    category: "control",
    labelKey: "workspace.scripts.studio.node.marker",
    capabilities: ["chart.read", "chart.write"],
    create: marker,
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
]);

/** Inventory of the public chart-script seam, including intentionally deferred host APIs. */
export const SCRIPT_API_MAPPING: readonly ScriptApiMapping[] = Object.freeze([
  { path: "chart.state", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.range", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.metadata", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.resources", status: "deferred", capabilities: ["chart.read"] },
  { path: "chart.lines", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.lineGroups", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.bpmList", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.markers", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.effects", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.shaderEvents", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.line", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.parentId", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.notes", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.note", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.events", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.event", status: "supported", capabilities: ["chart.read"] },
  { path: "selection.state", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.lines", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.notes", status: "supported", capabilities: ["selection.read"] },
  { path: "selection.events", status: "supported", capabilities: ["selection.read"] },
  { path: "transaction.apply", status: "supported", capabilities: ["chart.write"] },
  { path: "transaction.preview", status: "supported", capabilities: ["chart.write"] },
  { path: "document", status: "host-only", capabilities: ["document.read"] },
  { path: "playback", status: "host-only", capabilities: ["playback.read"] },
  { path: "sidebar", status: "host-only", capabilities: ["ui.sidebar"] },
  { path: "toolbar", status: "host-only", capabilities: ["ui.toolbar"] },
  { path: "library", status: "host-only", capabilities: ["library.read"] },
]);
