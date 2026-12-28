/** Persist per-script canvas offsets for the red main banner and yellow procedures. */

export interface FlowGroupOffset {
  readonly x: number;
  readonly y: number;
}

export type FlowGroupOffsets = Readonly<Record<string, FlowGroupOffset>>;

const STORAGE_KEY = "rpe-redux:script-flow-group-offsets:v1";
const ZERO_OFFSET: FlowGroupOffset = Object.freeze({ x: 0, y: 0 });

function finiteOffset(value: unknown): FlowGroupOffset | null {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as { x?: unknown }).x !== "number" ||
    typeof (value as { y?: unknown }).y !== "number" ||
    !Number.isFinite((value as { x: number }).x) ||
    !Number.isFinite((value as { y: number }).y)
  ) {
    return null;
  }
  return { x: (value as { x: number }).x, y: (value as { y: number }).y };
}

/** Read all stored group offsets for one script; missing or malformed data starts at zero. */
export function loadFlowGroupOffsets(scriptId: string): FlowGroupOffsets {
  try {
    const raw = globalThis.localStorage?.getItem(`${STORAGE_KEY}:${scriptId}`);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const offsets: Record<string, FlowGroupOffset> = {};
    for (const [groupId, value] of Object.entries(parsed)) {
      const offset = finiteOffset(value);
      if (offset) {
        offsets[groupId] = offset;
      }
    }
    return offsets;
  } catch {
    return {};
  }
}

/** Persist offsets without letting storage failures disturb canvas interaction. */
export function saveFlowGroupOffsets(scriptId: string, offsets: FlowGroupOffsets): void {
  try {
    globalThis.localStorage?.setItem(`${STORAGE_KEY}:${scriptId}`, JSON.stringify(offsets));
  } catch {
    // View position is optional persistence; a blocked storage backend keeps the live state.
  }
}

/** Resolve a group's current translation, falling back to the natural stacked position. */
export function flowGroupOffset(offsets: FlowGroupOffsets, groupId: string): FlowGroupOffset {
  return offsets[groupId] ?? ZERO_OFFSET;
}
