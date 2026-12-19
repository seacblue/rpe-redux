/** Core script compiler module.
 * Lexical scopes and symbol environments.
 *
 * A program is analyzed against a chain of frames. The root frame carries the
 * file-level parameters; each body (loop, branch) adds a frame. A name resolves
 * by walking outward, so an inner declaration shadows an outer one without
 * mutating it.
 *
 * Two rules are deliberate. A `define` declares in the frame that owns it, so a
 * variable declared inside a branch or loop body does not escape it. A loop body
 * frame is copied per analysis, so two sibling loops never see each other's
 * bindings. `set` writes an existing binding in place: the frame that declared a
 * variable is the frame that `set` mutates, even from an inner body.
 */

import type { NodePath } from "./ast.ts";
import type { ChartObjectName, Type } from "./types.ts";

/** One declared binding and the decisions made about it. */
export interface Binding {
  readonly name: string;
  readonly type: Type;
  /** Parameters are bound for the whole file and may not be redefined. */
  readonly bindTo: "parameter" | "variable" | "binding" | "loopVariable" | "constant";
  /** Set when a `define` or loop header created the binding. */
  readonly declaredAt: NodePath | undefined;
  /** Set when a later `set` wrote a value compatible with the declared type. */
  readonly writtenAt: NodePath | undefined;
  /**
   * True only in the scope that declared this name.
   *
   * A child frame inherits a copy of every visible binding, so "the scope has the
   * name" cannot answer "which frame owns it". Lowering needs the owning frame,
   * because `set` from an inner body must write the frame that declared the
   * variable rather than a shadow of it.
   */
  readonly own: boolean;
}

/** One lexical frame. */
export interface Scope {
  /** The node that opened this frame: a body path, or `[]` for the root. */
  readonly node: NodePath;
  /**
   * Stable identity shared by every binding snapshot inside the same lexical block.
   *
   * `declare` and `assignBinding` return new immutable `Scope` records while
   * keeping `frameKey` unchanged so lowering allocates one runtime frame per block
   * instead of one per declaration.
   */
  readonly frameKey: object;
  readonly parent: Scope | undefined;
  /** The depth of this scope; the root is zero. */
  readonly depth: number;
  /** Set when nothing in this scope can be relied on. */
  readonly unavailable:
    { readonly blockedBy: NodePath; readonly reason: UnavailableReason } | undefined;
  readonly bindings: ReadonlyMap<string, Binding>;
}

/** Why a scope is unavailable. */
export type UnavailableReason =
  "loop.source" | "loop.condition" | "repeat.count" | "for.range" | "branch.condition";

/** The root scope, carrying only the file parameters. */
export function createRootScope(parameters: ReadonlyMap<string, Type>): Scope {
  const bindings = new Map<string, Binding>();
  for (const [name, type] of parameters) {
    bindings.set(
      name,
      Object.freeze({
        name,
        type,
        bindTo: "parameter",
        declaredAt: undefined,
        writtenAt: undefined,
        own: true,
      }),
    );
  }
  return Object.freeze({
    node: Object.freeze([]),
    frameKey: Object.freeze({}),
    parent: undefined,
    depth: 0,
    unavailable: undefined,
    bindings: Object.freeze(bindings),
  });
}

/** The innermost binding named `name`, or undefined. */
export function lookup(scope: Scope, name: string): { binding: Binding; scope: Scope } | undefined {
  let current: Scope | undefined = scope;
  while (current) {
    const binding = current.bindings.get(name);
    if (binding) {
      return { binding, scope: current };
    }
    current = current.parent;
  }
  return undefined;
}

/** Return whether `name` resolves in `scope`. */
export function isBound(scope: Scope, name: string): boolean {
  return lookup(scope, name) !== undefined;
}

/**
 * The scope that declared `name`, walking outward from `scope`.
 *
 * A child frame inherits copies of every visible binding, so this cannot be
 * "the innermost scope that knows the name". It is the innermost scope that
 * declared it, which is the frame a write must address.
 */
export function declaringScope(scope: Scope, name: string): Scope | undefined {
  let current: Scope | undefined = scope;
  while (current) {
    if (current.bindings.get(name)?.own) {
      return current;
    }
    current = current.parent;
  }
  return lookup(scope, name)?.scope;
}

/** Open a child frame for the body at `node`, inheriting every visible binding. */
export function openScope(scope: Scope, node: NodePath): Scope {
  // Inherited bindings are visible but not owned here: only the frame that declared
  // a name may be treated as its owner when lowering allocates frames.
  const inherited = new Map<string, Binding>();
  for (const [name, binding] of scope.bindings) {
    inherited.set(name, binding.own ? Object.freeze({ ...binding, own: false }) : binding);
  }
  return Object.freeze({
    node: Object.freeze([...node]),
    frameKey: Object.freeze({}),
    parent: scope,
    depth: scope.depth + 1,
    unavailable: undefined,
    bindings: inherited,
  });
}

/** Declare a new binding in `scope`; the caller guarantees the name is fresh there. */
export function declare(
  scope: Scope,
  name: string,
  type: Type,
  bindTo: Binding["bindTo"],
  declaredAt: NodePath,
): Scope {
  const bindings = new Map(scope.bindings);
  bindings.set(name, { name, type, bindTo, declaredAt, writtenAt: undefined, own: true });
  return Object.freeze({ ...scope, bindings: Object.freeze(bindings) });
}

/** Record a validated `set` write without changing the binding's declared type. */
export function assignBinding(scope: Scope, name: string, writtenAt: NodePath): Scope {
  const bindings = new Map(scope.bindings);
  const existing = bindings.get(name);
  if (!existing) {
    return scope;
  }
  bindings.set(name, Object.freeze({ ...existing, writtenAt: Object.freeze([...writtenAt]) }));
  return Object.freeze({ ...scope, bindings: Object.freeze(bindings) });
}

/** Mark every scope from `scope` outward unavailable, so a body reports one root cause. */
export function markUnavailable(
  scope: Scope,
  blockedBy: NodePath,
  reason: UnavailableReason,
): Scope {
  return Object.freeze({
    ...scope,
    unavailable: Object.freeze({ blockedBy: Object.freeze([...blockedBy]), reason }),
  });
}

/** Return the outmost unavailable marker reachable from `scope`, if any. */
export function unavailableIn(
  scope: Scope,
): { readonly blockedBy: NodePath; readonly reason: UnavailableReason } | undefined {
  let current: Scope | undefined = scope;
  while (current) {
    if (current.unavailable) {
      return current.unavailable;
    }
    current = current.parent;
  }
  return undefined;
}

/** The chart object an object type names, when it names one. */
export function objectNameOf(type: Type): ChartObjectName | undefined {
  return type.kind === "object" &&
    (type.name === "lines" || type.name === "notes" || type.name === "events")
    ? type.name
    : undefined;
}
