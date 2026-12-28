/**
 * Chunked chart serialization for streaming saves. Values are emitted one at a
 * time so the renderer never builds a whole-chart JSON string; negative zero is
 * preserved with the same rule as `serializeChart`.
 */
import type { Chart } from "../chart.ts";
import { stringifyJsonPreservingNegativeZero } from "../jsonPreserve.ts";

/** Serialize JSON while keeping negative zero as `-0`. */
export function stringifyChartValue(value: unknown): string {
  return stringifyJsonPreservingNegativeZero(value);
}

/** Write a plain chart as JSON chunks without materializing one string. */
export async function serializeChartChunks(
  chart: Chart,
  sink: (chunk: string) => Promise<void> | void,
): Promise<void> {
  const { judgeLineList: lines, ...header } = chart as Chart & Record<string, unknown>;
  const keys = Object.keys(header);
  await sink("{");
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    await sink(`${index ? "," : ""}${JSON.stringify(key)}:${stringifyChartValue(header[key])}`);
  }
  await sink(`${keys.length ? "," : ""}"judgeLineList":[`);
  const list = Array.isArray(lines) ? lines : [];
  for (let index = 0; index < list.length; index++) {
    if (index) {
      await sink(",");
    }
    await sink(stringifyChartValue(list[index]));
  }
  await sink("]}");
}
