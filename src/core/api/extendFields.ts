/** Public facade for Extension-contributed extensible chart-field schemas. */
import { extensionActionId } from "../extensions/capabilities.ts";
import { extendFields, type ExtendFieldDefinition } from "../global/chart/extendFields.ts";

/** Create a chart-object field facade for the host or one Extension owner. */
export function createExtendFieldsApi(owner?: string) {
  const idFor = (id: string): string => (owner ? extensionActionId(owner, id) : id);
  return Object.freeze({
    /** List native chart-object fields, or only this Extension's fields. */
    list: () => extendFields.list(owner),
    /** Register one native inspector and batch-edit field. */
    register: (definition: ExtendFieldDefinition) =>
      extendFields.register({ ...definition, id: idFor(definition.id) }, owner),
    /** Remove one field owned by this facade. */
    unregister: (id: string) => extendFields.unregister(idFor(id), owner),
  });
}

/** Complete host facade for development and automation. */
export const extendFieldsApi = createExtendFieldsApi();

export type {
  ExtendFieldDefinition,
  ExtendFieldOption,
  ExtendFieldStatus,
} from "../global/chart/extendFields.ts";
