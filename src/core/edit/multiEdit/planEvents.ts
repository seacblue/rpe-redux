/**
 * Writes a planned event batch into a chart.
 *
 * Events live per line and — for the five base tracks — per event layer, so one
 * batch can move them between lines and layers. This module turns the planned
 * changes into rewritten tracks and the selection that follows them; `plan.ts`
 * keeps the note path and the shared preview envelope.
 */
import type { Chart, JudgeLineEvent } from "../../global/chart/chart.ts";
import { chartWithEventLists, eventKey, eventListAt } from "../events/eventTracks.ts";
import type { SelectionSnapshot } from "../selection/snapshot.ts";
import { supportsEventLayer } from "./eventTargets.ts";
import type { BatchChange } from "./planVocabulary.ts";

/**
 * One event track a batch rewrites.
 *
 * A change can keep an event on its line, move it to another line or layer, or
 * append a copy, so the whole edit of one track is planned before it is written:
 * replacements in place, removals from the source, then appends.
 */
interface EventTrackEdit {
  lineIndex: number;
  eventLayer: number;
  type: string;
  original: JudgeLineEvent[];
  replacements: Map<number, JudgeLineEvent>;
  removals: Set<number>;
  appends: BatchChange[];
}

/** The chart and selection an event batch leaves behind. */
export interface EventBatchResult {
  chart: Chart;
  /** Layer the selection refers to; a layer batch switches the editor to it. */
  eventLayer: number;
  eventSelection: Set<string>;
  multiEventSelection: Map<number, Set<string>>;
}

/**
 * Rewrite every event track the changes touch.
 *
 * `removeSource` drops the original selection before copies are appended, and
 * `selectCopies` keeps appended copies selected per target line. The caller
 * passes the chart the notes path already produced, because both paths share
 * one preview chart.
 */
export function assembleEventBatch(
  snapshot: SelectionSnapshot,
  changes: BatchChange[],
  chart: Chart,
  removeSource: boolean,
  selectCopies: boolean,
): EventBatchResult {
  const sourceLayer = snapshot.eventLayer;
  const eventTracks = new Map<string, EventTrackEdit>();
  const trackKey = (lineIndex: number, eventLayer: number, type: string): string =>
    `${lineIndex}|${supportsEventLayer(type) ? eventLayer : "*"}|${type}`;
  const trackOf = (lineIndex: number, eventLayer: number, type: string): EventTrackEdit => {
    const key = trackKey(lineIndex, eventLayer, type);
    let track = eventTracks.get(key);
    if (!track) {
      track = {
        lineIndex,
        eventLayer: supportsEventLayer(type) ? eventLayer : sourceLayer,
        type,
        original: eventListAt({ chart, lineIndex, eventLayer }, lineIndex, type, eventLayer),
        replacements: new Map(),
        removals: new Set(),
        appends: [],
      };
      eventTracks.set(key, track);
    }
    return track;
  };
  if (removeSource) {
    for (const entry of snapshot.events) {
      const lineIndex = Number.isInteger(entry.lineIndex) ? entry.lineIndex : snapshot.lineIndex;
      trackOf(lineIndex, sourceLayer, entry.type).removals.add(entry.index);
    }
  }
  const movedSources = new Set<string>();
  const targetLayers: number[] = [];
  const sourceLineOf = (change: BatchChange): number =>
    Number.isInteger(change.sourceLineIndex)
      ? (change.sourceLineIndex as number)
      : change.lineIndex;
  const targetLayerOf = (change: BatchChange): number =>
    Number.isInteger(change.eventLayer) ? (change.eventLayer as number) : sourceLayer;
  for (const change of changes) {
    const sourceLine = sourceLineOf(change);
    const targetLayer = targetLayerOf(change);
    targetLayers.push(targetLayer);
    const target = trackOf(change.lineIndex, targetLayer, change.type);
    if (change.copy) {
      target.appends.push(change);
      continue;
    }
    const source = trackOf(sourceLine, sourceLayer, change.type);
    if (source === target) {
      target.replacements.set(change.index, change.after as JudgeLineEvent);
      continue;
    }
    source.removals.add(change.index);
    target.appends.push(change);
    movedSources.add(`${sourceLine}|${change.type}|${change.index}`);
  }
  // Every layer change names one destination, so the result stays on the one
  // layer the editor can show; a line-only batch keeps the edited layer.
  const eventLayer =
    targetLayers.length && targetLayers.every((layer) => layer === targetLayers[0])
      ? targetLayers[0]
      : sourceLayer;
  const finalIndexByTrack = new Map<EventTrackEdit, Map<number, number>>();
  const appendedIndex = new Map<BatchChange, number>();
  const groups = new Map<
    string,
    { lineIndex: number; eventLayer: number; updates: Map<string, JudgeLineEvent[]> }
  >();
  for (const track of eventTracks.values()) {
    const events = [...track.original];
    for (const [index, after] of track.replacements) {
      if (Number.isInteger(index) && index >= 0 && index < events.length) {
        events[index] = after;
      }
    }
    const removals = [...track.removals]
      .filter((index) => Number.isInteger(index) && index >= 0 && index < track.original.length)
      .sort((left, right) => right - left);
    // Every surviving original entry lands this many places earlier, which is
    // what the returned selection keys have to name.
    const removed = new Set(removals);
    const finalIndex = new Map<number, number>();
    let removedBefore = 0;
    for (let index = 0; index < track.original.length; index++) {
      finalIndex.set(index, index - removedBefore);
      if (removed.has(index)) {
        removedBefore += 1;
      }
    }
    for (const index of removals) {
      events.splice(index, 1);
    }
    const firstAppend = events.length;
    track.appends.forEach((change, position) => {
      events.push(change.after as JudgeLineEvent);
      appendedIndex.set(change, firstAppend + position);
    });
    finalIndexByTrack.set(track, finalIndex);
    const groupKey = `${track.lineIndex}|${track.eventLayer}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { lineIndex: track.lineIndex, eventLayer: track.eventLayer, updates: new Map() };
      groups.set(groupKey, group);
    }
    group.updates.set(track.type, events);
  }
  let nextChart = chart;
  for (const group of groups.values()) {
    nextChart = chartWithEventLists(nextChart, group.lineIndex, group.eventLayer, group.updates);
  }
  const eventSelection = new Set<string>();
  const multiEventSelection = new Map<number, Set<string>>();
  const select = (lineIndex: number, type: string, index: number): void => {
    let lineSelection = multiEventSelection.get(lineIndex);
    if (!lineSelection) {
      lineSelection = new Set();
      multiEventSelection.set(lineIndex, lineSelection);
    }
    const key = eventKey(type, index);
    lineSelection.add(key);
    if (lineIndex === snapshot.lineIndex) {
      eventSelection.add(key);
    }
  };
  if (!removeSource && eventLayer === sourceLayer) {
    for (const entry of snapshot.events) {
      const lineIndex = Number.isInteger(entry.lineIndex) ? entry.lineIndex : snapshot.lineIndex;
      if (movedSources.has(`${lineIndex}|${entry.type}|${entry.index}`)) {
        continue;
      }
      const track = eventTracks.get(trackKey(lineIndex, sourceLayer, entry.type));
      const index = track
        ? (finalIndexByTrack.get(track)?.get(entry.index) ?? entry.index)
        : entry.index;
      select(lineIndex, entry.type, index);
    }
  }
  for (const change of changes) {
    if (targetLayerOf(change) !== eventLayer) {
      continue;
    }
    const moved = movedSources.has(`${sourceLineOf(change)}|${change.type}|${change.index}`);
    if (!change.copy && !moved) {
      continue;
    }
    const index = appendedIndex.get(change);
    if (index === undefined) {
      continue;
    }
    if (change.copy && !selectCopies) {
      if (change.lineIndex === snapshot.lineIndex) {
        eventSelection.add(eventKey(change.type, index));
      }
      continue;
    }
    select(change.lineIndex, change.type, index);
  }
  return { chart: nextChart, eventLayer, eventSelection, multiEventSelection };
}
