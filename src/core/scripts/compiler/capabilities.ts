/** Core script compiler module.
 * The capability set one compiled program discloses.
 *
 * A program's capabilities follow from the statements it actually contains: a
 * read of a chart array needs `chart.read`, a read of `selection` needs
 * `selection.read`, a chart write needs `chart.write`, and a notice needs
 * `ui.notice`. Statements the compiler reported are skipped, because they never
 * run. The answer comes from the compiled statements, not from the source text,
 * so what a package declares and what its program can do cannot drift apart.
 */

import type { ExtensionCapability } from "../capabilities.ts";
import type { IrExpression, IrStatement, TypedProgram } from "./ir.ts";

/** Derive the exact capabilities required by every valid statement in `typedProgram`. */
export function requiredProgramCapabilities(
  typedProgram: TypedProgram,
): readonly { readonly capability: ExtensionCapability; readonly action: string }[] {
  const requirements = new Map<ExtensionCapability, string>();
  const add = (capability: ExtensionCapability, action: string): void => {
    if (!requirements.has(capability)) {
      requirements.set(capability, action);
    }
  };
  const visitExpression = (expression: IrExpression, action: string): void => {
    if (readsChart(expression)) {
      add("chart.read", action);
    }
    if (readsSelection(expression)) {
      add("selection.read", action);
    }
  };
  const visit = (statements: readonly IrStatement[]): void => {
    for (const statement of statements) {
      if (statement.state !== "valid") {
        continue;
      }
      switch (statement.op) {
        case "assign":
          if (statement.target.kind !== "binding") {
            add("chart.read", "script.assign");
            add("chart.write", "script.assign");
            visitExpression(statement.target.receiver, "script.assign");
            if (statement.target.kind === "index") {
              visitExpression(statement.target.index, "script.assign");
            }
          }
          visitExpression(statement.value, "script.assign");
          break;
        case "define":
        case "set":
          visitExpression(statement.value, "script.variable");
          break;
        case "notice":
          add("ui.notice", "script.notice");
          break;
        case "goto":
          break;
        case "if":
          visitExpression(statement.condition, "script.condition");
          visit(statement.then.statements);
          if (statement.otherwise) {
            visit(statement.otherwise.statements);
          }
          break;
        case "forEach":
          visitExpression(statement.source, "script.forEach");
          visit(statement.body.statements);
          break;
        case "repeat":
          visitExpression(statement.count, "script.repeat");
          visit(statement.body.statements);
          break;
        case "create":
          add("chart.write", "script.create");
          for (const field of statement.fields) {
            if (field.field === "startFromTrack") {
              add("chart.read", "script.create");
            }
            visitExpression(field.value, "script.create");
          }
          break;
        case "update":
          add("chart.write", "script.update");
          visitExpression(statement.id, "script.update");
          for (const field of statement.fields) {
            visitExpression(field.value, "script.update");
          }
          break;
        case "delete":
          add("chart.write", "script.delete");
          visitExpression(statement.id, "script.delete");
          break;
        case "move":
          add("chart.read", "script.move");
          add("chart.write", "script.move");
          visitExpression(statement.id, "script.move");
          if (statement.lineId) {
            visitExpression(statement.lineId, "script.move");
          }
          if (statement.lineIndex) {
            visitExpression(statement.lineIndex, "script.move");
          }
          if (statement.eventType) {
            visitExpression(statement.eventType, "script.move");
          }
          if (statement.layer) {
            visitExpression(statement.layer, "script.move");
          }
          for (const field of statement.fields) {
            visitExpression(field.value, "script.move");
          }
          break;
        case "clone":
          add("chart.read", "script.clone");
          add("chart.write", "script.clone");
          visitExpression(statement.id, "script.clone");
          if (statement.lineId) {
            visitExpression(statement.lineId, "script.clone");
          }
          if (statement.lineIndex) {
            visitExpression(statement.lineIndex, "script.clone");
          }
          if (statement.eventType) {
            visitExpression(statement.eventType, "script.clone");
          }
          if (statement.layer) {
            visitExpression(statement.layer, "script.clone");
          }
          for (const field of statement.fields) {
            visitExpression(field.value, "script.clone");
          }
          break;
        case "setSelection":
          add("selection.write", "script.select");
          if (statement.target) {
            visitExpression(statement.target, "script.select");
          }
          break;
        case "switchLine":
          add("chart.read", "script.switchLine");
          add("selection.write", "script.switchLine");
          visitExpression(statement.target, "script.switchLine");
          break;
        case "setBpm":
          add("chart.read", "script.setBpm");
          add("chart.write", "script.setBpm");
          visitExpression(statement.startTime, "script.setBpm");
          if (statement.bpm) {
            visitExpression(statement.bpm, "script.setBpm");
          }
          break;
        case "lineGroup":
          add("chart.read", "script.lineGroup");
          add("chart.write", "script.lineGroup");
          visitExpression(statement.group, "script.lineGroup");
          if (statement.lines) {
            visitExpression(statement.lines, "script.lineGroup");
          }
          break;
        case "batchEdit":
        case "cloneEvents":
          add("chart.read", `script.${statement.op}`);
          add("chart.write", `script.${statement.op}`);
          visitExpression(statement.target, `script.${statement.op}`);
          break;
        case "marker":
          add("chart.read", "script.marker");
          add("chart.write", "script.marker");
          if (statement.id) {
            visitExpression(statement.id, "script.marker");
          }
          if (statement.beat) {
            visitExpression(statement.beat, "script.marker");
          }
          if (statement.name) {
            visitExpression(statement.name, "script.marker");
          }
          if (statement.color) {
            visitExpression(statement.color, "script.marker");
          }
          break;
        case "shaderEvent":
        case "effect":
          add("chart.read", `script.${statement.op}`);
          add("chart.write", `script.${statement.op}`);
          if (statement.id) {
            visitExpression(statement.id, `script.${statement.op}`);
          }
          if (statement.shader) {
            visitExpression(statement.shader, `script.${statement.op}`);
          }
          if (statement.line) {
            visitExpression(statement.line, `script.${statement.op}`);
          }
          if (statement.startTime) {
            visitExpression(statement.startTime, `script.${statement.op}`);
          }
          if (statement.endTime) {
            visitExpression(statement.endTime, `script.${statement.op}`);
          }
          if (statement.global) {
            visitExpression(statement.global, `script.${statement.op}`);
          }
          if (statement.order) {
            visitExpression(statement.order, `script.${statement.op}`);
          }
          for (const entry of statement.vars) {
            visitExpression(entry.value, `script.${statement.op}`);
          }
          break;
        case "blockArea":
          add("chart.read", "script.blockArea");
          add("chart.write", "script.blockArea");
          if (statement.target) {
            visitExpression(statement.target, "script.blockArea");
          }
          for (const entry of statement.fields) {
            visitExpression(entry.value, "script.blockArea");
          }
          if (statement.startTime) {
            visitExpression(statement.startTime, "script.blockArea");
          }
          if (statement.endTime) {
            visitExpression(statement.endTime, "script.blockArea");
          }
          if (statement.readyFlash) {
            visitExpression(statement.readyFlash, "script.blockArea");
          }
          if (statement.readyFlashBeats) {
            visitExpression(statement.readyFlashBeats, "script.blockArea");
          }
          if (statement.replace) {
            visitExpression(statement.replace, "script.blockArea");
          }
          if (statement.track) {
            visitExpression(statement.track, "script.blockArea");
          }
          if (statement.mode) {
            visitExpression(statement.mode, "script.blockArea");
          }
          if (statement.startValue) {
            visitExpression(statement.startValue, "script.blockArea");
          }
          if (statement.endValue) {
            visitExpression(statement.endValue, "script.blockArea");
          }
          if (statement.easingType) {
            visitExpression(statement.easingType, "script.blockArea");
          }
          break;
      }
    }
  };
  visit(typedProgram.statements);
  for (const procedure of typedProgram.procedures ?? []) {
    visit(procedure.statements);
  }
  return Object.freeze(
    [...requirements].map(([capability, action]) => Object.freeze({ capability, action })),
  );
}

/** Return whether any valid statement in `typedProgram` mutates the chart. */
export function programMutatesChart(typedProgram: TypedProgram): boolean {
  const visit = (statements: readonly IrStatement[]): boolean => {
    for (const statement of statements) {
      if (statement.state !== "valid") {
        continue;
      }
      switch (statement.op) {
        case "create":
        case "update":
        case "delete":
        case "move":
        case "clone":
        case "setBpm":
        case "lineGroup":
        case "marker":
        case "shaderEvent":
        case "effect":
        case "blockArea":
        case "batchEdit":
        case "cloneEvents":
          return true;
        case "assign":
          if (statement.target.kind !== "binding") {
            return true;
          }
          break;
        case "if":
          if (
            visit(statement.then.statements) ||
            (statement.otherwise && visit(statement.otherwise.statements))
          ) {
            return true;
          }
          break;
        case "forEach":
        case "repeat":
          if (visit(statement.body.statements)) {
            return true;
          }
          break;
      }
    }
    return false;
  };
  return (
    visit(typedProgram.statements) ||
    (typedProgram.procedures ?? []).some((procedure) => visit(procedure.statements))
  );
}

/** Report whether an expression reads chart or selection data. */
function readsChart(expression: IrExpression): boolean {
  switch (expression.kind) {
    case "constant":
      return true;
    case "target":
      return (
        expression.target.mode === "selection" ||
        expression.target.mode === "lineByIndex" ||
        expression.target.mode === "lineByName"
      );
    case "member":
      return (
        expression.target.kind === "chartArray" ||
        expression.target.kind === "lineChildren" ||
        expression.target.kind === "bpmList" ||
        expression.target.kind === "chartLineGroups" ||
        expression.target.kind === "chartMarkers" ||
        expression.target.kind === "chartEffects" ||
        expression.target.kind === "chartBlockAreas" ||
        expression.target.kind === "chartDivision" ||
        expression.target.kind === "objectField" ||
        expression.target.kind === "metadataField" ||
        readsChart(expression.receiver)
      );
    case "index":
      return readsChart(expression.receiver) || readsChart(expression.index);
    case "binary":
      return readsChart(expression.left) || readsChart(expression.right);
    case "unary":
      return readsChart(expression.operand);
    case "method":
      return readsChart(expression.receiver) || expression.args.some(readsChart);
    case "conditional":
      return (
        readsChart(expression.condition) ||
        readsChart(expression.whenTrue) ||
        readsChart(expression.whenFalse)
      );
    default:
      return false;
  }
}

/** Report whether an expression depends on editor selection state. */
function readsSelection(expression: IrExpression): boolean {
  switch (expression.kind) {
    case "constant":
      return expression.name === "selection";
    case "target":
      return expression.target.mode === "selection";
    case "member":
      return readsSelection(expression.receiver);
    case "index":
      return readsSelection(expression.receiver) || readsSelection(expression.index);
    case "binary":
      return readsSelection(expression.left) || readsSelection(expression.right);
    case "unary":
      return readsSelection(expression.operand);
    case "method":
      return readsSelection(expression.receiver) || expression.args.some(readsSelection);
    case "conditional":
      return (
        readsSelection(expression.condition) ||
        readsSelection(expression.whenTrue) ||
        readsSelection(expression.whenFalse)
      );
    default:
      return false;
  }
}
