/** Development-only declarative scripts that exercise every public AST family. */

import { memberExpression } from "../scripts/scriptBlocks.ts";
import { scriptRegistry, type ScriptDefinition } from "../scripts/scriptRegistry.ts";
import type { ExtensionScriptStep, StepAssignmentValue } from "../scripts/steps.ts";

const DEV_FIXTURE_OWNER = "dev.ast-fixtures";

const field = (
  object: "lines" | "notes" | "events" | "metadata",
  name: string,
): StepAssignmentValue => ({
  kind: "member",
  receiver: {
    kind: "identifier",
    name:
      object === "metadata"
        ? "metadata"
        : object === "lines"
          ? "line"
          : object === "notes"
            ? "note"
            : "event",
  },
  name,
});

const schemaField = (
  field: string,
  value: StepAssignmentValue,
): { field: string; value: StepAssignmentValue } => ({
  field,
  value,
});

const contextProperty = (
  source: "selection" | "chart",
  object: "lines" | "notes" | "events",
): StepAssignmentValue => ({
  kind: "member",
  receiver: { kind: source },
  name: object,
});

const each = (
  source: StepAssignmentValue,
  binding: string,
  steps: readonly ExtensionScriptStep[],
): ExtensionScriptStep => ({
  op: "forEach",
  source,
  binding,
  steps,
});

const bindingField = (
  object: "lines" | "notes" | "events",
  binding: string,
  name: string,
): StepAssignmentValue => {
  void object;
  return {
    kind: "member",
    receiver: { kind: "identifier", name: binding },
    name,
  };
};

const binary = (
  operator:
    | "add"
    | "subtract"
    | "multiply"
    | "divide"
    | "modulo"
    | "equal"
    | "notEqual"
    | "less"
    | "lessOrEqual"
    | "greater"
    | "greaterOrEqual"
    | "and"
    | "or",
  left: StepAssignmentValue,
  right: StepAssignmentValue,
): StepAssignmentValue => ({ kind: "binary", operator, left, right });

const unary = (operator: "negate" | "not", value: StepAssignmentValue): StepAssignmentValue => ({
  kind: "unary",
  operator,
  value,
});

const assign = (
  kind: "notes" | "events",
  target: string,
  value: StepAssignmentValue,
  receiver: StepAssignmentValue = {
    kind: "identifier",
    name: kind === "notes" ? "note" : "event",
  },
): ExtensionScriptStep => ({
  op: "assign",
  target: {
    kind: "member",
    receiver,
    name: target,
  },
  value,
});

const definitions: readonly ScriptDefinition[] = [
  {
    id: "01-literals-and-fields",
    label: "01 · 字面量与字段",
    description: "字段引用、数字、Beat、布尔值和字符串值。",
    steps: [
      each(contextProperty("chart", "notes"), "note", [
        assign("notes", "positionX", 0),
        assign("notes", "isFake", 0),
        assign("notes", "color", [255, 255, 255, 255]),
      ]),
      each(contextProperty("chart", "events"), "event", [assign("events", "startTime", [0, 0, 1])]),
    ],
  },
  {
    id: "02-unary-and-binary",
    label: "02 · 一元与二元运算",
    description: "可嵌套的 negate/not 和加减乘除、比较、逻辑运算。",
    steps: [
      each(contextProperty("chart", "notes"), "note", [
        assign(
          "notes",
          "positionX",
          unary("negate", binary("add", field("notes", "positionX"), 12)),
        ),
        assign("notes", "isFake", {
          kind: "conditional",
          condition: binary("equal", field("notes", "type"), 1),
          whenTrue: 1,
          whenFalse: 0,
        }),
        assign("notes", "speed", binary("divide", binary("multiply", 2, 12), 3)),
      ]),
    ],
  },
  {
    id: "03-conditional-and-aggregate",
    label: "03 · 条件与聚合",
    description: "条件表达式、selection 聚合和 Beat 运算。",
    steps: [
      {
        op: "define",
        name: "notesForAggregate",
        value: contextProperty("chart", "notes"),
      },
      each(contextProperty("chart", "notes"), "note", [
        assign("notes", "above", {
          kind: "conditional",
          condition: binary("equal", field("notes", "type"), 2),
          whenTrue: 0,
          whenFalse: 1,
        }),
        assign("notes", "positionX", {
          kind: "method",
          method: "min",
          receiver: { kind: "variable", name: "notesForAggregate" },
          args: ["positionX"],
        }),
      ]),
      each(contextProperty("chart", "notes"), "methodNote", [
        assign("notes", "positionX", bindingField("notes", "methodNote", "positionX"), {
          kind: "identifier",
          name: "methodNote",
        }),
      ]),
      each(contextProperty("chart", "events"), "event", [
        assign("events", "endTime", {
          kind: "binary",
          operator: "add",
          left: field("events", "startTime"),
          right: [0, 1, 1],
        }),
      ]),
    ],
  },
  {
    id: "04-variables-and-references",
    label: "04 · 变量与引用",
    description: "变量定义、变量赋值和绑定引用。",
    steps: [
      { op: "define", name: "offset", value: 4 },
      {
        op: "set",
        name: "offset",
        value: binary("add", { kind: "variable", name: "offset" }, 2),
      },
      {
        op: "define",
        name: "selectedNotes",
        value: contextProperty("selection", "notes"),
      },
      each({ kind: "variable", name: "selectedNotes" }, "note", [
        assign(
          "notes",
          "positionX",
          binary("add", bindingField("notes", "note", "positionX"), {
            kind: "variable",
            name: "offset",
          }),
        ),
      ]),
    ],
  },
  {
    id: "05-selection-lines-notes-events",
    label: "05 · selection 全对象",
    description: "selection.lines、selection.notes、selection.events 和绑定字段。",
    steps: [
      {
        op: "forEach",
        source: contextProperty("selection", "lines"),
        binding: "line",
        steps: [
          {
            op: "notice",
            message: "选中了判定线",
          },
        ],
      },
      {
        op: "forEach",
        source: contextProperty("selection", "notes"),
        binding: "note",
        steps: [assign("notes", "positionX", bindingField("notes", "note", "positionX"))],
      },
      {
        op: "forEach",
        source: contextProperty("selection", "events"),
        binding: "event",
        steps: [assign("events", "startTime", bindingField("events", "event", "startTime"))],
      },
    ],
  },
  {
    id: "06-control-flow",
    label: "06 · if / repeat / forEach",
    description: "条件、固定重复和集合变换。",
    steps: [
      {
        op: "if",
        condition: {
          source: "selection",
          kind: "notes",
          test: "count",
          operator: "greater",
          value: 0,
        },
        then: [{ op: "notice", message: "选中了音符" }],
        else: [{ op: "notice", message: "没有选中音符" }],
      },
      {
        op: "if",
        condition: {
          source: "selection",
          kind: "notes",
          test: "count",
          operator: "greaterOrEqual",
          value: 2,
        },
        then: [{ op: "notice", message: "选择了至少两个音符" }],
      },
      { op: "repeat", count: 2, steps: [{ op: "notice", message: "repeat" }] },
      {
        op: "define",
        name: "ready",
        value: true,
      },
    ],
  },
  {
    id: "07-object-mutation-and-host-steps",
    label: "07 · 谱面对象写入",
    description: "通过每个 chart 对象的字段写入修改谱面对象。",
    steps: [
      each(contextProperty("chart", "notes"), "note", [assign("notes", "positionX", 0)]),
      each(contextProperty("chart", "events"), "event", [assign("events", "startTime", [0, 0, 1])]),
      { op: "notice", message: "谱面写入完成" },
    ],
  },
  {
    id: "00-every-step-editor",
    label: "00 · 每个 Step 编辑器",
    description: "为每一种可编辑 step 提供可点击、可修改、可应用的真实节点。",
    steps: [
      { op: "notice", message: "编辑器旅程" },
      each(contextProperty("selection", "notes"), "note", [
        assign("notes", "positionX", 12, { kind: "identifier", name: "note" }),
      ]),
      { op: "define", name: "ready", value: false },
      { op: "set", name: "ready", value: true },
      {
        op: "if",
        condition: {
          source: "selection",
          kind: "notes",
          test: "count",
          operator: "greater",
          value: 0,
        },
        then: [{ op: "notice", message: "有音符" }],
        else: [{ op: "notice", message: "没有音符" }],
      },
      { op: "repeat", count: 2, steps: [{ op: "notice", message: "重复" }] },
      {
        op: "forEach",
        source: contextProperty("selection", "notes"),
        binding: "note",
        steps: [assign("notes", "positionX", 12, { kind: "identifier", name: "note" })],
      },
      {
        op: "forEach",
        source: contextProperty("selection", "lines"),
        binding: "line",
        steps: [
          {
            op: "create",
            object: "notes",
            binding: "createdNote",
            fields: [
              schemaField("lineId", memberExpression("id", "lines", "line")),
              schemaField("type", 1),
              schemaField("startTime", [0, 0, 1]),
              schemaField("endTime", [0, 0, 1]),
              schemaField("positionX", 0),
            ],
          },
        ],
      },
      {
        op: "forEach",
        source: contextProperty("selection", "notes"),
        binding: "note",
        steps: [
          {
            op: "update",
            object: "notes",
            id: memberExpression("id", "notes", "note"),
            fields: [schemaField("positionX", 0)],
          },
        ],
      },
      {
        op: "forEach",
        source: contextProperty("selection", "events"),
        binding: "event",
        steps: [
          {
            op: "delete",
            object: "events",
            id: memberExpression("id", "events", "event"),
          },
        ],
      },
    ],
  },
];

/** Register the disposable AST fixture package in development builds only. */
export function installDevScriptFixtures(): () => void {
  const controller = new AbortController();
  const disposers = definitions.map((definition) =>
    scriptRegistry.register(
      {
        ...definition,
        id: `${DEV_FIXTURE_OWNER}.${definition.id}`,
        label: `开发脚本 · ${definition.label}`,
        builtin: false,
      },
      { signal: controller.signal, shortcut: false },
    ),
  );
  return () => {
    controller.abort();
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  };
}
