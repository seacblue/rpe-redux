/** Core script compiler module.
 * Symbol resolution: given a receiver type and a name, what does the member mean?
 *
 * This module owns the one place that turns names into meaning. `infer.ts` asks
 * it instead of switching on type names, so adding a chart object family or an
 * Extension declaration never requires touching the inference walk.
 *
 * An Extension declaration takes precedence over the built-in catalog for the
 * same object type, because a declaration exists to say something the catalog
 * cannot. A declaration for a closed built-in object still has to name a known
 * object; it cannot invent a new receiver.
 */

import { CLOSED_OBJECT_NAMES, OBJECT_PROPERTIES, type PropertyEntry } from "./catalog.ts";
import { sameType, type ChartObjectName, type ObjectName, type Type } from "./types.ts";

/** What a member read resolved to. */
export type MemberResolution =
  | {
      readonly status: "read";
      /** The declared read type. */
      readonly type: Type;
      /** The type a write must satisfy, or undefined when the member is read-only. */
      readonly writeType: Type | undefined;
      /** Extra accepted spellings of the written type. */
      readonly writeAccepts: readonly Type[];
    }
  | { readonly status: "open"; readonly type: Type }
  | { readonly status: "missing" };

/** The result of writing one member. */
export type MemberWrite =
  | { readonly status: "writable"; readonly writeType: Type; readonly accepts: readonly Type[] }
  | { readonly status: "readOnly" }
  | { readonly status: "missing" };

/** The interface `infer.ts` needs from an Environment, so it never imports the registry. */
export interface MemberSource {
  /** Read a user or Extension property of an object type. */
  member(object: ObjectName, name: string): MemberResolution;
  /** Read a method overload set for one receiver key (an object name, `array`, or a primitive name). */
  method(name: string, receiverKey: string): MethodOverloads | undefined;
}

/** The overload list a method offers. */
export interface MethodOverloads {
  readonly overloads: readonly {
    readonly params: readonly Type[];
    readonly returns: Type;
  }[];
}

const OPEN: MemberResolution = Object.freeze({
  status: "open",
  type: Object.freeze({ kind: "unknown", reason: "" }),
});
const MISSING: MemberResolution = Object.freeze({ status: "missing" });
const EMPTY_TYPES: readonly Type[] = Object.freeze([]);

/** Return the catalog entry for a built-in property, if the object declares one. */
function catalogEntry(object: ObjectName, name: string): PropertyEntry | undefined {
  return OBJECT_PROPERTIES.get(object)?.find((entry) => entry.name === name);
}

/**
 * Resolve one member read.
 *
 * `declared` supplies Extension declarations; when it answers, its answer wins.
 * Otherwise a closed object uses the catalog, and an open object is `open`.
 */
export function resolveMember(
  declared: MemberSource,
  object: ObjectName,
  name: string,
): MemberResolution {
  const fromJudgment = declared.member(object, name);
  if (fromJudgment.status !== "missing") {
    return fromJudgment;
  }
  const entry = catalogEntry(object, name);
  if (entry) {
    return Object.freeze({
      status: "read",
      type: entry.type,
      writeType: entry.writeType,
      writeAccepts: entry.writeAccepts ?? EMPTY_TYPES,
    });
  }
  return CLOSED_OBJECT_NAMES.has(object) ? MISSING : OPEN;
}

/** Resolve writing one member: writable with its write type, read-only, or missing. */
export function resolveMemberWrite(
  declared: MemberSource,
  object: ObjectName,
  name: string,
): MemberWrite {
  const resolution = resolveMember(declared, object, name);
  if (resolution.status === "missing") {
    return Object.freeze({ status: "missing" });
  }
  if (resolution.status === "open") {
    return Object.freeze({ status: "writable", writeType: resolution.type, accepts: EMPTY_TYPES });
  }
  if (resolution.writeType === undefined) {
    return Object.freeze({ status: "readOnly" });
  }
  return Object.freeze({
    status: "writable",
    writeType: resolution.writeType,
    accepts: resolution.writeAccepts,
  });
}

/** Return whether `object` names a chart object family. */
export function isChartObjectName(name: string): name is ChartObjectName {
  return name === "lines" || name === "notes" || name === "events";
}

/** Return the object type a member path reads, when the read is a chart array. */
export function chartArrayOf(type: Type): ChartObjectName | undefined {
  if (type.kind !== "array") {
    return undefined;
  }
  if (type.element.kind === "entityId") {
    return type.element.entity === "line"
      ? "lines"
      : type.element.entity === "note"
        ? "notes"
        : "events";
  }
  if (type.element.kind === "object") {
    return isChartObjectName(type.element.name) ? type.element.name : undefined;
  }
  return undefined;
}

/** Compare two declared write surfaces for equality; used by the registry's duplicate check. */
export function sameWriteSurface(left: Type | undefined, right: Type | undefined): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  return sameType(left, right);
}
