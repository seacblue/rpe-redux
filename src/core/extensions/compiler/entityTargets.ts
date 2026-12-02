/** Resolves scope-visible UUID bindings for CRUD target pickers. */

import type { StatementRecord } from "./ir.ts";
import type { EntityName, EntityIdType, Type } from "./types.ts";

/** One UUID binding the editor may offer as a CRUD target. */
export interface EntityTargetCandidate {
  readonly name: string;
  readonly entity: EntityName;
  readonly type: EntityIdType;
  readonly bindTo: string;
}

/** Return the entity kind represented by one mutable object family. */
export function entityNameForObject(object: "lines" | "notes" | "events"): EntityName {
  return object === "lines" ? "line" : object === "notes" ? "note" : "event";
}

/** Return only scope bindings whose compiler type is the requested UUID type. */
export function entityTargetCandidates(
  record: Pick<StatementRecord, "bindings"> | undefined,
  entity: EntityName,
): readonly EntityTargetCandidate[] {
  if (!record) {
    return Object.freeze([]);
  }
  return Object.freeze(
    record.bindings.flatMap((binding) => {
      if (!isEntityId(binding.type, entity)) {
        return [];
      }
      return [
        Object.freeze({
          name: binding.name,
          entity,
          type: binding.type,
          bindTo: binding.bindTo,
        }),
      ];
    }),
  );
}

/** Narrow a compiler type to one entity UUID. */
function isEntityId(type: Type, entity: EntityName): type is EntityIdType {
  return type.kind === "entityId" && type.entity === entity;
}
