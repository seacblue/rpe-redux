/* eslint-disable max-lines -- pass, mask, and owner-scoped note-field state share one registry lifecycle. */
/**
 * Owns Extension-contributed runtime shader passes and runtime note fields.
 *
 * Passes are transient host state: registering, updating, enabling, or removing
 * one never edits the chart, enters undo history, or exports with the chart.
 * Runtime note fields are transient, owner-scoped values keyed by stable note
 * id. Regular chart editing, inspectors, and other packages cannot read or
 * change them; only the owning Extension writes them, and the preview consumes
 * them when painting per-note field masks for that owner's shader passes.
 */
import { ApiProtocolError } from "../../contracts/result.ts";
import {
  chartRenderLayer,
  isMaskableChartRenderLayer,
  maskSelectionForLayers,
  renderLayerSelectorKey,
  type ChartRenderLayerId,
} from "../../global/chart/shader/renderLayers.ts";
import { utf8ByteLength } from "../../utils/text.ts";

/** Where a runtime pass runs relative to chart-authored shader effects. */
export type RuntimeShaderPosition = "before-chart" | "after-chart";

/** A primitive value attached to one note at runtime. */
export type RuntimeNoteFieldValue = string | number | boolean;

/** One numeric uniform value; vectors use one to four components. */
export type RuntimeShaderUniformValue = number | readonly number[];

/** Custom uniform values supplied by a runtime shader pass. */
export type RuntimeShaderUniforms = Readonly<Record<string, RuntimeShaderUniformValue>>;

/** Semantic note layers selectable by a runtime shader mask. */
export interface RuntimeShaderLayerMaskDefinition {
  readonly kind?: "layers";
  readonly layers: readonly ChartRenderLayerId[];
}

/** Selects notes carrying one owner-scoped runtime field value. */
export interface RuntimeShaderNoteFieldMaskDefinition {
  readonly kind: "note-field";
  readonly field: string;
  readonly value: RuntimeNoteFieldValue;
}

/** Selector embedded in a runtime pass to restrict the shader to matched notes. */
export type RuntimeShaderMaskDefinition =
  RuntimeShaderLayerMaskDefinition | RuntimeShaderNoteFieldMaskDefinition;

/** Resolved selector passed to the renderer's shared mask atlases. */
export interface RuntimeShaderMaskBinding {
  readonly key: string;
  readonly atlas: "layers" | "note-fields";
  readonly selection: readonly [number, number, number, number];
  readonly layers?: readonly ChartRenderLayerId[];
  readonly field?: string;
  readonly value?: RuntimeNoteFieldValue;
  /** Present on note-field bindings; the owning Extension namespace. */
  readonly owner?: string;
}

/** Public definition for one Extension runtime shader pass. */
export interface RuntimeShaderPassDefinition {
  readonly id: string;
  readonly label: string;
  /** GLSL fragment shader source adapted by the preview pipeline. */
  readonly source: string;
  /** Custom uniforms; built-in engine uniforms are owned by the host. */
  readonly values?: RuntimeShaderUniforms;
  readonly position?: RuntimeShaderPosition;
  readonly order?: number;
  readonly enabled?: boolean;
  /** Composite the game HUD into the pass input; defaults to true. */
  readonly global?: boolean;
  /** Note layer or runtime note-field selector sampled by this pass. */
  readonly mask?: RuntimeShaderMaskDefinition;
}

/** Incremental changes accepted by `update` while a pass is registered. */
export interface RuntimeShaderPassPatch {
  readonly label?: string;
  readonly source?: string;
  readonly values?: RuntimeShaderUniforms;
  readonly position?: RuntimeShaderPosition;
  readonly order?: number;
  readonly enabled?: boolean;
  readonly global?: boolean;
  /** Null removes the mask selector. */
  readonly mask?: RuntimeShaderMaskDefinition | null;
}

/** Read-only view of one stored runtime shader pass. */
export interface RuntimeShaderPassStatus {
  readonly id: string;
  readonly owner?: string;
  readonly label: string;
  readonly source: string;
  readonly values: RuntimeShaderUniforms;
  readonly position: RuntimeShaderPosition;
  readonly order: number;
  readonly enabled: boolean;
  readonly global: boolean;
  readonly mask?: RuntimeShaderMaskDefinition;
}

/** One enabled pass in render order, shaped for the preview shader pipeline. */
export interface RuntimeShaderRenderPass {
  /** Internal program key; `source(runtimePassId)` resolves the GLSL text. */
  readonly shader: string;
  readonly runtimePassId: string;
  readonly values: RuntimeShaderUniforms;
  readonly global: boolean;
  readonly mask?: RuntimeShaderMaskBinding;
}

const PASS_ID = /^[a-z][a-z0-9._-]{0,191}$/u;
const UNIFORM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
const NOTE_FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/u;
const MAX_PASSES_PER_OWNER = 8;
const MAX_PASSES_TOTAL = 32;
const MAX_SOURCE_BYTES = 32_768;
const MAX_LABEL_LENGTH = 80;
const MAX_UNIFORMS = 16;
const MAX_UNIFORM_COMPONENTS = 4;
const MAX_NOTE_FIELD_MASKS = 4;
const MAX_NOTE_FIELDS_PER_OWNER = 16;
const MAX_NOTE_FIELD_ENTRIES_PER_OWNER = 4096;
const MAX_NOTE_FIELD_STRING_LENGTH = 128;
const MAX_NOTE_ID_LENGTH = 128;
const EMPTY_VALUES: RuntimeShaderUniforms = Object.freeze({});

/** Engine-owned uniforms a package value cannot override. */
const RESERVED_UNIFORMS = new Set([
  "CC_Texture0",
  "screenTexture",
  "u_texture",
  "u_time",
  "time",
  "screenSize",
  "resolution",
  "rpenSurfaceSize",
  "rpeRectMin",
  "rpeRectMax",
  "u_layerMask",
  "u_layerMaskSelection",
  "u_noteFieldMask",
  "u_noteFieldMaskSelection",
  "u_beat",
  "u_chartSeconds",
  "u_playing",
  "u_playbackRate",
]);

interface NormalizedDefinition {
  readonly id: string;
  readonly label: string;
  readonly source: string;
  readonly values: RuntimeShaderUniforms;
  readonly position: RuntimeShaderPosition;
  readonly order: number;
  readonly global: boolean;
  readonly mask?: RuntimeShaderMaskDefinition;
}

interface StoredPass {
  definition: NormalizedDefinition;
  owner?: string;
  sequence: number;
  enabled: boolean;
}

/** Throw one stable protocol error for invalid runtime shader input. */
function fail(
  code: "invalid_request" | "not_found" | "conflict" | "limit_exceeded",
  message: string,
): never {
  throw new ApiProtocolError(code, message);
}

/** Read a plain object argument or fail with a stable invalid-request error. */
function requireObject(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("invalid_request", message);
  }
  return value as Record<string, unknown>;
}

/** Validate one pass id accepted by the host registry. */
function requireId(value: unknown): string {
  if (typeof value !== "string") {
    fail("invalid_request", "Runtime shader pass id must be a string");
  }
  const id = value.trim();
  if (!PASS_ID.test(id)) {
    fail("invalid_request", `Runtime shader pass id is invalid: ${value}`);
  }
  return id;
}

/** Validate one display label. */
function requireLabel(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    fail("invalid_request", "Runtime shader pass label must not be empty");
  }
  const label = value.trim();
  if (label.length > MAX_LABEL_LENGTH) {
    fail("limit_exceeded", `Runtime shader pass label exceeds ${MAX_LABEL_LENGTH} characters`);
  }
  return label;
}

/** Validate one shader source. */
function requireSource(value: unknown): string {
  if (typeof value !== "string") {
    fail("invalid_request", "Runtime shader pass source must be a string");
  }
  const source = value.trim();
  if (!source) {
    fail("invalid_request", "Runtime shader pass source must not be empty");
  }
  if (source.includes("\u0000")) {
    fail("invalid_request", "Runtime shader pass source must not contain null characters");
  }
  if (utf8ByteLength(source) > MAX_SOURCE_BYTES) {
    fail("limit_exceeded", `Runtime shader pass source exceeds ${MAX_SOURCE_BYTES} bytes`);
  }
  return source;
}

/** Validate one custom uniform table. */
function requireValues(value: unknown): RuntimeShaderUniforms {
  if (value === undefined) {
    return EMPTY_VALUES;
  }
  const record = requireObject(value, "Runtime shader pass values must be an object");
  const entries = Object.entries(record);
  if (entries.length > MAX_UNIFORMS) {
    fail("limit_exceeded", `Runtime shader pass supports at most ${MAX_UNIFORMS} uniforms`);
  }
  const normalized: Record<string, RuntimeShaderUniformValue> = {};
  for (const [name, raw] of entries) {
    if (!UNIFORM_NAME.test(name)) {
      fail("invalid_request", `Runtime shader uniform name is invalid: ${name}`);
    }
    if (RESERVED_UNIFORMS.has(name)) {
      fail("invalid_request", `Runtime shader uniform is host-owned: ${name}`);
    }
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) {
        fail("invalid_request", `Runtime shader uniform value is not finite: ${name}`);
      }
      normalized[name] = raw;
      continue;
    }
    if (
      !Array.isArray(raw) ||
      raw.length < 1 ||
      raw.length > MAX_UNIFORM_COMPONENTS ||
      raw.some((entry) => typeof entry !== "number" || !Number.isFinite(entry))
    ) {
      fail(
        "invalid_request",
        `Runtime shader uniform must be a finite number or a vector of up to ${MAX_UNIFORM_COMPONENTS} finite numbers: ${name}`,
      );
    }
    normalized[name] = Object.freeze([...(raw as number[])]);
  }
  return Object.freeze(normalized);
}

/** Validate one runtime note-field name. */
function requireNoteFieldName(value: unknown): string {
  if (typeof value !== "string") {
    fail("invalid_request", "Runtime note field name must be a string");
  }
  const field = value.trim();
  if (!NOTE_FIELD_NAME.test(field)) {
    fail("invalid_request", `Runtime note field name is invalid: ${value}`);
  }
  return field;
}

/** Validate one runtime note-field value. */
function requireNoteFieldValue(value: unknown): RuntimeNoteFieldValue {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("invalid_request", "Runtime note field number must be finite");
    }
    return value;
  }
  if (typeof value === "string") {
    if (value.length > MAX_NOTE_FIELD_STRING_LENGTH) {
      fail(
        "limit_exceeded",
        `Runtime note field string exceeds ${MAX_NOTE_FIELD_STRING_LENGTH} characters`,
      );
    }
    return value;
  }
  fail("invalid_request", "Runtime note field value must be a string, finite number, or boolean");
}

/** Validate one note id addressed by runtime field state. */
function requireNoteId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > MAX_NOTE_ID_LENGTH ||
    value.trim() !== value
  ) {
    fail("invalid_request", "Runtime note field note id must be a non-empty stable id");
  }
  return value;
}

/** Validate one runtime pass mask selector. */
function requireMask(value: unknown, id: string): RuntimeShaderMaskDefinition | undefined {
  if (value === undefined) {
    return undefined;
  }
  const record = requireObject(value, `Runtime shader pass mask is invalid: ${id}`);
  if (record.kind === "note-field") {
    return Object.freeze({
      kind: "note-field" as const,
      field: requireNoteFieldName(record.field),
      value: requireNoteFieldValue(record.value),
    });
  }
  if (record.kind !== undefined && record.kind !== "layers") {
    fail("invalid_request", `Runtime shader pass mask kind is invalid: ${id}`);
  }
  if (!Array.isArray(record.layers) || record.layers.length === 0) {
    fail("invalid_request", `Runtime shader layer mask must name at least one layer: ${id}`);
  }
  const layers: ChartRenderLayerId[] = [];
  for (const raw of record.layers) {
    if (typeof raw !== "string" || !chartRenderLayer(raw)) {
      fail("invalid_request", `Runtime shader layer mask names an unknown layer: ${String(raw)}`);
    }
    const layer = raw as ChartRenderLayerId;
    if (!isMaskableChartRenderLayer(layer)) {
      fail(
        "invalid_request",
        `Runtime shader layer mask is not renderable by the preview: ${layer}`,
      );
    }
    layers.push(layer);
  }
  const unique = Object.freeze([...new Set(layers)].sort()) as readonly ChartRenderLayerId[];
  return Object.freeze({
    ...(record.kind === "layers" ? { kind: "layers" as const } : {}),
    layers: unique,
  });
}

/** Validate one runtime position. */
function requirePosition(value: unknown): RuntimeShaderPosition {
  if (value !== "before-chart" && value !== "after-chart") {
    fail("invalid_request", "Runtime shader pass position must be before-chart or after-chart");
  }
  return value;
}

/** Freeze a complete validated pass definition. */
function normalizeDefinition(input: Record<string, unknown>): NormalizedDefinition {
  const id = requireId(input.id);
  const label = requireLabel(input.label);
  const position = requirePosition(input.position ?? "after-chart");
  const order = input.order ?? 0;
  if (typeof order !== "number" || !Number.isFinite(order)) {
    fail("invalid_request", `Runtime shader pass order is invalid: ${id}`);
  }
  if (input.global !== undefined && typeof input.global !== "boolean") {
    fail("invalid_request", `Runtime shader pass global flag must be boolean: ${id}`);
  }
  const source = requireSource(input.source);
  const values = requireValues(input.values);
  const mask = requireMask(input.mask, id);
  return Object.freeze({
    id,
    label,
    source,
    values,
    position,
    order,
    global: input.global ?? true,
    ...(mask ? { mask } : {}),
  });
}

/** Project one stored pass into a frozen public status. */
function toStatus(pass: StoredPass): RuntimeShaderPassStatus {
  return Object.freeze({
    ...pass.definition,
    ...(pass.owner ? { owner: pass.owner } : {}),
    enabled: pass.enabled,
  });
}

/** Compare two passes in deterministic render order. */
function comparePasses(left: StoredPass, right: StoredPass): number {
  const leftPosition = left.definition.position === "before-chart" ? 0 : 1;
  const rightPosition = right.definition.position === "before-chart" ? 0 : 1;
  return (
    leftPosition - rightPosition ||
    left.definition.order - right.definition.order ||
    left.sequence - right.sequence
  );
}

/** Stable key identifying one owner's note-field selector. */
function fieldSelectorKey(
  owner: string | undefined,
  mask: RuntimeShaderNoteFieldMaskDefinition,
): string {
  return JSON.stringify([owner ?? null, mask.field, mask.value]);
}

/** Owner-scoped registry of transient preview shader passes and note fields. */
export class RuntimeShaderPassRegistry {
  private readonly passes = new Map<string, StoredPass>();
  private readonly noteFields = new Map<string, Map<string, Map<string, RuntimeNoteFieldValue>>>();
  private readonly listeners = new Set<() => void>();
  private nextSequence = 0;
  private revision = 0;

  /** Register a new pass or replace one owned by the same caller. */
  register(definition: RuntimeShaderPassDefinition, owner?: string): RuntimeShaderPassStatus {
    const input = requireObject(definition, "Runtime shader pass definition must be an object");
    const id = requireId(input.id);
    const previous = this.passes.get(id);
    if (previous && previous.owner !== owner) {
      fail("conflict", `Runtime shader pass is owned by another Extension: ${id}`);
    }
    if (!previous) {
      const ownerCount = [...this.passes.values()].filter((pass) => pass.owner === owner).length;
      if (ownerCount >= MAX_PASSES_PER_OWNER || this.passes.size >= MAX_PASSES_TOTAL) {
        fail("limit_exceeded", `Runtime shader pass limit reached: ${id}`);
      }
    }
    if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
      fail("invalid_request", `Runtime shader pass enabled flag must be boolean: ${id}`);
    }
    const normalized = normalizeDefinition(input);
    this.assertMaskCapacity(id, owner, normalized.mask);
    const stored: StoredPass = {
      definition: normalized,
      owner,
      sequence: previous?.sequence ?? this.nextSequence++,
      enabled: input.enabled ?? previous?.enabled ?? true,
    };
    this.passes.set(id, stored);
    this.changed();
    return toStatus(stored);
  }

  /** Apply a validated patch to one pass owned by the caller. */
  update(id: string, patch: RuntimeShaderPassPatch, owner?: string): RuntimeShaderPassStatus {
    const key = requireId(id);
    const pass = this.requirePass(key, owner);
    const input = requireObject(patch, "Runtime shader pass patch must be an object");
    const merged: Record<string, unknown> = {
      id: key,
      label: input.label !== undefined ? input.label : pass.definition.label,
      source: input.source !== undefined ? input.source : pass.definition.source,
      values: input.values !== undefined ? input.values : pass.definition.values,
      position: input.position !== undefined ? input.position : pass.definition.position,
      order: input.order !== undefined ? input.order : pass.definition.order,
      global: input.global !== undefined ? input.global : pass.definition.global,
      mask:
        input.mask === null
          ? undefined
          : input.mask !== undefined
            ? input.mask
            : pass.definition.mask,
    };
    if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
      fail("invalid_request", `Runtime shader pass enabled flag must be boolean: ${key}`);
    }
    if (
      input.order !== undefined &&
      (typeof input.order !== "number" || !Number.isFinite(input.order))
    ) {
      fail("invalid_request", `Runtime shader pass order is invalid: ${key}`);
    }
    if (input.global !== undefined && typeof input.global !== "boolean") {
      fail("invalid_request", `Runtime shader pass global flag must be boolean: ${key}`);
    }
    const normalized = normalizeDefinition(merged);
    this.assertMaskCapacity(key, pass.owner, normalized.mask);
    pass.definition = normalized;
    if (input.enabled !== undefined) {
      pass.enabled = input.enabled;
    }
    this.changed();
    return toStatus(pass);
  }

  /** Enable or disable one pass. */
  setEnabled(id: string, enabled: boolean, owner?: string): RuntimeShaderPassStatus {
    const pass = this.requirePass(requireId(id), owner);
    if (pass.enabled !== enabled) {
      pass.enabled = enabled;
      this.changed();
    }
    return toStatus(pass);
  }

  /** Remove one owned pass; false when no pass has that id. */
  unregister(id: string, owner?: string): boolean {
    const key = typeof id === "string" ? id.trim() : "";
    const pass = this.passes.get(key);
    if (!pass) {
      return false;
    }
    if (owner !== undefined && pass.owner !== owner) {
      fail("conflict", `Runtime shader pass is owned by another Extension: ${key}`);
    }
    this.passes.delete(key);
    this.changed();
    return true;
  }

  /** Remove every pass and runtime note field owned by one Extension. */
  removeOwner(owner: string): number {
    let removed = 0;
    for (const [id, pass] of this.passes) {
      if (pass.owner === owner) {
        this.passes.delete(id);
        removed += 1;
      }
    }
    if (this.noteFields.delete(owner)) {
      removed += 1;
    }
    if (removed) {
      this.changed();
    }
    return removed;
  }

  /** List passes in deterministic render order, optionally for one owner. */
  list(owner?: string): readonly RuntimeShaderPassStatus[] {
    return Object.freeze(
      [...this.passes.values()]
        .filter((pass) => owner === undefined || pass.owner === owner)
        .sort(comparePasses)
        .map(toStatus),
    );
  }

  /** Enabled passes for one stage or every stage in render order. */
  active(position?: RuntimeShaderPosition): readonly RuntimeShaderRenderPass[] {
    const enabled = this.enabledPasses();
    const bindings = this.buildMaskBindings(enabled);
    return Object.freeze(
      enabled
        .filter((pass) => position === undefined || pass.definition.position === position)
        .map((pass) => {
          const mask = bindings.byPass.get(pass.definition.id);
          return Object.freeze({
            shader: `runtime:${pass.definition.id}`,
            runtimePassId: pass.definition.id,
            values: pass.definition.values,
            global: pass.definition.global,
            ...(mask ? { mask } : {}),
          });
        }),
    );
  }

  /** Note-field bindings for enabled passes, in the same channel order as `active`. */
  activeNoteFieldMaskBindings(): readonly RuntimeShaderMaskBinding[] {
    return this.buildMaskBindings(this.enabledPasses()).uniqueFields;
  }

  /** Return the GLSL source of one registered pass. */
  source(id: string): string | null {
    return this.passes.get(id)?.definition.source ?? null;
  }

  /** Whether at least one enabled pass participates in the preview. */
  hasEnabled(): boolean {
    return this.enabledPasses().length > 0;
  }

  /** Whether an enabled pass needs the semantic note-layer atlas. */
  hasLayerMask(): boolean {
    return this.enabledPasses().some(
      (pass) => pass.definition.mask !== undefined && pass.definition.mask.kind !== "note-field",
    );
  }

  /** Whether an enabled pass needs the runtime note-field atlas. */
  hasNoteFieldMask(): boolean {
    return this.enabledPasses().some((pass) => pass.definition.mask?.kind === "note-field");
  }

  /** Attach one runtime-only field to a note for the owning facade. */
  setNoteField(noteId: string, field: string, value: RuntimeNoteFieldValue, owner?: string): void {
    const noteKey = requireNoteId(noteId);
    const fieldKey = requireNoteFieldName(field);
    const fieldValue = requireNoteFieldValue(value);
    const ownerKey = owner ?? "";
    let fields = this.noteFields.get(ownerKey);
    if (!fields) {
      fields = new Map();
      this.noteFields.set(ownerKey, fields);
    }
    let notes = fields.get(fieldKey);
    if (!notes) {
      if (fields.size >= MAX_NOTE_FIELDS_PER_OWNER) {
        fail(
          "limit_exceeded",
          `Runtime note field limit reached for owner: ${MAX_NOTE_FIELDS_PER_OWNER}`,
        );
      }
      notes = new Map();
      fields.set(fieldKey, notes);
    }
    if (Object.is(notes.get(noteKey), fieldValue)) {
      return;
    }
    if (
      !notes.has(noteKey) &&
      this.noteFieldEntryCount(fields) >= MAX_NOTE_FIELD_ENTRIES_PER_OWNER
    ) {
      if (notes.size === 0) {
        fields.delete(fieldKey);
      }
      if (fields.size === 0) {
        this.noteFields.delete(ownerKey);
      }
      fail(
        "limit_exceeded",
        `Runtime note field entry limit reached for owner: ${MAX_NOTE_FIELD_ENTRIES_PER_OWNER}`,
      );
    }
    notes.set(noteKey, fieldValue);
    this.changed();
  }

  /** Remove one runtime note field value; true when a value was present. */
  clearNoteField(noteId: string, field: string, owner?: string): boolean {
    const noteKey = requireNoteId(noteId);
    const fieldKey = requireNoteFieldName(field);
    const ownerKey = owner ?? "";
    const fields = this.noteFields.get(ownerKey);
    const notes = fields?.get(fieldKey);
    if (!fields || !notes || !notes.delete(noteKey)) {
      return false;
    }
    if (notes.size === 0) {
      fields.delete(fieldKey);
    }
    if (fields.size === 0) {
      this.noteFields.delete(ownerKey);
    }
    this.changed();
    return true;
  }

  /** Read one runtime note field value for the owning facade, or null. */
  getNoteField(noteId: string, field: string, owner?: string): RuntimeNoteFieldValue | null {
    const noteKey = requireNoteId(noteId);
    const fieldKey = requireNoteFieldName(field);
    return (
      this.noteFields
        .get(owner ?? "")
        ?.get(fieldKey)
        ?.get(noteKey) ?? null
    );
  }

  /** Fast renderer lookup scoped to the pass owner. */
  noteFieldValue(
    owner: string | undefined,
    noteId: string,
    field: string,
  ): RuntimeNoteFieldValue | null {
    return (
      this.noteFields
        .get(owner ?? "")
        ?.get(field)
        ?.get(noteId) ?? null
    );
  }

  /** Current registry revision, used to invalidate preview and compilation caches. */
  getRevision(): number {
    return this.revision;
  }

  /** Subscribe to pass, enablement, and runtime field changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private requirePass(id: string, owner?: string): StoredPass {
    const pass = this.passes.get(id);
    if (!pass) {
      fail("not_found", `Runtime shader pass is not registered: ${id}`);
    }
    if (owner !== undefined && pass.owner !== owner) {
      fail("conflict", `Runtime shader pass is owned by another Extension: ${id}`);
    }
    return pass;
  }

  private enabledPasses(): StoredPass[] {
    return [...this.passes.values()].filter((pass) => pass.enabled).sort(comparePasses);
  }

  private noteFieldEntryCount(fields: Map<string, Map<string, RuntimeNoteFieldValue>>): number {
    let count = 0;
    for (const notes of fields.values()) {
      count += notes.size;
    }
    return count;
  }

  /** Ensure at most four distinct enabled-capable field selectors exist. */
  private assertMaskCapacity(
    ignoreId: string | null,
    owner: string | undefined,
    mask: RuntimeShaderMaskDefinition | undefined,
  ): void {
    const keys = new Set<string>();
    for (const [id, pass] of this.passes) {
      if (id === ignoreId) {
        continue;
      }
      const existing = pass.definition.mask;
      if (existing?.kind === "note-field") {
        keys.add(fieldSelectorKey(pass.owner, existing));
      }
    }
    if (mask?.kind === "note-field") {
      keys.add(fieldSelectorKey(owner, mask));
    }
    if (keys.size > MAX_NOTE_FIELD_MASKS) {
      fail(
        "limit_exceeded",
        `Runtime shader note-field masks support at most ${MAX_NOTE_FIELD_MASKS} distinct field selectors`,
      );
    }
  }

  /** Resolve layer and note-field selectors onto their shared mask atlases. */
  private buildMaskBindings(passes: readonly StoredPass[]): {
    readonly byPass: Map<string, RuntimeShaderMaskBinding>;
    readonly uniqueFields: readonly RuntimeShaderMaskBinding[];
  } {
    const byPass = new Map<string, RuntimeShaderMaskBinding>();
    const fields = new Map<string, RuntimeShaderMaskBinding>();
    for (const pass of passes) {
      const mask = pass.definition.mask;
      if (!mask) {
        continue;
      }
      if (mask.kind === "note-field") {
        const selectorKey = fieldSelectorKey(pass.owner, mask);
        let binding = fields.get(selectorKey);
        if (!binding) {
          if (fields.size >= MAX_NOTE_FIELD_MASKS) {
            continue;
          }
          const channel = fields.size;
          const selection = [0, 0, 0, 0] as [number, number, number, number];
          selection[channel] = 1;
          binding = Object.freeze({
            key: `note-field:${selectorKey}`,
            atlas: "note-fields" as const,
            selection: Object.freeze(selection),
            field: mask.field,
            value: mask.value,
            ...(pass.owner !== undefined ? { owner: pass.owner } : {}),
          });
          fields.set(selectorKey, binding);
        }
        byPass.set(pass.definition.id, binding);
        continue;
      }
      const layers = mask.layers;
      byPass.set(
        pass.definition.id,
        Object.freeze({
          key: renderLayerSelectorKey(layers),
          atlas: "layers",
          selection: maskSelectionForLayers(layers),
          layers,
        }),
      );
    }
    return { byPass, uniqueFields: Object.freeze([...fields.values()]) };
  }

  private changed(): void {
    this.revision += 1;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("Runtime shader listener failed", error);
      }
    }
  }
}

/** Process-wide runtime shader registry shared by the API and preview renderer. */
export const runtimeShaders = new RuntimeShaderPassRegistry();
