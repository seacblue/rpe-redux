/** Resolves scope-visible and semantic entity target candidates for CRUD target pickers. */

import type { SemanticTargetRef } from "./ast.ts";
import type { StatementRecord } from "./ir.ts";
import type { EntityName, EntityIdType, Type } from "./types.ts";

/** One entity target candidate the editor may offer as a CRUD target. */
export interface EntityTargetCandidate {
  readonly name: string;
  readonly entity: EntityName;
  readonly type: EntityIdType;
  readonly bindTo: string;
  /** Portable semantic target reference persisted instead of transient runtime UUIDs. */
  readonly ref: SemanticTargetRef;
  /** Optional display hint (for example judge-line name or selection description). */
  readonly label?: string;
}

/** Optional chart context used to synthesize portable line/selection target candidates. */
export interface SemanticTargetContext {
  readonly includeSelection?: boolean;
  readonly lines?: readonly { readonly index: number; readonly name?: string }[];
}

/** Return the entity kind represented by one mutable object family. */
export function entityNameForObject(object: "lines" | "notes" | "events"): EntityName {
  return object === "lines" ? "line" : object === "notes" ? "note" : "event";
}

/**
 * Return scope-visible bindings matching `entity`, plus optional portable semantic
 * targets (selection, line index, line name) when `context` is provided.
 */
export function entityTargetCandidates(
  record: Pick<StatementRecord, "bindings"> | undefined,
  entity: EntityName,
  context?: SemanticTargetContext,
): readonly EntityTargetCandidate[] {
  const results: EntityTargetCandidate[] = [];
  if (record) {
    for (const binding of record.bindings) {
      if (!isEntityId(binding.type, entity)) {
        continue;
      }
      const ref: SemanticTargetRef =
        binding.bindTo === "parameter"
          ? { mode: "param", name: binding.name }
          : { mode: "binding", name: binding.name };
      results.push(
        Object.freeze({
          name: binding.name,
          entity,
          type: binding.type,
          bindTo: binding.bindTo,
          ref: Object.freeze(ref),
        }),
      );
    }
  }
  if (!context) {
    return Object.freeze(results);
  }
  const idType: EntityIdType = Object.freeze({ kind: "entityId", entity });
  if (context.includeSelection !== false) {
    results.push(
      Object.freeze({
        name: `selection.${entity}`,
        entity,
        type: idType,
        bindTo: "selection",
        ref: Object.freeze({ mode: "selection", entity, index: 0 }),
      }),
    );
  }
  if (entity === "line" && context.lines) {
    const seenNames = new Set<string>();
    for (const line of context.lines) {
      const trimmed = typeof line.name === "string" ? line.name.trim() : "";
      results.push(
        Object.freeze({
          name: `line#${line.index}`,
          entity: "line",
          type: idType,
          bindTo: "lineByIndex",
          ref: Object.freeze({ mode: "lineByIndex", index: line.index }),
          ...(trimmed ? { label: trimmed } : {}),
        }),
      );
      if (trimmed && !seenNames.has(trimmed)) {
        seenNames.add(trimmed);
        results.push(
          Object.freeze({
            name: `line:${trimmed}`,
            entity: "line",
            type: idType,
            bindTo: "lineByName",
            ref: Object.freeze({ mode: "lineByName", name: trimmed }),
            label: trimmed,
          }),
        );
      }
    }
  }
  return Object.freeze(results);
}

/** Narrow a compiler type to one entity UUID. */
function isEntityId(type: Type, entity: EntityName): type is EntityIdType {
  return type.kind === "entityId" && type.entity === entity;
}
