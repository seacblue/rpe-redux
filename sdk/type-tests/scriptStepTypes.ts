/**
 * Compile-time check for the widened public declarative step type surface.
 *
 * Authors can name and compose step, condition, expression, and assignment
 * types; authored AST programs remain rejected at the public definition edge.
 */
import type {
  AssignStep,
  BlockAreaStep,
  ExtensionParameterSchema,
  ExtensionScriptStep,
  ForEachStep,
  IfStep,
  StepAssignmentValue,
  StepCondition,
  StepSchemaField,
  StepValue,
  NoticeStep,
  ScriptDefinition,
} from "@rpe-redux/extension-sdk";

const offset: StepAssignmentValue = {
  kind: "binary",
  operator: "multiply",
  left: { parameter: "amount" },
  right: 2,
};
const fields: readonly StepSchemaField[] = [{ field: "positionX", value: offset }];
const assign: AssignStep = {
  op: "assign",
  target: {
    kind: "member",
    receiver: { kind: "binding", name: "note", object: "notes" },
    name: "positionX",
  },
  value: offset,
};
const condition: StepCondition = {
  source: "selection",
  kind: "notes",
  test: "count",
  operator: "greater",
  value: 0,
};
const branch: IfStep = { op: "if", condition, then: [assign] };
const loop: ForEachStep = {
  op: "forEach",
  source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
  binding: "note",
  steps: [assign],
};
const notice: NoticeStep = { op: "notice", message: { key: "notice.body" } };
const noiseCreate: BlockAreaStep = {
  op: "blockArea",
  action: "create",
  fields: [
    { field: "Name", value: "Spotlight" },
    { field: "isInvert", value: true },
  ],
  as: "area",
};
const noiseInterval: BlockAreaStep = {
  op: "blockArea",
  action: "addInterval",
  target: { kind: "variable", name: "area" },
  startTime: [0, 0, 1],
  endTime: [4, 0, 1],
  readyFlashBeats: [0, 1, 2],
};
const noiseParams: ExtensionParameterSchema = {
  parameters: {
    area: { kind: "blockArea", label: "Noise Area", multiple: true, allowAuto: true },
  },
};
const scalar: StepValue = 12;
const steps: readonly ExtensionScriptStep[] = [loop, branch, noiseCreate, noiseInterval, notice];
const script: ScriptDefinition = {
  id: "typed",
  label: "Typed",
  parameters: noiseParams,
  steps,
};

const authoredAst: ScriptDefinition = {
  id: "ast",
  label: "AST",
  // @ts-expect-error authors cannot supply a compiler AST through the SDK.
  program: { statements: [] },
  steps: [],
};

void fields;
void scalar;
void script;
void authoredAst;
