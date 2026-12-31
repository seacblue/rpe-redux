/**
 * Field-level AI write policy for optional chart data.
 *
 * A MCP client can only touch an advanced field while its AI
 * permission is on. The check lives here rather than in the transaction kernel
 * so a human edit, an extension, and an AI client keep the same transaction
 * grammar; only the AI entry points add this policy.
 */
import { EXTENDED_TYPES } from "../global/chart/chart.ts";
import type { ChartObjectId } from "../global/chart/identity.ts";
import { NOISE_LINE_FIELD } from "../global/chart/noise/noiseLineSettings.ts";
import { isDenseBeat, normalizeBeat, toBeat } from "../global/chart/timing/beat.ts";
import { mcpAllowLineDeletion } from "../mcp/enabled.ts";
import type { EditingFeature } from "../settings/editingFeatureKeys.ts";
import { aiEditingFeatureStates } from "../settings/editingAiAccess.ts";
import { isRecord } from "../utils/guards.ts";
import type { TransactionIssue } from "./transaction/contract.ts";
import { findEvent } from "./transaction/locations.ts";

/** The part of a chart this policy reads: ownership, metadata effects, block areas, and tempo entries. */
export interface AiPolicyChart {
  readonly judgeLineList?: readonly unknown[];
  readonly BPMList?: readonly unknown[];
  readonly META?: unknown;
  readonly blockAreaList?: readonly unknown[];
}

/** Optional high-risk gate overrides used by `McpRuntime` and tests. */
export interface AiTransactionPolicyOptions {
  /** Pre-captured per-feature AI permission map (used by isolated worker runs). */
  readonly allowedFeatures?: Readonly<Record<EditingFeature, boolean>>;
  /** Overrides the chart-content deletion setting for this policy evaluation. */
  readonly allowLineDeletion?: boolean;
}

/** Structured-cloneable AI policy snapshot that can travel into isolated script workers. */
export interface AiTransactionPolicySnapshot {
  readonly allowedFeatures: Readonly<Record<EditingFeature, boolean>>;
  readonly allowLineDeletion: boolean;
}

/** Capture the current host AI editing policy settings as a plain cloneable snapshot. */
export function captureAiTransactionPolicySnapshot(
  options: AiTransactionPolicyOptions = {},
): AiTransactionPolicySnapshot {
  return Object.freeze({
    allowedFeatures: Object.freeze({ ...(options.allowedFeatures ?? aiEditingFeatureStates()) }),
    allowLineDeletion: options.allowLineDeletion ?? mcpAllowLineDeletion(),
  });
}

/** Chart fields gated by the note property switches. */
export const NOTE_FIELD_FEATURES: Readonly<Record<string, EditingFeature>> = Object.freeze({
  speed: "noteSpeed",
  yOffset: "noteYOffset",
  visibleTime: "noteVisibleTime",
  isFake: "fakeNotes",
  size: "noteSize",
  alpha: "noteAlpha",
  color: "noteColor",
  tint: "noteColor",
  hitSound: "noteHitSound",
  hitsound: "noteHitSound",
});

/** Event fields gated by the event property switches. */
export const EVENT_FIELD_FEATURES: Readonly<Record<string, EditingFeature>> = Object.freeze({
  linkgroup: "linkgroup",
  easingLeft: "easingRange",
  easingRight: "easingRange",
  bezier: "bezier",
  bezierPoints: "bezier",
  font: "extendedEvents",
});

/** Sub-event tracks carried on a noise block area. */
const BLOCK_AREA_EVENT_TRACKS = Object.freeze([
  "moveXEvents",
  "moveYEvents",
  "rotateEvents",
  "scaleXEvents",
  "scaleYEvents",
] as const);

/** Fields on a block area whose shrinkage or clearing counts as deleting existing content. */
const BLOCK_AREA_CONTENT_ARRAYS = Object.freeze([
  "activeIntervals",
  ...BLOCK_AREA_EVENT_TRACKS,
] as const);

/** Judge-line fields gated by the line property switches. */
export const LINE_FIELD_FEATURES: Readonly<Record<string, EditingFeature>> = Object.freeze({
  bpmfactor: "lineBpmFactor",
  father: "parentLines",
  parentId: "parentLines",
  rotateWithFather: "parentLines",
  isCover: "lineExtended",
  zOrder: "lineExtended",
  isGif: "lineExtended",
  attachUI: "lineExtended",
  anchor: "lineAnchor",
});

/** Rejection for legacy `_reduxNoiseLine` writes regardless of feature switches. */
function legacyNoiseLineRejected(path: string): TransactionIssue {
  return Object.freeze({
    code: "ai.feature.restricted",
    path,
    message: "Legacy _reduxNoiseLine is not writable; use native blockAreas instead",
  });
}

/** Stable issue for one restricted write. The message stays deliberately broad. */
function restricted(path: string): TransactionIssue {
  return Object.freeze({
    code: "ai.feature.restricted",
    path,
    message: "This field is restricted by the user's AI access settings",
  });
}

/** Stable issue for chart-content deletion while the opt-in setting is off. */
function chartDeletionRestricted(path: string): TransactionIssue {
  return Object.freeze({
    code: "ai.feature.restricted",
    path,
    message: "Deleting existing chart content is disabled by the user's AI access settings",
  });
}

/** Append one issue for every gated field present on an object. */
function checkFields(
  value: unknown,
  features: Readonly<Record<string, EditingFeature>>,
  path: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
): void {
  if (!isRecord(value)) {
    return;
  }
  for (const [field, feature] of Object.entries(features)) {
    if (Object.hasOwn(value, field) && !allowed[feature]) {
      issues.push(restricted(`${path}.${field}`));
    }
  }
}

/** True when the track is stored under the line's `extended` map. */
function isExtendedTrack(eventType: string): boolean {
  return (EXTENDED_TYPES as readonly string[]).includes(eventType);
}

/** Append issues for an event that already lives on a gated track. */
function checkExistingEvent(
  chart: AiPolicyChart | null | undefined,
  id: unknown,
  path: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
): void {
  if (chart === undefined) {
    issues.push(policyUnavailable(path));
    return;
  }
  if (!chart || typeof id !== "string" || !id) {
    return;
  }
  const located = findEvent(chart, id as ChartObjectId);
  if (!located) {
    return;
  }
  if (
    (typeof located.track === "string" && isExtendedTrack(located.track)) ||
    located.layerIndex === -1
  ) {
    if (!allowed.extendedEvents) {
      issues.push(restricted(path));
    }
    return;
  }
  if (typeof located.layerIndex === "number" && located.layerIndex > 0) {
    if (!allowed.eventLayers) {
      issues.push(restricted(path));
    }
  }
}

/** Append issues for an event being inserted on a gated track or layer. */
function checkInsertedEvent(
  entry: Record<string, unknown>,
  chart: AiPolicyChart | null | undefined,
  path: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
): void {
  const eventType = entry.eventType;
  const extendedTrack = typeof eventType === "string" && isExtendedTrack(eventType);
  if (extendedTrack && !allowed.extendedEvents) {
    issues.push(restricted(`${path}.eventType`));
  }
  const layer = entry.layer;
  if (layer === "extended" && !allowed.extendedEvents) {
    issues.push(restricted(`${path}.layer`));
  } else if (typeof layer === "number" && layer > 0 && !allowed.eventLayers) {
    issues.push(restricted(`${path}.layer`));
  }
}

/** Reduce a valid beat triple to an exact canonical `numerator/denominator` key. */
function canonicalBeatKey(value: unknown): string | null {
  if (!isDenseBeat(value)) {
    return null;
  }
  const whole = BigInt(value[0]);
  const num = BigInt(value[1]);
  const den = BigInt(value[2]);
  let totalNum = whole * den + num;
  let totalDen = den;
  let a = totalNum < 0n ? -totalNum : totalNum;
  let b = totalDen;
  while (b !== 0n) {
    const rest = a % b;
    a = b;
    b = rest;
  }
  if (a > 1n) {
    totalNum /= a;
    totalDen /= a;
  }
  return `${totalNum}/${totalDen}`;
}

/** Count valid beat keys in a BPM entry array without throwing on malformed input. */
function bpmBeatCounts(list: readonly unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue;
    }
    const key = canonicalBeatKey(entry.startTime);
    if (!key) {
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Check whether a full-list `timing.bpmList` replacement clears or drops existing BPM entries. */
function checkTimingReplacement(
  raw: unknown,
  chart: AiPolicyChart | null | undefined,
  allowChartDeletion: boolean,
  issues: TransactionIssue[],
): void {
  if (allowChartDeletion || !isRecord(raw) || !Array.isArray(raw.bpmList)) {
    return;
  }
  if (raw.bpmList.length === 0) {
    issues.push(chartDeletionRestricted("timing.bpmList"));
    return;
  }
  if (chart === undefined) {
    issues.push(policyUnavailable("timing.bpmList"));
    return;
  }
  if (!chart || !Array.isArray(chart.BPMList) || chart.BPMList.length === 0) {
    return;
  }
  if (raw.bpmList.length < chart.BPMList.length) {
    issues.push(chartDeletionRestricted("timing.bpmList"));
    return;
  }
  const existing = bpmBeatCounts(chart.BPMList);
  const incoming = bpmBeatCounts(raw.bpmList);
  for (const [beatKey, count] of existing) {
    if ((incoming.get(beatKey) ?? 0) < count) {
      issues.push(chartDeletionRestricted("timing.bpmList"));
      return;
    }
  }
}

/** Read an optional operation array without validating its shape. */
function operations(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Gate every native media-element operation behind the media editing switch. */
function checkMediaElementOperations(
  raw: unknown,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  allowChartDeletion: boolean,
  issues: TransactionIssue[],
): void {
  if (!isRecord(raw)) {
    return;
  }
  for (const index of operations(raw.insert).keys()) {
    if (!allowed.mediaElements) {
      issues.push(restricted(`mediaElements.insert[${index}]`));
    }
  }
  for (const index of operations(raw.update).keys()) {
    if (!allowed.mediaElements) {
      issues.push(restricted(`mediaElements.update[${index}]`));
    }
  }
  for (const index of operations(raw.delete).keys()) {
    if (!allowed.mediaElements) {
      issues.push(restricted(`mediaElements.delete[${index}]`));
    } else if (!allowChartDeletion) {
      issues.push(chartDeletionRestricted(`mediaElements.delete[${index}]`));
    }
  }
}

/** Stable issue for a policy check that cannot read the current chart. */
function policyUnavailable(path?: string): TransactionIssue {
  return Object.freeze({
    code: "ai.policy.unavailable",
    ...(path ? { path } : {}),
    message: "The AI editing policy could not read the current chart",
  });
}

/** Check event-shaped payload fields plus nested shader `vars` event tracks. */
function checkShaderPayload(
  payload: unknown,
  path: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
): void {
  if (!isRecord(payload)) {
    return;
  }
  checkFields(payload, EVENT_FIELD_FEATURES, path, allowed, issues);
  if (!isRecord(payload.vars)) {
    return;
  }
  for (const [varName, value] of Object.entries(payload.vars)) {
    if (!Array.isArray(value)) {
      continue;
    }
    for (const [index, entry] of value.entries()) {
      checkFields(
        entry,
        EVENT_FIELD_FEATURES,
        `${path}.vars.${varName}[${index}]`,
        allowed,
        issues,
      );
    }
  }
}

/** Count string object ids present in an array so replacements cannot silently drop ids. */
function stringIdCounts(list: readonly unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.id !== "string" || entry.id.length === 0) {
      continue;
    }
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  }
  return counts;
}

/** True when `incoming` clears, shrinks, or drops any existing id from `existing`. */
function shrinksOrDropsIds(existing: readonly unknown[], incoming: unknown): boolean {
  if (!Array.isArray(incoming) || incoming.length === 0 || incoming.length < existing.length) {
    return true;
  }
  const existingIds = stringIdCounts(existing);
  if (existingIds.size === 0) {
    return false;
  }
  const incomingIds = stringIdCounts(incoming);
  for (const [id, count] of existingIds) {
    if ((incomingIds.get(id) ?? 0) < count) {
      return true;
    }
  }
  return false;
}

/** Build a normalized multiset key for one noise active interval's `(startTime, endTime)`. */
function intervalRangeKey(entry: unknown): string | null {
  if (!isRecord(entry)) {
    return null;
  }
  try {
    const start = normalizeBeat(toBeat(entry.startTime as number | readonly number[]));
    const end = normalizeBeat(toBeat(entry.endTime as number | readonly number[]));
    return `${start[0]}:${start[1]}/${start[2]}..${end[0]}:${end[1]}/${end[2]}`;
  } catch {
    return null;
  }
}

/** Count normalized `(startTime, endTime)` keys carried by a noise `activeIntervals` array. */
function intervalRangeCounts(entries: readonly unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = intervalRangeKey(entry);
    if (key !== null) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** True when `incoming` clears, shrinks, or replaces any existing active interval span. */
function shrinksOrDropsIntervals(existing: readonly unknown[], incoming: unknown): boolean {
  if (!Array.isArray(incoming) || incoming.length === 0 || incoming.length < existing.length) {
    return true;
  }
  const existingKeys = intervalRangeCounts(existing);
  if (existingKeys.size === 0) {
    return false;
  }
  const incomingKeys = intervalRangeCounts(incoming);
  for (const [key, count] of existingKeys) {
    if ((incomingKeys.get(key) ?? 0) < count) {
      return true;
    }
  }
  return false;
}

/** Gate `metadata.effects` behind `extendedEvents`, payload checks, and deletion rules. */
function checkMetadataEffects(
  metadata: unknown,
  chart: AiPolicyChart | null | undefined,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  allowChartDeletion: boolean,
  issues: TransactionIssue[],
): void {
  if (!isRecord(metadata) || !Object.hasOwn(metadata, "effects")) {
    return;
  }
  const path = "metadata.effects";
  if (!allowed.extendedEvents) {
    issues.push(restricted(path));
  }
  const incoming = metadata.effects;
  if (Array.isArray(incoming)) {
    for (const [index, entry] of incoming.entries()) {
      checkShaderPayload(entry, `${path}[${index}]`, allowed, issues);
    }
  }
  if (!allowed.extendedEvents || allowChartDeletion) {
    return;
  }
  if (chart === undefined) {
    issues.push(policyUnavailable(path));
    return;
  }
  const meta = chart && isRecord(chart.META) ? chart.META : null;
  const existing = meta && Array.isArray(meta.effects) ? meta.effects : [];
  if (!Array.isArray(incoming)) {
    issues.push(chartDeletionRestricted(path));
    return;
  }
  if (existing.length > 0 && shrinksOrDropsIds(existing, incoming)) {
    issues.push(chartDeletionRestricted(path));
  }
}

/** Resolve all candidate block areas referenced by one update entry's id and/or index. */
function targetBlockAreas(
  chart: AiPolicyChart | null,
  entry: Record<string, unknown>,
): Record<string, unknown>[] {
  if (!chart || !Array.isArray(chart.blockAreaList)) {
    return [];
  }
  const targets: Record<string, unknown>[] = [];
  if (typeof entry.id === "string" && entry.id.length > 0) {
    const byId = chart.blockAreaList.find((item) => isRecord(item) && item.id === entry.id);
    if (isRecord(byId)) {
      targets.push(byId);
    }
  }
  if (typeof entry.index === "number" && Number.isSafeInteger(entry.index) && entry.index >= 0) {
    const byIndex = chart.blockAreaList[entry.index];
    if (isRecord(byIndex) && !targets.includes(byIndex)) {
      targets.push(byIndex);
    }
  }
  return targets;
}

/** Prevent `blockAreas.update` from clearing or shrinking existing intervals or tracks when deletion is off. */
function checkBlockAreaUpdateDeletions(
  raw: unknown,
  chart: AiPolicyChart | null | undefined,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  allowChartDeletion: boolean,
  issues: TransactionIssue[],
): void {
  if (!allowed.extendedEvents || allowChartDeletion || !isRecord(raw)) {
    return;
  }
  for (const [index, entry] of operations(raw.update).entries()) {
    if (!isRecord(entry) || !isRecord(entry.patch)) {
      continue;
    }
    const patch = entry.patch;
    const guardedFields = BLOCK_AREA_CONTENT_ARRAYS.filter((field) => Object.hasOwn(patch, field));
    if (guardedFields.length === 0) {
      continue;
    }
    const patchPath = `blockAreas.update[${index}].patch`;
    if (chart === undefined) {
      issues.push(policyUnavailable(patchPath));
      continue;
    }
    const targets = targetBlockAreas(chart, entry);
    for (const field of guardedFields) {
      const hasShrink = targets.some((target) => {
        const existing = target[field];
        if (!Array.isArray(existing) || existing.length === 0) {
          return false;
        }
        return field === "activeIntervals"
          ? shrinksOrDropsIntervals(existing, patch[field])
          : shrinksOrDropsIds(existing, patch[field]);
      });
      if (hasShrink) {
        issues.push(chartDeletionRestricted(`${patchPath}.${field}`));
      }
    }
  }
}

/** Check sub-event tracks embedded inside one noise block area insert or patch. */
function checkBlockAreaPayload(
  payload: unknown,
  path: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
): void {
  if (!isRecord(payload)) {
    return;
  }
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    const list = payload[track];
    if (!Array.isArray(list)) {
      continue;
    }
    for (const [index, entry] of list.entries()) {
      checkFields(entry, EVENT_FIELD_FEATURES, `${path}.${track}[${index}]`, allowed, issues);
    }
  }
}

/** Check a root collection gated behind `extendedEvents`, plus optional payload rules. */
function checkRootExtendedCollection(
  raw: unknown,
  collectionPath: string,
  insertField: string,
  allowed: Readonly<Record<EditingFeature, boolean>>,
  issues: TransactionIssue[],
  allowChartDeletion: boolean,
  checkPayload?: (
    payload: unknown,
    path: string,
    states: Readonly<Record<EditingFeature, boolean>>,
    out: TransactionIssue[],
  ) => void,
): void {
  if (!isRecord(raw)) {
    return;
  }
  for (const [index, entry] of operations(raw.insert).entries()) {
    const path = `${collectionPath}.insert[${index}]`;
    if (!allowed.extendedEvents) {
      issues.push(restricted(path));
    }
    if (checkPayload && isRecord(entry)) {
      checkPayload(entry[insertField], `${path}.${insertField}`, allowed, issues);
    }
  }
  for (const [index, entry] of operations(raw.update).entries()) {
    const path = `${collectionPath}.update[${index}]`;
    if (!allowed.extendedEvents) {
      issues.push(restricted(path));
    }
    if (checkPayload && isRecord(entry)) {
      checkPayload(entry.patch, `${path}.patch`, allowed, issues);
    }
  }
  for (const index of operations(raw.delete).keys()) {
    if (!allowed.extendedEvents) {
      issues.push(restricted(`${collectionPath}.delete[${index}]`));
    } else if (!allowChartDeletion) {
      issues.push(chartDeletionRestricted(`${collectionPath}.delete[${index}]`));
    }
  }
}

/**
 * Collect every AI permission issue in one transaction request.
 *
 * `chart` is only needed to resolve the track of an event addressed by id.
 * `null` means no chart is mounted, leaving normal transaction validation to
 * report an unknown id. `undefined` means the snapshot failed: an event
 * update/delete then fails closed because its layer cannot be verified.
 */
export function aiTransactionIssues(
  request: unknown,
  chart: AiPolicyChart | null | undefined,
  options: AiTransactionPolicyOptions = {},
): readonly TransactionIssue[] {
  if (!isRecord(request)) {
    return Object.freeze([]);
  }
  const allowed = options.allowedFeatures ?? aiEditingFeatureStates();
  const allowLineDeletion = options.allowLineDeletion ?? mcpAllowLineDeletion();
  const issues: TransactionIssue[] = [];

  checkTimingReplacement(request.timing, chart, allowLineDeletion, issues);
  checkMetadataEffects(request.metadata, chart, allowed, allowLineDeletion, issues);

  if (isRecord(request.lines)) {
    if (operations(request.lines.delete).length > 0 && !allowLineDeletion) {
      issues.push(chartDeletionRestricted("lines.delete"));
    }
    for (const [index, entry] of operations(request.lines.insert).entries()) {
      if (isRecord(entry)) {
        if (isRecord(entry.line) && Object.hasOwn(entry.line, NOISE_LINE_FIELD)) {
          issues.push(legacyNoiseLineRejected(`lines.insert[${index}].line.${NOISE_LINE_FIELD}`));
        }
        checkFields(
          entry.line,
          LINE_FIELD_FEATURES,
          `lines.insert[${index}].line`,
          allowed,
          issues,
        );
      }
    }
    for (const [index, entry] of operations(request.lines.update).entries()) {
      if (isRecord(entry)) {
        if (isRecord(entry.patch) && Object.hasOwn(entry.patch, NOISE_LINE_FIELD)) {
          issues.push(legacyNoiseLineRejected(`lines.update[${index}].patch.${NOISE_LINE_FIELD}`));
        }
        checkFields(
          entry.patch,
          LINE_FIELD_FEATURES,
          `lines.update[${index}].patch`,
          allowed,
          issues,
        );
      }
    }
  }

  if (isRecord(request.notes)) {
    if (operations(request.notes.delete).length > 0 && !allowLineDeletion) {
      issues.push(chartDeletionRestricted("notes.delete"));
    }
    for (const [index, entry] of operations(request.notes.insert).entries()) {
      if (isRecord(entry)) {
        checkFields(
          entry.note,
          NOTE_FIELD_FEATURES,
          `notes.insert[${index}].note`,
          allowed,
          issues,
        );
      }
    }
    for (const [index, entry] of operations(request.notes.update).entries()) {
      if (isRecord(entry)) {
        checkFields(
          entry.patch,
          NOTE_FIELD_FEATURES,
          `notes.update[${index}].patch`,
          allowed,
          issues,
        );
      }
    }
    for (const [index, entry] of operations(request.notes.move).entries()) {
      if (isRecord(entry)) {
        checkFields(
          entry.patch,
          NOTE_FIELD_FEATURES,
          `notes.move[${index}].patch`,
          allowed,
          issues,
        );
      }
    }
  }

  checkMediaElementOperations(request.mediaElements, allowed, allowLineDeletion, issues);

  if (isRecord(request.events)) {
    if (operations(request.events.delete).length > 0 && !allowLineDeletion) {
      issues.push(chartDeletionRestricted("events.delete"));
    }
    for (const [index, entry] of operations(request.events.insert).entries()) {
      if (!isRecord(entry)) {
        continue;
      }
      const path = `events.insert[${index}]`;
      checkInsertedEvent(entry, chart, path, allowed, issues);
      checkFields(entry.event, EVENT_FIELD_FEATURES, `${path}.event`, allowed, issues);
    }
    for (const [index, entry] of operations(request.events.update).entries()) {
      if (!isRecord(entry)) {
        continue;
      }
      const path = `events.update[${index}]`;
      checkExistingEvent(chart, entry.id, `${path}.id`, allowed, issues);
      checkFields(entry.patch, EVENT_FIELD_FEATURES, `${path}.patch`, allowed, issues);
    }
    for (const [index, entry] of operations(request.events.move).entries()) {
      if (!isRecord(entry)) {
        continue;
      }
      const path = `events.move[${index}]`;
      checkExistingEvent(chart, entry.id, `${path}.id`, allowed, issues);
      checkInsertedEvent(entry, chart, path, allowed, issues);
      checkFields(entry.patch, EVENT_FIELD_FEATURES, `${path}.patch`, allowed, issues);
    }
    for (const [index, id] of operations(request.events.delete).entries()) {
      checkExistingEvent(chart, id, `events.delete[${index}]`, allowed, issues);
    }
  }

  for (const [index, entry] of operations(request.curveNotes).entries()) {
    if (!isRecord(entry)) {
      continue;
    }
    checkFields(entry, NOTE_FIELD_FEATURES, `curveNotes[${index}]`, allowed, issues);
    checkFields(entry.note, NOTE_FIELD_FEATURES, `curveNotes[${index}].note`, allowed, issues);
  }

  checkRootExtendedCollection(
    request.shaderEvents,
    "shaderEvents",
    "event",
    allowed,
    issues,
    allowLineDeletion,
    checkShaderPayload,
  );
  checkRootExtendedCollection(
    request.effects,
    "effects",
    "effect",
    allowed,
    issues,
    allowLineDeletion,
    checkShaderPayload,
  );
  checkRootExtendedCollection(
    request.blockAreas,
    "blockAreas",
    "area",
    allowed,
    issues,
    allowLineDeletion,
    checkBlockAreaPayload,
  );
  checkBlockAreaUpdateDeletions(request.blockAreas, chart, allowed, allowLineDeletion, issues);
  checkRootExtendedCollection(
    request.markers,
    "markers",
    "marker",
    allowed,
    issues,
    allowLineDeletion,
  );

  return Object.freeze(issues);
}
