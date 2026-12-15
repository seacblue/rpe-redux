/**
 * Structural chart diffing used by detached workbench script previews.
 *
 * Matches notes and events by stable chart object ID when available and
 * reconciles id-less entries structurally per judge line so no-op previews
 * never report false additions or removals after clone normalization.
 */
import {
  EVENT_TRACKS,
  type Chart,
  type JudgeLine,
  type JudgeLineNote,
} from "../../global/chart/chart.ts";
import { beatValue } from "../../global/chart/timing/beat.ts";

/** Structured chart mutation summary derived from a detached preview plan. */
export interface WorkbenchChartDiffSummary {
  readonly changed: boolean;
  readonly linesBefore: number;
  readonly linesAfter: number;
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly notesBefore: number;
  readonly notesAfter: number;
  readonly notesAdded: number;
  readonly notesRemoved: number;
  readonly notesModified: number;
  readonly eventsBefore: number;
  readonly eventsAfter: number;
  readonly eventsAdded: number;
  readonly eventsRemoved: number;
  readonly changedLineIndexes: readonly number[];
}

/** Collect event signatures across base layers and the extended layer on one line. */
function collectLineEvents(line: JudgeLine): {
  readonly byId: Map<string, string>;
  readonly idless: string[];
} {
  const byId = new Map<string, string>();
  const idless: string[] = [];
  const layers = [...(line.eventLayers ?? []), line.extended];
  layers.forEach((layer, layerPos) => {
    if (!layer) {
      return;
    }
    const layerTag = layerPos === layers.length - 1 ? "ext" : String(layerPos);
    for (const track of EVENT_TRACKS) {
      for (const event of layer[track] ?? []) {
        const sig = `${layerTag}:${track}:${beatValue(event.startTime)}:${beatValue(event.endTime)}:${JSON.stringify(event.start)}:${JSON.stringify(event.end)}:${event.easingType ?? 1}`;
        if (typeof event.id === "string" && event.id) {
          byId.set(event.id, sig);
        } else {
          idless.push(sig);
        }
      }
    }
  });
  return { byId, idless };
}

/** Fingerprint one note's musical fields to detect in-place modifications. */
function noteSignature(note: JudgeLineNote): string {
  return [
    note.type,
    beatValue(note.startTime),
    beatValue(note.endTime),
    note.positionX,
    note.above,
    note.isFake,
    note.speed,
    note.size,
    note.yOffset,
    note.alpha,
  ].join("|");
}

/** Compute a deterministic structural diff between `before` and `after` charts. */
export function computeWorkbenchChartDiff(before: Chart, after: Chart): WorkbenchChartDiffSummary {
  const beforeLines = before.judgeLineList ?? [];
  const afterLines = after.judgeLineList ?? [];
  const beforeLineIds = new Set(beforeLines.map((line, index) => line.id ?? `idx:${index}`));
  const afterLineIds = new Set(afterLines.map((line, index) => line.id ?? `idx:${index}`));

  let linesAdded = 0;
  let linesRemoved = 0;
  for (const id of afterLineIds) {
    if (!beforeLineIds.has(id)) {
      linesAdded += 1;
    }
  }
  for (const id of beforeLineIds) {
    if (!afterLineIds.has(id)) {
      linesRemoved += 1;
    }
  }

  const beforeNotesById = new Map<string, { sig: string; lineIndex: number }>();
  const beforeIdlessNotesByLine = new Map<number, string[]>();
  const afterNotesById = new Map<string, { sig: string; lineIndex: number }>();
  const afterUnmatchedNotesByLine = new Map<number, string[]>();
  const beforeEventsById = new Map<string, { sig: string; lineIndex: number }>();
  const beforeIdlessEventsByLine = new Map<number, string[]>();
  const afterEventsById = new Map<string, { sig: string; lineIndex: number }>();
  const afterUnmatchedEventsByLine = new Map<number, string[]>();
  const changedLines = new Set<number>();

  let notesBefore = 0;
  let notesAfter = 0;
  let eventsBefore = 0;
  let eventsAfter = 0;

  beforeLines.forEach((line, lineIndex) => {
    for (const note of line.notes ?? []) {
      notesBefore += 1;
      const sig = noteSignature(note);
      if (typeof note.id === "string" && note.id) {
        beforeNotesById.set(note.id, { sig, lineIndex });
      } else {
        const list = beforeIdlessNotesByLine.get(lineIndex) ?? [];
        list.push(sig);
        beforeIdlessNotesByLine.set(lineIndex, list);
      }
    }
    const lineEvents = collectLineEvents(line);
    for (const [id, sig] of lineEvents.byId) {
      eventsBefore += 1;
      beforeEventsById.set(id, { sig, lineIndex });
    }
    if (lineEvents.idless.length > 0) {
      eventsBefore += lineEvents.idless.length;
      beforeIdlessEventsByLine.set(lineIndex, lineEvents.idless);
    }
  });

  afterLines.forEach((line, lineIndex) => {
    const lineHasBeforeIdlessNotes = (beforeIdlessNotesByLine.get(lineIndex)?.length ?? 0) > 0;
    for (const note of line.notes ?? []) {
      notesAfter += 1;
      const sig = noteSignature(note);
      const hasId = typeof note.id === "string" && note.id.length > 0;
      if (hasId && (beforeNotesById.has(note.id as string) || !lineHasBeforeIdlessNotes)) {
        afterNotesById.set(note.id as string, { sig, lineIndex });
      } else {
        const list = afterUnmatchedNotesByLine.get(lineIndex) ?? [];
        list.push(sig);
        afterUnmatchedNotesByLine.set(lineIndex, list);
      }
    }
    const lineHasBeforeIdlessEvents = (beforeIdlessEventsByLine.get(lineIndex)?.length ?? 0) > 0;
    const lineEvents = collectLineEvents(line);
    for (const [id, sig] of lineEvents.byId) {
      eventsAfter += 1;
      if (beforeEventsById.has(id) || !lineHasBeforeIdlessEvents) {
        afterEventsById.set(id, { sig, lineIndex });
      } else {
        const list = afterUnmatchedEventsByLine.get(lineIndex) ?? [];
        list.push(sig);
        afterUnmatchedEventsByLine.set(lineIndex, list);
      }
    }
    if (lineEvents.idless.length > 0) {
      eventsAfter += lineEvents.idless.length;
      const list = afterUnmatchedEventsByLine.get(lineIndex) ?? [];
      list.push(...lineEvents.idless);
      afterUnmatchedEventsByLine.set(lineIndex, list);
    }
  });

  let notesAdded = 0;
  let notesRemoved = 0;
  let notesModified = 0;
  for (const [id, entry] of afterNotesById) {
    const previous = beforeNotesById.get(id);
    if (!previous) {
      notesAdded += 1;
      changedLines.add(entry.lineIndex);
    } else if (previous.sig !== entry.sig || previous.lineIndex !== entry.lineIndex) {
      notesModified += 1;
      changedLines.add(entry.lineIndex);
    }
  }
  for (const [id, entry] of beforeNotesById) {
    if (!afterNotesById.has(id)) {
      notesRemoved += 1;
      changedLines.add(entry.lineIndex);
    }
  }

  // Reconcile id-less notes structurally per line so no-op charts never report false add/remove.
  const idlessNoteLines = new Set([
    ...beforeIdlessNotesByLine.keys(),
    ...afterUnmatchedNotesByLine.keys(),
  ]);
  for (const lineIndex of idlessNoteLines) {
    const beforeCounts = new Map<string, number>();
    for (const sig of beforeIdlessNotesByLine.get(lineIndex) ?? []) {
      beforeCounts.set(sig, (beforeCounts.get(sig) ?? 0) + 1);
    }
    let unmatchedAfter = 0;
    for (const sig of afterUnmatchedNotesByLine.get(lineIndex) ?? []) {
      const remaining = beforeCounts.get(sig) ?? 0;
      if (remaining > 0) {
        beforeCounts.set(sig, remaining - 1);
      } else {
        unmatchedAfter += 1;
      }
    }
    let unmatchedBefore = 0;
    for (const count of beforeCounts.values()) {
      unmatchedBefore += count;
    }
    const modifiedOnLine = Math.min(unmatchedBefore, unmatchedAfter);
    if (modifiedOnLine > 0 || unmatchedAfter > modifiedOnLine || unmatchedBefore > modifiedOnLine) {
      notesModified += modifiedOnLine;
      notesAdded += unmatchedAfter - modifiedOnLine;
      notesRemoved += unmatchedBefore - modifiedOnLine;
      changedLines.add(lineIndex);
    }
  }

  let eventsAdded = 0;
  let eventsRemoved = 0;
  let eventsModified = 0;
  for (const [id, entry] of afterEventsById) {
    const previous = beforeEventsById.get(id);
    if (!previous) {
      eventsAdded += 1;
      changedLines.add(entry.lineIndex);
    } else if (previous.sig !== entry.sig || previous.lineIndex !== entry.lineIndex) {
      eventsModified += 1;
      changedLines.add(entry.lineIndex);
    }
  }
  for (const [id, entry] of beforeEventsById) {
    if (!afterEventsById.has(id)) {
      eventsRemoved += 1;
      changedLines.add(entry.lineIndex);
    }
  }

  const idlessEventLines = new Set([
    ...beforeIdlessEventsByLine.keys(),
    ...afterUnmatchedEventsByLine.keys(),
  ]);
  for (const lineIndex of idlessEventLines) {
    const beforeCounts = new Map<string, number>();
    for (const sig of beforeIdlessEventsByLine.get(lineIndex) ?? []) {
      beforeCounts.set(sig, (beforeCounts.get(sig) ?? 0) + 1);
    }
    let unmatchedAfter = 0;
    for (const sig of afterUnmatchedEventsByLine.get(lineIndex) ?? []) {
      const remaining = beforeCounts.get(sig) ?? 0;
      if (remaining > 0) {
        beforeCounts.set(sig, remaining - 1);
      } else {
        unmatchedAfter += 1;
      }
    }
    let unmatchedBefore = 0;
    for (const count of beforeCounts.values()) {
      unmatchedBefore += count;
    }
    if (unmatchedAfter > 0 || unmatchedBefore > 0) {
      eventsAdded += unmatchedAfter;
      eventsRemoved += unmatchedBefore;
      changedLines.add(lineIndex);
    }
  }

  const changed =
    linesAdded > 0 ||
    linesRemoved > 0 ||
    notesAdded > 0 ||
    notesRemoved > 0 ||
    notesModified > 0 ||
    eventsAdded > 0 ||
    eventsRemoved > 0 ||
    eventsModified > 0;

  return {
    changed,
    linesBefore: beforeLines.length,
    linesAfter: afterLines.length,
    linesAdded,
    linesRemoved,
    notesBefore,
    notesAfter,
    notesAdded,
    notesRemoved,
    notesModified,
    eventsBefore,
    eventsAfter,
    eventsAdded,
    eventsRemoved,
    changedLineIndexes: [...changedLines].sort((left, right) => left - right),
  };
}
