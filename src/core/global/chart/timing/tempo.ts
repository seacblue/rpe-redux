/**
 * The tempo map: conversion between beats and seconds across a chart's `BPMList`.
 *
 * Construction validates and sorts tempo points once, so later reads are pure
 * lookups. A line-local wrapper can apply its `bpmfactor` while retaining this
 * chart-wide map as the single source of BPM changes.
 */
import { t } from "../../../../i18n/index.ts";
import { beatValue, fromNumber } from "./beat.ts";
import { upperBound } from "../../../utils/search.ts";

/** One `BPMList` entry: a tempo in beats per minute starting at `startTime`. */
export interface TempoEntry {
  bpm: number;
  startTime: number[];
  [extra: string]: unknown;
}

/** The beat/second conversion surface shared by the chart runtime and editors. */
export interface TempoSource {
  seconds(beat: number | readonly number[]): number;
  beat?(seconds: number): number;
}

/** A scaled source with both forward and inverse conversion available. */
export interface ScaledTempoSource {
  seconds(beat: number | readonly number[]): number;
  beat(seconds: number): number;
}

/**
 * Scale one line's authored beat axis against the chart BPM map.
 *
 * A judge-line `bpmfactor` makes the line BPM equal to the chart BPM divided by
 * the factor. A local beat therefore reaches the global clock at `beat * factor`; the inverse
 * mapping exposes the corresponding local beat to callers that sample by time.
 */
export function tempoForBpmFactor(tempo: TempoSource, factor: number): ScaledTempoSource {
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return {
    seconds(beat) {
      const value = Array.isArray(beat) ? beatValue(beat) : Number(beat);
      const scaled = value * safeFactor;
      return tempo.seconds(Array.isArray(beat) ? fromNumber(scaled) : scaled);
    },
    beat(seconds) {
      if (!tempo.beat) {
        throw new Error("Tempo source does not provide inverse beat conversion");
      }
      return tempo.beat(seconds) / safeFactor;
    },
  };
}

/** A validated tempo point with its beat and elapsed seconds. */
interface TempoPoint {
  beat: number;
  secondsPerBeat: number;
  seconds: number;
}

/** Beat/second conversion for a sorted, validated `BPMList`. */
export class TempoMap {
  declare points: TempoPoint[];

  /** Validate and sort `entries`, precomputing each point's elapsed seconds. */
  constructor(entries: readonly TempoEntry[]) {
    if (!Array.isArray(entries) || !entries.length) {
      throw new Error(t("model.tempo.emptyList"));
    }
    this.points = entries
      .map((entry, index) => {
        if (!Number.isFinite(entry.bpm) || entry.bpm <= 0) {
          throw new Error(t("model.tempo.invalidBpm", { index }));
        }
        return {
          beat: beatValue(entry.startTime, `BPMList[${index}].startTime`),
          secondsPerBeat: 60 / entry.bpm,
          seconds: 0,
        };
      })
      .sort((left, right) => left.beat - right.beat);
    let previousBeat = 0;
    let previousSeconds = 0;
    let previousRate = this.points[0].secondsPerBeat;
    for (let index = 0; index < this.points.length; index++) {
      const point = this.points[index];
      point.seconds = previousSeconds + (point.beat - previousBeat) * previousRate;
      previousBeat = point.beat;
      previousSeconds = point.seconds;
      previousRate = point.secondsPerBeat;
    }
  }

  /** Chart seconds at `beat`, accepting a number or beat tuple. */
  seconds(beat: number | readonly number[]): number {
    const beatTuple: readonly number[] = Array.isArray(beat) ? beat : [beat];
    const value = Array.isArray(beat) ? beatValue(beatTuple) : Number(beat);
    if (!Number.isFinite(value)) {
      throw new Error(t("model.tempo.invalidTime"));
    }
    const point =
      this.points[Math.max(0, upperBound(this.points, value, (entry) => entry.beat) - 1)];
    return point.seconds + (value - point.beat) * point.secondsPerBeat;
  }

  /** Beat position at chart time `seconds`. */
  beat(seconds: number): number {
    if (!Number.isFinite(seconds)) {
      throw new Error(t("model.tempo.invalidTime"));
    }
    const point =
      this.points[Math.max(0, upperBound(this.points, seconds, (entry) => entry.seconds) - 1)];
    return point.beat + (seconds - point.seconds) / point.secondsPerBeat;
  }
}

/** Build a validated tempo map, returning `null` when the chart's BPM list is unusable. */
export function tryCreateTempoMap(entries: readonly TempoEntry[] | undefined): TempoMap | null {
  try {
    return new TempoMap(entries ?? []);
  } catch {
    return null;
  }
}
