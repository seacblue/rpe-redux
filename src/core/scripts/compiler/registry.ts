/** Core script compiler module.
 * Extension declarations: properties and methods an Extension contributes to the
 * script language.
 *
 * The registry depends on this module's type algebra, never on `steps.ts`, which
 * is what removes the old circular dependency. A declaration is plain data, so a
 * snapshot can be built from the Extension runtime, frozen, and compiled against
 * without the compiler holding a live registry handle.
 *
 * Declarations are keyed by `owner:id` exactly as the persisted registrations
 * are, so removing one Extension removes exactly what it contributed.
 */

import type { MemberResolution, MemberSource, MethodOverloads } from "./symbols.ts";
import type { ChartObjectName, ObjectName, Type } from "./types.ts";

/** An owner-local identity, matching the persisted Expression registration shape. */
export interface DeclarationRef {
  readonly owner: string;
  readonly id: string;
}

/** A property an Extension adds to one chart object type. */
export interface PropertyDeclaration {
  readonly ref: DeclarationRef;
  readonly object: ChartObjectName;
  readonly name: string;
  readonly readType: Type;
  /** Absent means the property is read-only. */
  readonly writeType?: Type;
  /** Extra accepted spellings of the written type. */
  readonly writeAccepts?: readonly Type[];
}

/** A method an Extension adds, with its receiver patterns and overloads. */
export interface MethodDeclaration {
  readonly ref: DeclarationRef;
  readonly name: string;
  /** The receiver types this method applies to. */
  readonly receivers: readonly Type[];
  readonly overloads: readonly {
    readonly params: readonly Type[];
    readonly returns: Type;
  }[];
}

/** Everything one snapshot declares. */
export interface DeclarationSnapshot {
  readonly properties: readonly PropertyDeclaration[];
  readonly methods: readonly MethodDeclaration[];
}

/** The empty snapshot. */
export const EMPTY_DECLARATIONS: DeclarationSnapshot = Object.freeze({
  properties: Object.freeze([]),
  methods: Object.freeze([]),
});

/** A thrown declaration error; the registry never silently repairs a declaration. */
export class DeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeclarationError";
  }
}

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Check that a declaration names a usable identifier, so a script can reference it. */
function checkName(name: string, label: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new DeclarationError(`${label} name must be a safe identifier: ${name}`);
  }
}

/** Check that a declaration is internally consistent. */
export function validateDeclaration(declaration: PropertyDeclaration | MethodDeclaration): void {
  if (!declaration.ref.owner || !declaration.ref.id) {
    throw new DeclarationError("A declaration needs an owner and an id");
  }
  if ("overloads" in declaration) {
    const method = declaration as MethodDeclaration;
    checkName(method.name, "Method");
    if (method.receivers.length === 0) {
      throw new DeclarationError(`Method ${method.name} needs at least one receiver`);
    }
    if (method.overloads.length === 0) {
      throw new DeclarationError(`Method ${method.name} needs at least one overload`);
    }
    return;
  }
  const property = declaration as PropertyDeclaration;
  checkName(property.name, "Field");
  if (property.object !== "lines" && property.object !== "notes" && property.object !== "events") {
    throw new DeclarationError(`Field ${property.name} targets an unknown object type`);
  }
}

/** Check a snapshot for malformed, duplicate, or conflicting declarations; throws on the first. */
export function validateSnapshot(source: DeclarationSnapshot): void {
  const seen = new Set<string>();
  for (const property of source.properties) {
    validateDeclaration(property);
    const key = `property:${property.ref.owner}:${property.ref.id}`;
    if (seen.has(key)) {
      throw new DeclarationError(
        `Declaration is already registered: ${property.ref.owner}:${property.ref.id}`,
      );
    }
    seen.add(key);
  }
  for (const method of source.methods) {
    validateDeclaration(method);
    const key = `method:${method.ref.owner}:${method.ref.id}`;
    if (seen.has(key)) {
      throw new DeclarationError(
        `Declaration is already registered: ${method.ref.owner}:${method.ref.id}`,
      );
    }
    seen.add(key);
  }
}

/** A frozen declaration snapshot with the lookup the compiler needs. */
export interface Registry extends MemberSource {
  readonly snapshot: DeclarationSnapshot;
}

/** Build the lookup surface the compiler uses, over a fixed declaration snapshot. */
export function registryFrom(snapshot: DeclarationSnapshot): Registry {
  const byObject = new Map<string, Map<string, PropertyDeclaration>>();
  for (const property of snapshot.properties) {
    const table = byObject.get(property.object) ?? new Map();
    table.set(property.name, property);
    byObject.set(property.object, table);
  }
  const methodsByName = new Map<string, MethodDeclaration[]>();
  for (const method of snapshot.methods) {
    const list = methodsByName.get(method.name) ?? [];
    list.push(method);
    methodsByName.set(method.name, list);
  }
  return Object.freeze({
    snapshot,
    member(object: ObjectName, name: string): MemberResolution {
      const declaration = byObject.get(object)?.get(name);
      if (!declaration) {
        return { status: "missing" };
      }
      return {
        status: "read",
        type: declaration.readType,
        writeType: declaration.writeType,
        writeAccepts: declaration.writeAccepts ?? [],
      };
    },
    method(name: string, receiverKey: string): MethodOverloads | undefined {
      const declarations = methodsByName.get(name);
      if (!declarations) {
        return undefined;
      }
      const overloads: MethodOverloads["overloads"][number][] = [];
      for (const declaration of declarations) {
        if (
          !declaration.receivers.some((candidate) => receiverKeyMatches(candidate, receiverKey))
        ) {
          continue;
        }
        for (const overload of declaration.overloads) {
          overloads.push(overload);
        }
      }
      return overloads.length === 0 ? undefined : { overloads };
    },
  });
}

/** Return whether a declared receiver names the same family as the receiver key. */
function receiverKeyMatches(declared: Type, receiverKey: string): boolean {
  if (declared.kind === "object" || declared.kind === "primitive") {
    return declared.name === receiverKey;
  }
  if (declared.kind === "entityId") {
    const mapped =
      declared.entity === "line" ? "lines" : declared.entity === "note" ? "notes" : "events";
    return mapped === receiverKey;
  }
  return declared.kind === "array" && receiverKey === "array";
}
