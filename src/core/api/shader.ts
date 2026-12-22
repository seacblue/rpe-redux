/**
 * Public facade for Extension-contributed runtime preview shaders and note fields.
 *
 * Passes and note fields are owner-scoped and ephemeral: they affect the mounted
 * preview while registered and disappear when the package is disabled or
 * unloaded. They never mutate chart data or enter undo history, and no chart
 * transaction, inspector, or other package can write the owner's runtime fields.
 */
import { extensionActionId } from "../extensions/capabilities.ts";
import {
  runtimeShaders,
  type RuntimeNoteFieldValue,
  type RuntimeShaderPassDefinition,
  type RuntimeShaderPassPatch,
} from "../edit/preview/runtimeShaders.ts";

/** Create a runtime shader facade for the host or one Extension owner. */
export function createShaderApi(owner?: string) {
  const idFor = (id: string): string =>
    owner && typeof id === "string" ? extensionActionId(owner, id) : id;
  return Object.freeze({
    /** List registered passes, or only this Extension's passes, in render order. */
    list: () => runtimeShaders.list(owner),
    /** Register or replace one full-screen runtime GLSL pass. */
    register: (definition: RuntimeShaderPassDefinition) => {
      if (owner && definition && typeof definition === "object" && !Array.isArray(definition)) {
        const id = typeof definition.id === "string" ? definition.id.trim() : definition.id;
        if (typeof id === "string" && id) {
          return runtimeShaders.register({ ...definition, id: idFor(id) }, owner);
        }
      }
      return runtimeShaders.register(definition, owner);
    },
    /** Update uniforms, target binding, source, order, or enablement of one pass. */
    update: (id: string, patch: RuntimeShaderPassPatch) =>
      runtimeShaders.update(idFor(id), patch, owner),
    /** Remove one pass owned by this facade. */
    unregister: (id: string) => runtimeShaders.unregister(idFor(id), owner),
    /** Enable one pass owned by this facade. */
    enable: (id: string) => runtimeShaders.setEnabled(idFor(id), true, owner),
    /** Disable one pass owned by this facade without removing it. */
    disable: (id: string) => runtimeShaders.setEnabled(idFor(id), false, owner),
    /** Set one transient field on a note by stable id for this facade's masks. */
    setNoteField: (noteId: string, field: string, value: RuntimeNoteFieldValue) =>
      runtimeShaders.setNoteField(noteId, field, value, owner),
    /** Clear one transient note field set by this facade. */
    clearNoteField: (noteId: string, field: string) =>
      runtimeShaders.clearNoteField(noteId, field, owner),
    /** Read one transient note field set by this facade, or null. */
    getNoteField: (noteId: string, field: string) =>
      runtimeShaders.getNoteField(noteId, field, owner),
  });
}

/** Complete host facade used by development and automation. */
export const shader = createShaderApi();

export type { RuntimeShaderPassPatch } from "../edit/preview/runtimeShaders.ts";

export type {
  RuntimeNoteFieldValue,
  RuntimeShaderLayerMaskDefinition,
  RuntimeShaderMaskBinding,
  RuntimeShaderMaskDefinition,
  RuntimeShaderNoteFieldMaskDefinition,
  RuntimeShaderPassDefinition,
  RuntimeShaderPassStatus,
  RuntimeShaderPosition,
  RuntimeShaderRenderPass,
  RuntimeShaderUniforms,
  RuntimeShaderUniformValue,
} from "../edit/preview/runtimeShaders.ts";

/** Public runtime shader handle type. */
export type ShaderHandle = typeof shader;
