/**
 * Which selected event keys belong to which line.
 *
 * Multi-line event editing keeps its selection in `multiEventSelection` and
 * leaves the single-line `eventSelection` empty whenever the pointer picked an
 * event on another line. A tool that reads the selection through this module
 * therefore edits every line the user selected, whichever source the gesture
 * wrote, instead of silently running on the active line alone.
 */
import { eventListAt, parseEventKey } from "../events/eventTracks.ts";
import type { EditorSession } from "../session/session.ts";

/** The lines that carry a selected event, in chart order. */
export function selectedEventLines(session: EditorSession): number[] {
  if (session.multiLineActive && session.multiLineMode === "events") {
    return [...session.multiEventSelection]
      .filter(([, keys]) => keys.size > 0)
      .map(([lineIndex]) => lineIndex)
      .sort((left, right) => left - right);
  }
  return [session.lineIndex];
}

/** The selected event keys of one line. */
export function selectedEventKeysOnLine(session: EditorSession, lineIndex: number): Set<string> {
  if (session.multiLineActive && session.multiLineMode === "events") {
    return new Set(session.multiEventSelection.get(lineIndex) ?? []);
  }
  return new Set(session.eventSelection);
}

/**
 * Every selected event key grouped by its line.
 *
 * Keys that no longer resolve to an event on their line are dropped, so a stale
 * selection map cannot make a tool run against a missing index.
 */
export function selectedEventKeysByLine(session: EditorSession): Map<number, Set<string>> {
  const byLine = new Map<number, Set<string>>();
  for (const lineIndex of selectedEventLines(session)) {
    const keys = new Set<string>();
    for (const key of selectedEventKeysOnLine(session, lineIndex)) {
      const parsed = parseEventKey(key);
      if (parsed && eventListAt(session, lineIndex, parsed.type)[parsed.index]) {
        keys.add(key);
      }
    }
    if (keys.size) {
      byLine.set(lineIndex, keys);
    }
  }
  return byLine;
}
