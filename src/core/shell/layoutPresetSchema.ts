/**
 * Validation schema for shell layout presets.
 *
 * The schema is pure data: it owns the closed arrangement shape and bounded
 * region scales, but no registry, storage, or policy about who may register a
 * preset. Both the host registry and the theme-package parser use it so a theme
 * cannot carry a looser layout rule than an Extension.
 */
import { ApiProtocolError } from "../contracts/result.ts";
import { isRecord } from "../utils/guards.ts";
import type {
  LayoutArrangement,
  LayoutPlacement,
  LayoutSlot,
  LayoutSlotId,
  LayoutSurfaceId,
  SurfaceLayout,
} from "./layoutArrangement.ts";
import { LAYOUT_REGIONS, type LayoutRegionId } from "./layoutProportions.ts";

const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 400;
const MAX_ITEMS_PER_SLOT = 128;
const MAX_HIDDEN_IDS = 256;
const PRESET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ENTRY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const SURFACES: readonly LayoutSurfaceId[] = ["toolbar", "sidebar"];
const REGIONS: readonly LayoutRegionId[] = [
  "toolbar",
  "statusbar",
  "inspector",
  "sidebar",
  "progress",
];

/** One package's arrangement and region scales for the shell. */
export interface LayoutPresetDefinition {
  /** Stable preset id; an empty owner scope resolves it as the host's own preset. */
  readonly id: string;
  /** Short display name shown to the user. */
  readonly name: string;
  /** Optional explanation of the arrangement. */
  readonly description?: string;
  /** Ordering for the toolbar and rail; omitted surfaces keep their saved layout. */
  readonly arrangement?: LayoutArrangement;
  /** Region scales in the same unit the General → Interface rows store. */
  readonly scales?: Partial<Record<LayoutRegionId, number>>;
}

/** Reject one malformed definition with the public invalid-request code. */
function invalid(message: string): never {
  throw new ApiProtocolError("invalid_request", message);
}

/** Read one bounded non-empty string field. */
function textField(
  value: unknown,
  label: string,
  max: number,
  pattern?: RegExp,
  optional = false,
): string | undefined {
  if (value === undefined && optional) {
    return undefined;
  }
  if (typeof value !== "string") {
    return invalid(`${label} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) {
    return invalid(`${label} must be 1-${max} characters`);
  }
  if (pattern && !pattern.test(trimmed)) {
    return invalid(`${label} contains unsupported characters`);
  }
  return trimmed;
}

/** Read the allowed keys only; an invented key rejects the whole preset. */
function assertKnownKeys(
  input: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) {
      invalid(`${label} has an unknown field: ${key}`);
    }
  }
}

/** Read one surface's slots and hidden ids, rejecting ambiguous placements. */
function parseSurfaceLayout(value: unknown, surface: LayoutSurfaceId): SurfaceLayout | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return invalid(`${surface} arrangement must be an object`);
  }
  assertKnownKeys(value, ["slots", "hidden"], `${surface} arrangement`);
  const rawSlots = value.slots ?? [];
  if (!Array.isArray(rawSlots)) {
    return invalid(`${surface} slots must be an array`);
  }
  const seenSlots = new Set<number>();
  const seenIds = new Set<string>();
  const slots: LayoutSlot[] = [];
  for (const rawSlot of rawSlots) {
    if (!isRecord(rawSlot)) {
      return invalid(`${surface} slot must be an object`);
    }
    assertKnownKeys(rawSlot, ["slot", "items"], `${surface} slot`);
    const slot = rawSlot.slot;
    const allowed = surface === "toolbar" ? slot === 1 || slot === 2 : slot === 1;
    if (typeof slot !== "number" || !allowed) {
      return invalid(`${surface} slot must be 1${surface === "toolbar" ? " or 2" : ""}`);
    }
    if (seenSlots.has(slot)) {
      return invalid(`${surface} slots repeat slot ${slot}`);
    }
    seenSlots.add(slot);
    if (!Array.isArray(rawSlot.items)) {
      return invalid(`${surface} slot items must be an array`);
    }
    if (rawSlot.items.length > MAX_ITEMS_PER_SLOT) {
      return invalid(`${surface} slot holds more than ${MAX_ITEMS_PER_SLOT} items`);
    }
    const items: LayoutPlacement[] = [];
    for (const rawItem of rawSlot.items) {
      if (!isRecord(rawItem)) {
        return invalid(`${surface} placement must be an object`);
      }
      assertKnownKeys(rawItem, ["id"], `${surface} placement`);
      const id = textField(rawItem.id, `${surface} placement id`, MAX_ID_LENGTH, ENTRY_ID_PATTERN);
      if (id === undefined) {
        return invalid(`${surface} placement id is required`);
      }
      if (seenIds.has(id)) {
        return invalid(`${surface} arrangement repeats entry ${id}`);
      }
      seenIds.add(id);
      items.push({ id });
    }
    slots.push(Object.freeze({ slot: slot as LayoutSlotId, items }));
  }
  const rawHidden = value.hidden ?? [];
  if (!Array.isArray(rawHidden)) {
    return invalid(`${surface} hidden ids must be an array`);
  }
  if (rawHidden.length > MAX_HIDDEN_IDS) {
    return invalid(`${surface} hides more than ${MAX_HIDDEN_IDS} entries`);
  }
  const hidden: string[] = [];
  for (const rawId of rawHidden) {
    const id = textField(rawId, `${surface} hidden id`, MAX_ID_LENGTH, ENTRY_ID_PATTERN);
    if (id === undefined) {
      return invalid(`${surface} hidden id is required`);
    }
    if (seenIds.has(id)) {
      return invalid(`${surface} arrangement repeats entry ${id}`);
    }
    seenIds.add(id);
    hidden.push(id);
  }
  return Object.freeze({
    slots: Object.freeze(slots),
    hidden: Object.freeze(hidden),
  });
}

/** Read the toolbar/rail arrangement; omitted surfaces stay out of the preset. */
function parseArrangement(value: unknown): LayoutArrangement | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return invalid("arrangement must be an object");
  }
  assertKnownKeys(value, SURFACES, "arrangement");
  const arrangement: LayoutArrangement = {};
  for (const surface of SURFACES) {
    const parsed = parseSurfaceLayout(value[surface], surface);
    if (parsed !== undefined) {
      arrangement[surface] = parsed;
    }
  }
  return Object.freeze(arrangement);
}

/** Read the region scales and reject values outside the region's stored range. */
function parseScales(value: unknown): Partial<Record<LayoutRegionId, number>> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return invalid("scales must be an object");
  }
  assertKnownKeys(value, REGIONS, "scales");
  const scales: Partial<Record<LayoutRegionId, number>> = {};
  for (const regionId of REGIONS) {
    const raw = value[regionId];
    if (raw === undefined) {
      continue;
    }
    const region = LAYOUT_REGIONS[regionId];
    if (
      typeof raw !== "number" ||
      !Number.isFinite(raw) ||
      raw < region.minScale ||
      raw > region.maxScale
    ) {
      return invalid(
        `scales.${regionId} must be a number from ${region.minScale} to ${region.maxScale}`,
      );
    }
    scales[regionId] = Math.round(raw * 10000) / 10000;
  }
  return Object.freeze(scales);
}

/** True when a value is a syntactically valid layout preset id. */
export function isLayoutPresetId(value: string): boolean {
  return value.length <= MAX_ID_LENGTH && PRESET_ID_PATTERN.test(value);
}

/**
 * Validate and freeze one preset definition.
 *
 * The caller owns the id space; the owner scope is applied before this parser
 * runs, so a package can never register over a host or sibling preset id.
 */
export function parseLayoutPreset(value: unknown): LayoutPresetDefinition {
  if (!isRecord(value)) {
    return invalid("Layout preset must be an object");
  }
  assertKnownKeys(value, ["id", "name", "description", "arrangement", "scales"], "Layout preset");
  const id = textField(value.id, "Layout preset id", MAX_ID_LENGTH, PRESET_ID_PATTERN);
  if (id === undefined) {
    return invalid("Layout preset id is required");
  }
  const name = textField(value.name, "Layout preset name", MAX_NAME_LENGTH);
  if (name === undefined) {
    return invalid("Layout preset name is required");
  }
  const description = textField(
    value.description,
    "Layout preset description",
    MAX_DESCRIPTION_LENGTH,
    undefined,
    true,
  );
  const arrangement = parseArrangement(value.arrangement);
  const scales = parseScales(value.scales);
  return Object.freeze({
    id,
    name,
    ...(description === undefined ? {} : { description }),
    ...(arrangement === undefined ? {} : { arrangement }),
    ...(scales === undefined ? {} : { scales }),
  });
}
