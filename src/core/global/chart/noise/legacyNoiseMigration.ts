/**
 * Converts editor-only legacy `_reduxNoiseLine` judge lines into native
 * `chart.blockAreaList` entries at the document boundary.
 *
 * This module is the only production reader of the legacy marker. It is pure
 * and atomic: every legacy line is validated before the returned chart is
 * built, and the input chart is never mutated. Runtime, preview, export, and
 * editing code therefore operate on native noise areas only.
 */
import type { Chart, JudgeLine } from "../chart.ts";
import { createChartObjectId } from "../identity.ts";
import { BLOCK_AREA_EVENT_TRACKS, type BlockArea } from "./blockArea.ts";
import { bakeNoiseLine } from "./bakeNoiseLine.ts";
import { lineNoiseConflicts } from "./lineNoiseConflicts.ts";
import { noiseAreaForLine } from "./noiseLine.ts";
import { NOISE_LINE_FIELD, noiseLineSettings } from "./noiseLineSettings.ts";
import { noiseParentIndex } from "./noiseParent.ts";
import { remapShaderLines, rootShaderEventCounts } from "../shader/shaderEvents.ts";
import { TempoMap } from "../timing/tempo.ts";
import { isRecord } from "../../../utils/guards.ts";

/** One legacy line that cannot be converted faithfully. */
export interface LegacyNoiseMigrationIssue {
  readonly index: number;
  readonly name: string;
  readonly code:
    "invalid_settings" | "incompatible_content" | "invalid_bpm_list" | "conversion_failed";
  readonly detail: string;
}

/** Thrown when any legacy noise line cannot be converted; no partial chart is returned. */
export class LegacyNoiseMigrationError extends Error {
  readonly name = "LegacyNoiseMigrationError";
  readonly issues: readonly LegacyNoiseMigrationIssue[];

  constructor(issues: readonly LegacyNoiseMigrationIssue[]) {
    super(
      `Legacy noise line migration failed: ${issues
        .map((issue) => `line ${issue.index} (${issue.name}): ${issue.code} — ${issue.detail}`)
        .join("; ")}`,
    );
    this.issues = issues;
  }
}

/** Options for {@link migrateLegacyNoiseLines}. */
export interface LegacyNoiseMigrationOptions {
  /** Reports conversion progress across the legacy lines that need inspection. */
  readonly onProgress?: (completed: number, total: number) => void;
}

/** The immutable result of migrating one chart. */
export interface LegacyNoiseMigrationResult {
  /** The migrated chart, or the input chart when it has no legacy noise lines. */
  readonly chart: Chart;
  /** Source line indices whose legacy marker was cleaned up, in list order. */
  readonly migratedLines: readonly number[];
  /** Source line indices removed after their area was created. */
  readonly removedLines: readonly number[];
}

/** True when any judge line carries the legacy noise marker, valid or not. */
export function chartHasLegacyNoiseLines(chart: unknown): boolean {
  if (!isRecord(chart) || !Array.isArray(chart.judgeLineList)) {
    return false;
  }
  return chart.judgeLineList.some(
    (line) => isRecord(line) && Object.hasOwn(line, NOISE_LINE_FIELD),
  );
}

/** Assign fresh editor-only IDs so copied line events cannot keep colliding IDs. */
function assignFreshAreaIds(area: BlockArea): void {
  area.id = createChartObjectId();
  for (const trackName of BLOCK_AREA_EVENT_TRACKS) {
    const track = area[trackName];
    if (!Array.isArray(track)) {
      continue;
    }
    for (const event of track) {
      if (isRecord(event)) {
        event.id = createChartObjectId();
      }
    }
  }
}

/** Describe the stored marker's version for diagnostics without exposing its payload. */
function invalidSettingsDetail(line: JudgeLine): string {
  const raw = (line as Record<string, unknown>)[NOISE_LINE_FIELD];
  const version = isRecord(raw) ? raw.version : undefined;
  return typeof version === "number"
    ? `unsupported legacy noise settings version ${version}`
    : "malformed legacy noise settings";
}

/** Build the display name used in diagnostics. */
function lineName(line: JudgeLine, index: number): string {
  return typeof line.Name === "string" && line.Name.trim() ? line.Name : `Line ${index}`;
}

/** Convert one legacy line, projecting simple data exactly and baking complex motion. */
function convertLegacyLine(
  chart: Chart,
  line: JudgeLine,
  index: number,
  tempo: TempoMap,
): BlockArea | null {
  try {
    return noiseAreaForLine(line, tempo, chart);
  } catch {
    const template = noiseAreaForLine(
      { ...line, father: -1, eventLayers: [], extended: {} },
      tempo,
    );
    if (!template) {
      return null;
    }
    try {
      return bakeNoiseLine(chart, index, tempo, template);
    } catch {
      return null;
    }
  }
}

/** Remove the legacy marker without changing the line's visual data. */
function withoutLegacyMarker(line: JudgeLine): JudgeLine {
  const external: JudgeLine & { _reduxNoiseLine?: unknown } = { ...line };
  delete external[NOISE_LINE_FIELD];
  return external;
}

/** Remove the legacy marker and keep the line inert so indices stay stable. */
function disarmLegacyLine(line: JudgeLine): JudgeLine {
  const external = withoutLegacyMarker(line);
  const layers = [...(external.eventLayers ?? [])];
  layers[0] = {
    ...layers[0],
    alphaEvents: [
      {
        id: createChartObjectId(),
        startTime: [0, 0, 1],
        endTime: [1, 0, 1],
        start: 0,
        end: 0,
      },
    ],
  };
  external.eventLayers = layers;
  return external;
}

/**
 * Migrate every legacy `_reduxNoiseLine` line to `chart.blockAreaList`.
 *
 * The migration is idempotent: a chart without legacy markers is returned
 * unchanged. Valid markers are projected with the existing exact conversion
 * and fall back to trajectory baking for complex parent motion. Lines that
 * are still referenced by children or shaders stay as inert lines with fresh
 * zero-alpha events; standalone legacy lines are removed and all remaining
 * line references are remapped. A null marker is dropped without hiding its
 * ordinary line. Any other invalid marker, incompatible playable content, or
 * conversion failure throws `LegacyNoiseMigrationError` and no chart is
 * changed.
 */
export function migrateLegacyNoiseLines(
  chart: Chart,
  options: LegacyNoiseMigrationOptions = {},
): LegacyNoiseMigrationResult {
  const lines = chart.judgeLineList ?? [];
  const legacyIndices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isRecord(line) && Object.hasOwn(line, NOISE_LINE_FIELD)) {
      legacyIndices.push(index);
    }
  }
  if (!legacyIndices.length) {
    return { chart, migratedLines: [], removedLines: [] };
  }

  let tempo: TempoMap;
  try {
    tempo = new TempoMap(chart.BPMList);
  } catch {
    throw new LegacyNoiseMigrationError(
      legacyIndices.map((index) => ({
        index,
        name: lineName(lines[index], index),
        code: "invalid_bpm_list" as const,
        detail: "the chart BPM list cannot build a tempo map",
      })),
    );
  }

  options.onProgress?.(0, legacyIndices.length);
  const issues: LegacyNoiseMigrationIssue[] = [];
  const converted = new Map<number, BlockArea>();
  const stripOnly = new Set<number>();
  let completed = 0;
  for (const index of legacyIndices) {
    const line = lines[index];
    const name = lineName(line, index);
    const raw = (line as Record<string, unknown>)[NOISE_LINE_FIELD];
    if (raw === null || raw === undefined) {
      // A null marker carries no settings; drop the residue without hiding
      // what used to be an ordinary judge line.
      stripOnly.add(index);
      completed += 1;
      options.onProgress?.(completed, legacyIndices.length);
      continue;
    }
    const settings = noiseLineSettings(line);
    if (!settings) {
      issues.push({
        index,
        name,
        code: "invalid_settings",
        detail: invalidSettingsDetail(line),
      });
    } else {
      const conflicts = lineNoiseConflicts(line);
      if (conflicts.notes || conflicts.alphaEvents || conflicts.speedEvents) {
        issues.push({
          index,
          name,
          code: "incompatible_content",
          detail: `${conflicts.notes} note(s), ${conflicts.alphaEvents} alpha event(s), and ${conflicts.speedEvents} speed event(s) would be lost`,
        });
      } else {
        const area = convertLegacyLine(chart, line, index, tempo);
        if (!area) {
          issues.push({
            index,
            name,
            code: "conversion_failed",
            detail: "the line's transform or parent chain cannot be projected",
          });
        } else {
          assignFreshAreaIds(area);
          converted.set(index, area);
        }
      }
    }
    completed += 1;
    options.onProgress?.(completed, legacyIndices.length);
  }
  if (issues.length) {
    throw new LegacyNoiseMigrationError(issues);
  }

  const shaderCounts = rootShaderEventCounts(chart);
  const hasShaderReference = (index: number): boolean =>
    (shaderCounts.get(index) ?? 0) > 0 || Boolean(lines[index]?.extended?.paintEvents?.length);

  const removable = new Set<number>();
  if (lines.length > 1) {
    for (const index of legacyIndices) {
      if (converted.has(index) && !hasShaderReference(index)) {
        removable.add(index);
      }
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const index of [...removable]) {
      const hasRemainingChild = lines.some(
        (candidate, childIndex) =>
          childIndex !== index &&
          !removable.has(childIndex) &&
          noiseParentIndex(candidate.father) === index,
      );
      if (hasRemainingChild) {
        removable.delete(index);
        changed = true;
      }
    }
  }

  const destinations = new Map<number, number>();
  const keptIndices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!removable.has(index)) {
      destinations.set(index, keptIndices.length);
      keptIndices.push(index);
    }
  }
  const nextLines = keptIndices.map((index) => {
    let line = lines[index];
    if (converted.has(index)) {
      line = disarmLegacyLine(line);
    } else if (stripOnly.has(index)) {
      line = withoutLegacyMarker(line);
    }
    const father = noiseParentIndex(line.father);
    if (father >= 0) {
      const destination = destinations.get(father);
      if (destination === undefined) {
        line = { ...line, father: -1 };
      } else if (destination !== father) {
        line = { ...line, father: destination };
      }
    }
    return line;
  });
  const nextAreas = [...(chart.blockAreaList ?? [])];
  let areasChanged = false;
  for (const index of legacyIndices) {
    const area = converted.get(index);
    if (area) {
      nextAreas.push(area);
      areasChanged = true;
    }
  }
  const nextChart = remapShaderLines(
    chart,
    {
      ...chart,
      judgeLineList: nextLines,
      ...(areasChanged || chart.blockAreaList !== undefined ? { blockAreaList: nextAreas } : {}),
    },
    destinations,
  );
  return {
    chart: nextChart,
    migratedLines: legacyIndices,
    removedLines: legacyIndices.filter((index) => removable.has(index)),
  };
}
