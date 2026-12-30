/** Checks judge-line data that cannot be represented by a native noise area. */
import type { JudgeLine } from "../chart.ts";

/** Counts the data that requires confirmation before enabling noise editing. */
export interface LineNoiseConflicts {
  readonly notes: number;
  readonly alphaEvents: number;
  readonly speedEvents: number;
  /** A custom image cannot be part of a noise area, which draws its own field. */
  readonly textures: number;
}

/** Inspect every event layer without modifying the imported chart. */
export function lineNoiseConflicts(line: JudgeLine): LineNoiseConflicts {
  return {
    notes: line.notes?.length ?? 0,
    alphaEvents: (line.eventLayers ?? []).reduce(
      (count, layer) => count + (layer?.alphaEvents?.length ?? 0),
      0,
    ),
    speedEvents: (line.eventLayers ?? []).reduce(
      (count, layer) => count + (layer?.speedEvents?.length ?? 0),
      0,
    ),
    textures: line.Texture && line.Texture !== "line.png" ? 1 : 0,
  };
}
