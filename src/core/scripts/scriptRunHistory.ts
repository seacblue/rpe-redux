/**
 * Persistent run records for standalone scripts.
 *
 * Like undo history, the list is a JSON string in the settings preference
 * section. The records intentionally keep ids and values only; labels belong
 * to the current extension catalog and must not make old runs language-bound.
 */
import { ApiProtocolError } from "../contracts/result.ts";
import { defineValue } from "../state/values.ts";
import { PREFERENCE_SECTIONS } from "../state/preferences.ts";

const LIMIT = 100;
const MAX_TEXT_LENGTH = 4096;
const MAX_ID_LENGTH = 256;
const MAX_CHART_NAME_LENGTH = 256;
const MAX_ERROR_LENGTH = 1024;

/** How a script run finished. */
export type ScriptRunStatus = "committed" | "unchanged" | "failed";

/** Summary chart object counts captured when a script run finished. */
export interface ScriptRunCounts {
  readonly lines: number;
  readonly notes: number;
  readonly events: number;
  readonly blockAreas?: number;
}

/** One stored run, kept free of localized labels. */
export interface ScriptRunEntry {
  readonly at: number;
  readonly owner: string;
  readonly scriptId: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly affectedCount: number;
  readonly status: ScriptRunStatus;
  readonly chartId?: string;
  readonly chartName?: string;
  readonly error?: string;
  readonly diagnosticCode?: string;
  readonly durationMs?: number;
  readonly counts?: ScriptRunCounts;
}

type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

const history = defineValue<string>({
  id: "script-run-history",
  initial: "[]",
  persist: PREFERENCE_SECTIONS.settings,
  validate(value) {
    if (typeof value !== "string" || !Array.isArray(JSON.parse(value))) {
      throw new ApiProtocolError("invalid_request", "Script run history must be a JSON array");
    }
  },
});

/** Convert one value to JSON-safe data, dropping cycles and truncating long text. */
function jsonValue(value: unknown, seen: WeakSet<object>): JsonValue | undefined {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return value.slice(0, MAX_TEXT_LENGTH);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value !== "object") {
    return undefined;
  }
  if (seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value
        .map((entry) => jsonValue(entry, seen))
        .filter((entry): entry is JsonValue => entry !== undefined);
    }
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, entry]) => [key, jsonValue(entry, seen)] as const)
        .filter((entry): entry is readonly [string, JsonValue] => entry[1] !== undefined),
    );
  } finally {
    seen.delete(value);
  }
}

/** Freeze run parameters after removing values that cannot be persisted. */
function sanitizeParams(
  value: Readonly<Record<string, unknown>>,
): Readonly<Record<string, JsonValue>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value)
        .map(([key, entry]) => [key, jsonValue(entry, new WeakSet<object>())] as const)
        .filter((entry): entry is readonly [string, JsonValue] => entry[1] !== undefined),
    ),
  );
}

function isStatus(value: unknown): value is ScriptRunStatus {
  return value === "committed" || value === "unchanged" || value === "failed";
}

/** Trim and cap an optional text field, dropping blank or non-string values. */
function sanitizeOptionalText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.slice(0, maxLength);
}

/** Parse one non-negative integer count, returning undefined when malformed. */
function nonNegativeCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.floor(value);
}

/** Validate and freeze optional summary counts, dropping incomplete payloads. */
function sanitizeCounts(value: unknown): ScriptRunCounts | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const lines = nonNegativeCount(record.lines);
  const notes = nonNegativeCount(record.notes);
  const events = nonNegativeCount(record.events);
  const blockAreas = nonNegativeCount(record.blockAreas);
  if (lines === undefined || notes === undefined || events === undefined) {
    return undefined;
  }
  return Object.freeze({
    lines,
    notes,
    events,
    ...(blockAreas !== undefined ? { blockAreas } : {}),
  });
}

/** Validate and clean optional run metadata fields while omitting absent ones. */
function sanitizeOptionalFields(source: {
  readonly chartId?: unknown;
  readonly chartName?: unknown;
  readonly error?: unknown;
  readonly diagnosticCode?: unknown;
  readonly durationMs?: unknown;
  readonly counts?: unknown;
}): Partial<
  Pick<
    ScriptRunEntry,
    "chartId" | "chartName" | "error" | "diagnosticCode" | "durationMs" | "counts"
  >
> {
  const chartId = sanitizeOptionalText(source.chartId, MAX_ID_LENGTH);
  const chartName = sanitizeOptionalText(source.chartName, MAX_CHART_NAME_LENGTH);
  const error = sanitizeOptionalText(source.error, MAX_ERROR_LENGTH);
  const diagnosticCode = sanitizeOptionalText(source.diagnosticCode, MAX_ID_LENGTH);
  const durationMs =
    typeof source.durationMs === "number" &&
    Number.isFinite(source.durationMs) &&
    source.durationMs >= 0
      ? source.durationMs
      : undefined;
  const counts = sanitizeCounts(source.counts);
  return {
    ...(chartId !== undefined ? { chartId } : {}),
    ...(chartName !== undefined ? { chartName } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(diagnosticCode !== undefined ? { diagnosticCode } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(counts !== undefined ? { counts } : {}),
  };
}

/** Parse stored JSON, dropping malformed entries and keeping the newest limit. */
function decode(stored: string): readonly ScriptRunEntry[] {
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return Object.freeze(
      parsed
        .flatMap((value): ScriptRunEntry[] => {
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            return [];
          }
          const entry = value as Record<string, unknown>;
          if (
            typeof entry.at !== "number" ||
            !Number.isFinite(entry.at) ||
            typeof entry.owner !== "string" ||
            typeof entry.scriptId !== "string" ||
            !entry.params ||
            typeof entry.params !== "object" ||
            Array.isArray(entry.params) ||
            typeof entry.affectedCount !== "number" ||
            !Number.isFinite(entry.affectedCount) ||
            entry.affectedCount < 0 ||
            !isStatus(entry.status)
          ) {
            return [];
          }
          const params = sanitizeParams(entry.params as Record<string, unknown>);
          return [
            Object.freeze({
              at: entry.at,
              owner: entry.owner,
              scriptId: entry.scriptId,
              params,
              affectedCount: Math.floor(entry.affectedCount),
              status: entry.status,
              ...sanitizeOptionalFields(entry),
            }),
          ];
        })
        .slice(0, LIMIT),
    );
  } catch {
    return [];
  }
}

let cached: readonly ScriptRunEntry[] = decode(history.get());
let cachedFrom = history.get();

/** Decode only when the stored string changed since the last read. */
function current(): readonly ScriptRunEntry[] {
  const stored = history.get();
  if (stored !== cachedFrom) {
    cached = decode(stored);
    cachedFrom = stored;
  }
  return cached;
}

/** Return newest-first records; the snapshot changes only when storage changes. */
export function scriptRunEntries(): readonly ScriptRunEntry[] {
  return current();
}

/** Return newest-first run records scoped to one chart id. */
export function scriptRunEntriesForChart(chartId: string): readonly ScriptRunEntry[] {
  const target = chartId.trim();
  if (!target) {
    return Object.freeze([]);
  }
  return Object.freeze(current().filter((entry) => entry.chartId === target));
}

/** Return unique owner/script ids, newest use first, for panel ranking. */
export function recentScriptIds(): readonly string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of current()) {
    const id = `${entry.owner}:${entry.scriptId}`;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return Object.freeze(ids);
}

/** Append a run without allowing persistence failures to affect script execution. */
export function appendScriptRun(entry: {
  readonly at?: number;
  readonly owner: string;
  readonly scriptId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly affectedCount: number;
  readonly status: ScriptRunStatus;
  readonly chartId?: string;
  readonly chartName?: string;
  readonly error?: string;
  readonly diagnosticCode?: string;
  readonly durationMs?: number;
  readonly counts?: ScriptRunCounts;
}): boolean {
  try {
    const next: ScriptRunEntry = Object.freeze({
      at: entry.at ?? Date.now(),
      owner: entry.owner,
      scriptId: entry.scriptId,
      params: sanitizeParams(entry.params),
      affectedCount: Math.max(0, Math.floor(entry.affectedCount)),
      status: entry.status,
      ...sanitizeOptionalFields(entry),
    });
    history.set(JSON.stringify([next, ...current()].slice(0, LIMIT)));
    return true;
  } catch {
    return false;
  }
}

/** Observe changes so consumers can re-rank without polling. */
export function subscribeScriptRunHistory(listener: () => void): () => void {
  return history.subscribeKey(listener);
}
