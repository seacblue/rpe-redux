/**
 * The capability set one compiled program discloses.
 *
 * A program's capabilities follow from the statements it actually contains: a
 * read of a chart array needs `chart.read`, a member write needs the write and
 * selection capabilities the transaction boundary implies, and a notice needs
 * `ui.notice`. Statements the compiler reported are skipped, because they never
 * run. The answer comes from the compiled statements, not from the source text,
 * so what a package declares and what its program can do cannot drift apart.
 */

import type { ExtensionCapability } from "../capabilities.ts";
import type { IrExpression, IrStatement, TypedProgram } from "./ir.ts";

export function requiredProgramCapabilities(
  typedProgram: TypedProgram,
): readonly { readonly capability: ExtensionCapability; readonly action: string }[] {
  const requirements = new Map<ExtensionCapability, string>();
  const add = (capability: ExtensionCapability, action: string): void => {
    if (!requirements.has(capability)) {
      requirements.set(capability, action);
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
            add("selection.read", "script.assign");
          }
          if (readsChart(statement.value)) {
            add("chart.read", "script.assign");
          }
          break;
        case "define":
        case "set":
          if (readsChart(statement.value)) {
            add("chart.read", "script.variable");
          }
          break;
        case "notice":
          add("ui.notice", "script.notice");
          break;
        case "if":
          if (readsChart(statement.condition)) {
            add("chart.read", "script.condition");
          }
          visit(statement.then.statements);
          if (statement.otherwise) {
            visit(statement.otherwise.statements);
          }
          break;
        case "while":
          if (readsChart(statement.condition)) {
            add("chart.read", "script.condition");
          }
          visit(statement.body.statements);
          break;
        case "forEach":
          add("chart.read", "script.forEach");
          add("selection.read", "script.forEach");
          visit(statement.body.statements);
          break;
        case "repeat":
          visit(statement.body.statements);
          break;
        case "for":
          add("chart.read", "script.for");
          visit(statement.body.statements);
          break;
        case "create":
          add("chart.write", "script.create");
          for (const field of statement.fields) {
            if (field.field === "startFromTrack" || readsChart(field.value)) {
              add("chart.read", "script.create");
            }
          }
          break;
        case "update":
          add("chart.write", "script.update");
          if (readsChart(statement.id)) {
            add("chart.read", "script.update");
          }
          for (const field of statement.fields) {
            if (readsChart(field.value)) {
              add("chart.read", "script.update");
            }
          }
          break;
        case "delete":
          add("chart.write", "script.delete");
          if (readsChart(statement.id)) {
            add("chart.read", "script.delete");
          }
          break;
      }
    }
  };
  visit(typedProgram.statements);
  return Object.freeze(
    [...requirements].map(([capability, action]) => Object.freeze({ capability, action })),
  );
}

/** Report whether an expression reads chart or selection state. */
function readsChart(expression: IrExpression): boolean {
  switch (expression.kind) {
    case "constant":
      return true;
    case "member":
      return expression.target.kind === "chartArray" || readsChart(expression.receiver);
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
