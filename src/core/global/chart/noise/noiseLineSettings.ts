/**
 * Validates and reads version-2 editor-only `_reduxNoiseLine` settings.
 *
 * Kept as a cycle-free leaf with no scene-runtime or chart-model runtime
 * dependency so the open-time migration and its streaming detection hint can
 * read old charts without creating circular ESM imports.
 */
import type { BlockArea, BlockAreaInterval } from "./blockArea.ts";
import { compareBeats, isBeat, type Beat } from "../timing/beat.ts";

/** Stored separately from PEZ chart data by the editor's documentStore adapter. */
export interface NoiseLineSettings {
  readonly version: 2;
  readonly invert: boolean;
  readonly area: Pick<
    BlockArea,
    "bottomLeft" | "topRight" | "appearTime" | "disappearTime" | "activeIntervals"
  >;
}

/** Editor-only field, removed by export projection. */
export const NOISE_LINE_FIELD = "_reduxNoiseLine";

/** Half extent of the editor's unit-square noise template. */
const NOISE_LINE_HALF_EXTENT = 0.5;

/** Editor noise lines always use this rectangle; size lives in the scale tracks. */
export function noiseLineBounds(): Pick<BlockArea, "bottomLeft" | "topRight"> {
  return {
    bottomLeft: { x: -NOISE_LINE_HALF_EXTENT, y: -NOISE_LINE_HALF_EXTENT },
    topRight: { x: NOISE_LINE_HALF_EXTENT, y: NOISE_LINE_HALF_EXTENT },
  };
}

const normalizedSettings = new WeakMap<object, NoiseLineSettings | null>();

/** Copy an activation interval with its own beat tuples. */
export function cloneNoiseInterval(interval: BlockAreaInterval): BlockAreaInterval {
  return {
    ...interval,
    startTime: [...interval.startTime],
    endTime: [...interval.endTime],
  };
}

/** Read and copy a dense beat tuple once, rejecting sparse arrays and invalid beats. */
function readDenseBeat(value: unknown): Beat | null {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !Object.hasOwn(value, 0) ||
    !Object.hasOwn(value, 1) ||
    !Object.hasOwn(value, 2)
  ) {
    return null;
  }
  const copy: unknown[] = [value[0], value[1], value[2]];
  return isBeat(copy) ? copy : null;
}

/** A ready flash is an omitted default, a boolean, or a non-negative lead time. */
function validReadyFlash(value: unknown): value is BlockAreaInterval["readyFlash"] {
  return (
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

/** Validate and clone one activation interval in a single property read pass. */
function normalizeInterval(entry: unknown): BlockAreaInterval | null {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const {
    startTime: rawStart,
    endTime: rawEnd,
    readyFlash,
    ...rest
  } = entry as Record<string, unknown>;
  const startTime = readDenseBeat(rawStart);
  const endTime = readDenseBeat(rawEnd);
  if (
    !startTime ||
    !endTime ||
    compareBeats(endTime, startTime) < 0 ||
    !validReadyFlash(readyFlash)
  ) {
    return null;
  }
  return readyFlash !== undefined
    ? { ...rest, startTime, endTime, readyFlash }
    : { ...rest, startTime, endTime };
}

/** Validate version 2 settings in a single read pass, returning null for any other shape. */
function normalizeNoiseLineSettings(raw: object, knownVersion2 = false): NoiseLineSettings | null {
  const candidate = raw as Partial<NoiseLineSettings>;
  if (!knownVersion2 && candidate.version !== 2) {
    return null;
  }
  const invert = candidate.invert;
  if (typeof invert !== "boolean") {
    return null;
  }
  const areaValue = candidate.area;
  if (!areaValue || typeof areaValue !== "object") {
    return null;
  }
  const area = areaValue as Partial<NoiseLineSettings["area"]>;
  const bounds = noiseLineBounds();
  const bottomLeft = area.bottomLeft;
  if (
    !bottomLeft ||
    typeof bottomLeft !== "object" ||
    bottomLeft.x !== bounds.bottomLeft.x ||
    bottomLeft.y !== bounds.bottomLeft.y
  ) {
    return null;
  }
  const topRight = area.topRight;
  if (
    !topRight ||
    typeof topRight !== "object" ||
    topRight.x !== bounds.topRight.x ||
    topRight.y !== bounds.topRight.y
  ) {
    return null;
  }
  const appearTime = readDenseBeat(area.appearTime);
  if (!appearTime) {
    return null;
  }
  const disappearTime = readDenseBeat(area.disappearTime);
  if (!disappearTime || compareBeats(disappearTime, appearTime) < 0) {
    return null;
  }
  const rawIntervals = area.activeIntervals;
  if (!Array.isArray(rawIntervals)) {
    return null;
  }
  const activeIntervals: BlockAreaInterval[] = [];
  const intervalCount = rawIntervals.length;
  for (let index = 0; index < intervalCount; index += 1) {
    if (!Object.hasOwn(rawIntervals, index)) {
      return null;
    }
    const interval = normalizeInterval(rawIntervals[index]);
    if (!interval) {
      return null;
    }
    activeIntervals.push(interval);
  }
  return {
    version: 2,
    invert,
    area: {
      ...bounds,
      appearTime,
      disappearTime,
      activeIntervals,
    },
  };
}

/** Look up or compute cached normalized settings for an already-read payload object. */
function readNoiseLineSettings(raw: object, knownVersion2 = false): NoiseLineSettings | null {
  if (normalizedSettings.has(raw)) {
    return normalizedSettings.get(raw) ?? null;
  }
  const settings = normalizeNoiseLineSettings(raw, knownVersion2);
  normalizedSettings.set(raw, settings);
  return settings;
}

/** Line-like object carrying optional editor-only noise-line settings. */
type NoiseLineInput =
  { readonly _reduxNoiseLine?: unknown } | Readonly<Record<string, unknown>> | undefined;

/** Read validated settings from a line, or null when the field is absent or invalid. */
export function noiseLineSettings(line: NoiseLineInput): NoiseLineSettings | null {
  if (!line || typeof line !== "object") {
    return null;
  }
  const raw = line._reduxNoiseLine;
  if (!raw || typeof raw !== "object") {
    return null;
  }
  return readNoiseLineSettings(raw);
}

/** True when a line carries valid version-2 editor noise-line settings. */
export function isNoiseLine(line: NoiseLineInput): boolean {
  return noiseLineSettings(line) !== null;
}

/** True for any stored version except invalid version 2 settings. */
export function validNoiseLineSettings(line: NoiseLineInput): boolean {
  if (!line || typeof line !== "object") {
    return false;
  }
  const raw = line._reduxNoiseLine;
  if (!raw || typeof raw !== "object") {
    return false;
  }
  if ((raw as { version?: unknown }).version !== 2) {
    return true;
  }
  return readNoiseLineSettings(raw, true) !== null;
}
