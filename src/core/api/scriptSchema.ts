/**
 * Machine-readable schema for standalone declarative scripts.
 *
 * MCP callers use this to author temporary in-memory scripts without access
 * to the host compiler AST. The schema covers the authoring vocabulary only;
 * programs are derived by the host after validation.
 */

const text = {
  oneOf: [
    { type: "string" },
    {
      type: "object",
      required: ["key"],
      additionalProperties: true,
      properties: { key: { type: "string" }, params: { type: "object" } },
    },
  ],
};

const beat = {
  type: "array",
  prefixItems: [{ type: "number" }, { type: "integer" }, { type: "integer" }],
  minItems: 3,
  maxItems: 3,
  items: false,
  description: "Reduced beat triple [whole, numerator, denominator].",
};

const fieldList = {
  type: "array",
  items: {
    type: "object",
    required: ["field", "value"],
    additionalProperties: false,
    properties: { field: { type: "string" }, value: { $ref: "#/$defs/StepAssignmentValue" } },
  },
};

const stepExpression = {
  oneOf: [
    {
      kind: "entityId",
      required: ["entity", "value"],
      props: { entity: { enum: ["lines", "notes", "events"] }, value: { type: "string" } },
    },
    {
      kind: "target",
      required: ["entity", "target"],
      props: {
        entity: { enum: ["line", "note", "event"] },
        target: { type: "object", additionalProperties: true },
      },
    },
    {
      kind: "binding",
      required: ["name", "object"],
      props: { name: { type: "string" }, object: { enum: ["lines", "notes", "events"] } },
    },
    {
      kind: "object",
      required: ["object", "id"],
      props: { object: { enum: ["lines", "notes", "events"] }, id: { type: "string" } },
    },
    { kind: "metadata", required: [], props: {} },
    { kind: "trigger", required: [], props: {} },
    { kind: "selection", required: [], props: {} },
    {
      kind: "chart",
      required: [],
      props: {
        judgeLine: { $ref: "#/$defs/StepAssignmentValue" },
        layer: { $ref: "#/$defs/StepAssignmentValue" },
        type: { oneOf: [{ type: "number" }, { type: "string" }] },
      },
    },
    { kind: "identifier", required: ["name"], props: { name: { type: "string" } } },
    { kind: "variable", required: ["name"], props: { name: { type: "string" } } },
    {
      kind: "member",
      required: ["receiver", "name"],
      props: {
        receiver: { $ref: "#/$defs/StepAssignmentValue" },
        name: { type: "string" },
        extension: { type: "object" },
      },
    },
    {
      kind: "index",
      required: ["receiver", "index"],
      props: {
        receiver: { $ref: "#/$defs/StepAssignmentValue" },
        index: { $ref: "#/$defs/StepAssignmentValue" },
      },
    },
    {
      kind: "binary",
      required: ["operator", "left", "right"],
      props: {
        operator: {
          enum: [
            "add",
            "subtract",
            "multiply",
            "divide",
            "modulo",
            "equal",
            "notEqual",
            "less",
            "lessOrEqual",
            "greater",
            "greaterOrEqual",
            "and",
            "or",
          ],
        },
        left: { $ref: "#/$defs/StepAssignmentValue" },
        right: { $ref: "#/$defs/StepAssignmentValue" },
      },
    },
    {
      kind: "unary",
      required: ["operator", "value"],
      props: {
        operator: { enum: ["negate", "not"] },
        value: { $ref: "#/$defs/StepAssignmentValue" },
      },
    },
    {
      kind: "method",
      required: ["method", "receiver"],
      props: {
        method: { type: "string" },
        receiver: { $ref: "#/$defs/StepAssignmentValue" },
        args: { type: "array", items: { $ref: "#/$defs/StepAssignmentValue" } },
        field: { type: "string" },
        extension: { type: "object" },
      },
    },
    {
      kind: "inlineVariable",
      required: ["name", "extension"],
      props: { name: { type: "string" }, extension: { type: "object" } },
    },
    {
      kind: "conditional",
      required: ["condition", "whenTrue", "whenFalse"],
      props: {
        condition: { $ref: "#/$defs/StepAssignmentValue" },
        whenTrue: { $ref: "#/$defs/StepAssignmentValue" },
        whenFalse: { $ref: "#/$defs/StepAssignmentValue" },
      },
    },
    {
      kind: "beatOffset",
      required: ["value", "numerator", "denominator"],
      props: {
        value: { $ref: "#/$defs/StepAssignmentValue" },
        numerator: { type: "number" },
        denominator: { oneOf: [{ type: "number" }, { enum: ["lineCount", "division"] }] },
      },
    },
  ].map(({ kind, required, props }) => ({
    type: "object",
    required: ["kind", ...required],
    additionalProperties: true,
    properties: { kind: { const: kind }, ...props },
  })),
};

const steps = { type: "array", minItems: 1, items: { $ref: "#/$defs/Step" } };

const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rpe-redux.local/schema/script@1",
  title: "RPE Redux declarative standalone script",
  type: "object",
  additionalProperties: false,
  required: ["label", "steps"],
  properties: {
    id: { type: "string", pattern: "^[a-z][a-z0-9._-]{0,63}$" },
    label: { type: "string", minLength: 1 },
    description: { type: "string" },
    parameters: {
      type: "object",
      additionalProperties: true,
      properties: {
        parameters: { type: "object", additionalProperties: true },
        order: { type: "array", items: { type: "string" } },
      },
    },
    steps,
  },
  $defs: {
    Beat: beat,
    StepParameterReference: {
      type: "object",
      required: ["expression"],
      properties: { expression: { type: "string" } },
    },
    StepNamedParameterReference: {
      type: "object",
      required: ["parameter"],
      properties: { parameter: { type: "string" } },
    },
    StepRecord: { type: "object", additionalProperties: { $ref: "#/$defs/StepValue" } },
    StepValue: {
      oneOf: [
        { type: "string" },
        { type: "number" },
        { type: "boolean" },
        { $ref: "#/$defs/StepParameterReference" },
        { $ref: "#/$defs/StepNamedParameterReference" },
        { type: "array", items: { $ref: "#/$defs/StepValue" } },
        { $ref: "#/$defs/StepRecord" },
      ],
    },
    StepExpression: stepExpression,
    StepAssignmentValue: {
      oneOf: [{ $ref: "#/$defs/StepValue" }, { $ref: "#/$defs/StepExpression" }],
    },
    Steps: steps,
    Step: {
      oneOf: [
        { op: "notice", required: ["message"], props: { message: text } },
        {
          op: "assign",
          required: ["target", "value"],
          props: {
            target: { $ref: "#/$defs/StepExpression" },
            value: { $ref: "#/$defs/StepAssignmentValue" },
          },
        },
        {
          op: "create",
          required: ["object", "binding", "fields"],
          props: {
            object: { enum: ["lines", "notes", "events"] },
            binding: { type: "string" },
            fields: fieldList,
          },
        },
        {
          op: "update",
          required: ["object", "id", "fields"],
          props: {
            object: { enum: ["lines", "notes", "events"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
            fields: fieldList,
          },
        },
        {
          op: "delete",
          required: ["object", "id"],
          props: {
            object: { enum: ["lines", "notes", "events"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
          },
        },
        {
          op: "batchEdit",
          required: ["target", "recipe"],
          props: {
            target: { $ref: "#/$defs/StepAssignmentValue" },
            recipe: { type: "object" },
          },
        },
        {
          op: "cloneEvents",
          required: ["target", "recipe"],
          props: {
            target: { $ref: "#/$defs/StepAssignmentValue" },
            recipe: { type: "object" },
          },
        },
        {
          op: "move",
          required: ["object", "id"],
          props: {
            object: { enum: ["notes", "events"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
            lineId: { $ref: "#/$defs/StepAssignmentValue" },
            lineIndex: { $ref: "#/$defs/StepAssignmentValue" },
            eventType: { $ref: "#/$defs/StepAssignmentValue" },
            layer: { $ref: "#/$defs/StepAssignmentValue" },
            fields: fieldList,
          },
        },
        {
          op: "clone",
          required: ["object", "id"],
          props: {
            object: { enum: ["notes", "events"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
            lineId: { $ref: "#/$defs/StepAssignmentValue" },
            lineIndex: { $ref: "#/$defs/StepAssignmentValue" },
            eventType: { $ref: "#/$defs/StepAssignmentValue" },
            layer: { $ref: "#/$defs/StepAssignmentValue" },
            fields: fieldList,
            as: { type: "string" },
          },
        },
        {
          op: "setSelection",
          required: ["mode"],
          props: {
            mode: { enum: ["set", "add", "remove", "clear"] },
            target: { $ref: "#/$defs/StepAssignmentValue" },
            object: { enum: ["lines", "notes", "events"] },
          },
        },
        {
          op: "switchLine",
          required: ["target"],
          props: { target: { $ref: "#/$defs/StepAssignmentValue" } },
        },
        {
          op: ["setBpm", "timing"],
          required: ["startTime"],
          props: {
            action: { enum: ["set", "add", "update", "remove"] },
            startTime: { $ref: "#/$defs/StepAssignmentValue" },
            bpm: { $ref: "#/$defs/StepAssignmentValue" },
          },
        },
        {
          op: "lineGroup",
          required: ["action", "group"],
          props: {
            action: { enum: ["create", "assign", "createAndAssign"] },
            group: { $ref: "#/$defs/StepAssignmentValue" },
            lines: { $ref: "#/$defs/StepAssignmentValue" },
          },
        },
        {
          op: "marker",
          required: ["action"],
          props: {
            action: { enum: ["create", "update", "delete"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
            beat: { $ref: "#/$defs/StepAssignmentValue" },
            name: { $ref: "#/$defs/StepAssignmentValue" },
            color: { $ref: "#/$defs/StepAssignmentValue" },
            as: { type: "string" },
          },
        },
        {
          op: ["shaderEvent", "effect"],
          required: ["action"],
          props: {
            action: { enum: ["create", "update", "delete"] },
            id: { $ref: "#/$defs/StepAssignmentValue" },
            shader: { $ref: "#/$defs/StepAssignmentValue" },
            line: { $ref: "#/$defs/StepAssignmentValue" },
            startTime: { $ref: "#/$defs/StepAssignmentValue" },
            endTime: { $ref: "#/$defs/StepAssignmentValue" },
            global: { $ref: "#/$defs/StepAssignmentValue" },
            order: { $ref: "#/$defs/StepAssignmentValue" },
            vars: fieldList,
            as: { type: "string" },
          },
        },
        {
          op: "blockArea",
          required: ["action"],
          props: {
            action: { enum: ["create", "update", "delete", "addInterval", "setEvents"] },
            target: { $ref: "#/$defs/StepAssignmentValue" },
            fields: fieldList,
            startTime: { $ref: "#/$defs/StepAssignmentValue" },
            endTime: { $ref: "#/$defs/StepAssignmentValue" },
            readyFlash: { $ref: "#/$defs/StepAssignmentValue" },
            readyFlashBeats: { $ref: "#/$defs/StepAssignmentValue" },
            replace: { $ref: "#/$defs/StepAssignmentValue" },
            track: { $ref: "#/$defs/StepAssignmentValue" },
            mode: { $ref: "#/$defs/StepAssignmentValue" },
            startValue: { $ref: "#/$defs/StepAssignmentValue" },
            endValue: { $ref: "#/$defs/StepAssignmentValue" },
            easingType: { $ref: "#/$defs/StepAssignmentValue" },
            as: { type: "string" },
          },
        },
        {
          op: "if",
          required: ["condition", "then"],
          props: {
            condition: { type: "object" },
            when: { $ref: "#/$defs/StepAssignmentValue" },
            then: steps,
            else: steps,
          },
        },
        {
          op: "repeat",
          required: ["count", "steps"],
          props: { count: { $ref: "#/$defs/StepAssignmentValue" }, steps },
        },
        {
          op: "forEach",
          required: ["source", "binding", "steps"],
          props: {
            source: { $ref: "#/$defs/StepAssignmentValue" },
            binding: { type: "string" },
            steps,
          },
        },
        {
          op: "define",
          required: ["name", "value"],
          props: { name: { type: "string" }, value: { $ref: "#/$defs/StepAssignmentValue" } },
        },
        {
          op: "set",
          required: ["name", "value"],
          props: { name: { type: "string" }, value: { $ref: "#/$defs/StepAssignmentValue" } },
        },
      ].map(({ op, required, props }) => ({
        type: "object",
        required: ["op", ...required],
        additionalProperties: true,
        properties: {
          op: { enum: Array.isArray(op) ? op : [op] },
          description: { type: "string" },
          ...props,
        },
      })),
    },
  },
};

/** One versioned script schema document with examples and authoring notes. */
export interface ScriptSchemaDocument {
  readonly id: "script";
  readonly version: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
  readonly examples: readonly unknown[];
  readonly notes: readonly string[];
}

/** Canonical schema for standalone scripts and MCP temporary scripts. */
export const scriptSchemaDocument: ScriptSchemaDocument = Object.freeze({
  id: "script",
  version: "1",
  jsonSchema: schema,
  examples: [
    {
      id: "nudge-selected-x",
      label: "Nudge selected notes",
      parameters: {
        parameters: { amount: { kind: "number", label: "X offset", default: 10 } },
        order: ["amount"],
      },
      steps: [
        {
          op: "forEach",
          source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
          binding: "note",
          steps: [
            {
              op: "assign",
              target: {
                kind: "member",
                receiver: { kind: "binding", name: "note", object: "notes" },
                name: "positionX",
              },
              value: {
                kind: "binary",
                operator: "add",
                left: {
                  kind: "member",
                  receiver: { kind: "identifier", name: "note" },
                  name: "positionX",
                },
                right: { parameter: "amount" },
              },
            },
          ],
        },
      ],
    },
  ],
  notes: [
    "Author scripts as declarative steps; host compiler programs/ASTs are never author input.",
    "MCP temporary scripts accept only id, label, description, parameters, and steps; arbitrary run code and program ASTs are rejected.",
    "Use direct UI/CDP or one atomic redux_edit transaction for one-off changes; create a script only for reuse, human review, or an explicit script request.",
    "Creating or previewing a script does not authorize execution; action=run requires an explicit human instruction, MCP write access, and no collaboration room.",
    "Steps are validated before conversion. Read the transaction schema for chart field names and bounds.",
    "Place parameter references as {parameter:'name'} or {expression:'name'} in StepAssignmentValue positions.",
    "SetBpm/timing steps require startTime; action defaults to set. If.condition is the structured selection/chart count predicate; when accepts a general boolean expression.",
  ],
});
