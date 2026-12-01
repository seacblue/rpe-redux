/** Owns the declarative script-node catalogue shared by the editor and tests. */
import { memberExpression } from "./scriptBlocks.ts";
import type { ExtensionCapability } from "./capabilities.ts";
import type {
  AssignStep,
  CreateObjectStep,
  ExtensionScriptStep,
  IfStep,
  NoticeStep,
  StepSchemaField,
} from "./steps.ts";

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
          name: kind === "lines" ? "Name" : kind === "notes" ? "positionX" : "startTime",
        },
        value: memberExpression(
          kind === "lines" ? "Name" : kind === "notes" ? "positionX" : "startTime",
          object,
          binding,
        ),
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
    condition: { source: "selection", kind: "notes", test: "hasAny" },
    then: [assignment("notes")],
  };
}

/** One filled record field, as the palette's default node spells it. */
function field(name: string, value: StepSchemaField["value"]): StepSchemaField {
  return { field: name, value };
}

/** Read one field of the loop-bound object, so a patch or delete addresses it by id. */
function boundId(object: "notes" | "events", binding: string) {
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
    binding: "noteId",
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
    binding: "eventId",
    fields: [
      field("lineId", memberExpression("id", "lines", "line")),
      field("eventType", "moveXEvents"),
      field("startTime", [0, 0, 1]),
      field("endTime", [0, 0, 1]),
    ],
  };
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
    binding: "line",
    steps: [create],
  };
}

/** The default field patch: one field of every selected note. */
function updateNotes(): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    binding: "note",
    steps: [
      {
        op: "update",
        object: "notes",
        id: boundId("notes", "note"),
        fields: [field("positionX", 0)],
      },
    ],
  };
}

/** The default removal: every selected event. */
function deleteEvents(): ExtensionScriptStep {
  return deleteObjects("events", "event");
}

function deleteNotes(): ExtensionScriptStep {
  return deleteObjects("notes", "note");
}

function deleteObjects(object: "notes" | "events", binding: string): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: object },
    binding,
    steps: [{ op: "delete", object, id: boundId(object, binding) }],
  };
}

function updateEvents(): ExtensionScriptStep {
  return updateObjects("events", "event", "startTime");
}

function updateObjects(
  object: "notes" | "events",
  binding: string,
  fieldName: string,
): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: object },
    binding,
    steps: [
      {
        op: "update",
        object,
        id: boundId(object, binding),
        fields: [field(fieldName, fieldName === "startTime" ? [0, 0, 1] : 0)],
      },
    ],
  };
}

/** Build a query block whose result is available to nested API operations. */
function queryObjects(object: "lines" | "notes" | "events", binding: string): ExtensionScriptStep {
  return {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "chart" }, name: object },
    binding,
    steps: [],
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
    id: "assign-note",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.assignNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("notes"),
  },
  {
    id: "assign-line",
    category: "control",
    labelKey: "workspace.scripts.studio.node.assignLine",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("lines"),
  },
  {
    id: "assign-event",
    category: "events",
    labelKey: "workspace.scripts.studio.node.assignEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: () => assignment("events"),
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
    id: "update-notes",
    category: "notes",
    labelKey: "workspace.scripts.studio.node.updateNote",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: updateNotes,
  },
  {
    id: "update-events",
    category: "events",
    labelKey: "workspace.scripts.studio.node.updateEvent",
    capabilities: ["chart.read", "chart.write", "selection.read"],
    create: updateEvents,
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
    id: "query-lines",
    category: "selection",
    labelKey: "workspace.scripts.studio.node.queryLines",
    capabilities: ["chart.read"],
    create: () => queryObjects("lines", "line"),
  },
  {
    id: "query-notes",
    category: "selection",
    labelKey: "workspace.scripts.studio.node.queryNotes",
    capabilities: ["chart.read"],
    create: () => queryObjects("notes", "note"),
  },
  {
    id: "query-events",
    category: "selection",
    labelKey: "workspace.scripts.studio.node.queryEvents",
    capabilities: ["chart.read"],
    create: () => queryObjects("events", "event"),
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
    id: "while-loop",
    category: "control",
    labelKey: "workspace.scripts.studio.node.while",
    capabilities: ["chart.read"],
    create: (): ExtensionScriptStep => ({
      op: "while",
      condition: false,
      maxIterations: 64,
      steps: [],
    }),
  },
]);

/** Inventory of the public chart-script seam, including intentionally deferred host APIs. */
export const SCRIPT_API_MAPPING: readonly ScriptApiMapping[] = Object.freeze([
  { path: "chart.state", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.range", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.metadata", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.resources", status: "deferred", capabilities: ["chart.read"] },
  { path: "chart.lines", status: "supported", capabilities: ["chart.read"] },
  { path: "chart.lineGroups", status: "deferred", capabilities: ["chart.read"] },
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
