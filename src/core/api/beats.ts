/** Owns exact beat arithmetic independent of any live chart document. */
import {
  addBeatFraction,
  addBeats,
  isBeat,
  subtractBeats,
  type Beat,
} from "../global/chart/timing/beat.ts";

export type { Beat } from "../global/chart/timing/beat.ts";
import { apiCall } from "./support.ts";
import { ApiProtocolError } from "../contracts/result.ts";
import type { ApiResult } from "./contract.ts";

function requireBeat(value: readonly number[], path: string): void {
  if (!isBeat(value)) {
    throw new ApiProtocolError("invalid_request", `${path} must be a valid beat triple`);
  }
}

/** Exact rational operations used by chart and script clients. */
export const beats = Object.freeze({
  add(left: readonly number[], right: readonly number[]): ApiResult<Beat> {
    return apiCall(() => {
      requireBeat(left, "left");
      requireBeat(right, "right");
      return addBeats(left, right);
    });
  },
  addFraction(beat: readonly number[], numerator: number, denominator: number): ApiResult<Beat> {
    return apiCall(() => {
      requireBeat(beat, "beat");
      return addBeatFraction(beat, numerator, denominator);
    });
  },
  subtract(left: readonly number[], right: readonly number[]): ApiResult<Beat> {
    return apiCall(() => {
      requireBeat(left, "left");
      requireBeat(right, "right");
      return subtractBeats(left, right);
    });
  },
});

export type BeatsHandle = typeof beats;
