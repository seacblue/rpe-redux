/** Core script compiler module.
 * The expectation table: every script slot, and the type it demands.
 *
 * Slot types live in exactly one table so a diagnostic can always name the slot
 * and the demand, and so adding a slot is one line instead of a new branch in
 * the analyzer. A slot records both the demanded type and how to describe it in
 * a message, because "must produce an array" and "must produce a number" reach
 * the editor through different words.
 */

import type { StatementOp } from "./ast.ts";
import { arrayOf, BOOLEAN, describeType, NUMBER, sameType, unknown, type Type } from "./types.ts";

/** One slot a statement requires an expression to fill. */
export type SlotName =
  | "assign.target"
  | "assign.value"
  | "forEach.source"
  | "if.condition"
  | "while.condition"
  | "repeat.count"
  | "for.from"
  | "for.to"
  | "for.step"
  | "define.value"
  | "set.value"
  | "update.id"
  | "delete.id"
  | "create.field"
  | "update.field"
  | "conditional.test"
  | "binary.left"
  | "binary.right"
  | "method.receiver"
  | "method.args";

/** The demand one slot makes. */
export interface SlotExpectation {
  readonly slot: SlotName;
  /** The type the slot demands, or undefined when the slot only resolves its own types. */
  readonly demand: Type | undefined;
  /** The words a message uses for the demand, when the demand is structural. */
  readonly demandName: string | undefined;
}

/** The statement slots, in diagnostic order. */
export const SLOT_EXPECTATIONS: ReadonlyMap<SlotName, SlotExpectation> = new Map(
  (
    [
      "assign.target",
      "assign.value",
      "forEach.source",
      "if.condition",
      "while.condition",
      "repeat.count",
      "for.from",
      "for.to",
      "for.step",
      "define.value",
      "set.value",
      "update.id",
      "delete.id",
      "create.field",
      "update.field",
      "conditional.test",
      "binary.left",
      "binary.right",
      "method.receiver",
      "method.args",
    ] as const
  ).map((slot) => [
    slot,
    Object.freeze({ slot, demand: demandFor(slot), demandName: demandNameFor(slot) }),
  ]),
);

/**
 * The demand each slot makes.
 *
 * `forEach.source` demands `array<unknown>`: any array is accepted, and its
 * element type is carried into the binding. Spelling the demand as a structural
 * array keeps "this demands an array" in the one table instead of leaving it to
 * a branch in the analyzer.
 */
function demandFor(slot: SlotName): Type | undefined {
  switch (slot) {
    case "forEach.source":
      return arrayOf(unknown(""));
    case "if.condition":
    case "while.condition":
      return BOOLEAN;
    case "repeat.count":
    case "for.from":
    case "for.to":
    case "for.step":
      return NUMBER;
    case "update.id":
    case "delete.id":
      return undefined;
    default:
      return undefined;
  }
}

/** The words a message uses for a slot whose demand is structural rather than a primitive. */
function demandNameFor(slot: SlotName): string | undefined {
  return slot === "forEach.source" ? "array" : undefined;
}

/** The slot a statement uses for its value expression. */
export function valueSlotOf(statement: StatementOp): SlotName | undefined {
  switch (statement) {
    case "define":
      return "define.value";
    case "set":
      return "set.value";
    case "assign":
      return "assign.value";
    default:
      return undefined;
  }
}

/**
 * Return whether `actual` satisfies the slot, and why not.
 *
 * An unknown type passes, because the compiler cannot prove it wrong; the
 * program records it as a dynamic value instead. Anything else must match the
 * demand exactly — this algebra has no implicit widening.
 */
export function checkExpectation(
  slot: SlotName,
  actual: Type,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly expected: string; readonly actual: string } {
  const expectation = SLOT_EXPECTATIONS.get(slot);
  if (!expectation || expectation.demand === undefined) {
    return { ok: true };
  }
  if (actual.kind === "unknown") {
    return { ok: true };
  }
  if (slot === "forEach.source") {
    // A for-each accepts any array, whatever its element type; the binding takes
    // that element type and the body is analyzed against it.
    if (actual.kind === "array") {
      return { ok: true };
    }
    return { ok: false, expected: expectation.demandName ?? "array", actual: describeType(actual) };
  }
  if (sameType(expectation.demand, actual)) {
    return { ok: true };
  }
  return {
    ok: false,
    expected: expectation.demandName ?? describeType(expectation.demand),
    actual: describeType(actual),
  };
}
