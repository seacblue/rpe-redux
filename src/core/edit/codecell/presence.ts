/**
 * Ephemeral presence for the local AI collaborator.
 *
 * The AI publishes its own cursor, inspected beat, working set, and last
 * action as a peer-style presence record. The record is rendered with the
 * collaboration overlays and expires on its own; it never writes the human
 * selection, transport playhead, document history, or chart fingerprint.
 */
import type { MemberPresence } from "../../collaboration/types.ts";
import { collaborationActive } from "../../collaboration/ui.ts";
import type { TransactionDiffSummary } from "../transaction/contract.ts";
import {
  subscribeCodeCellRuntimeEvents,
  type CodeCellActiveRun,
  type CodeCellRuntimeEvent,
  type CodeCellTransactionRecord,
} from "../../codecell/runtimeEvents.ts";
import type { CodeCellResult } from "../../codecell/contract.ts";
import { getSelectionSession } from "../selection/api.ts";

/** Stable member id for the local AI collaborator overlay. */
export const AI_PRESENCE_MEMBER_ID = "ai.local";

/** Presence is live for this long after the last AI activity. */
export const AI_PRESENCE_TTL_MS = 5_000;

/** Lifecycle state of the AI collaborator's latest run. */
export type AiPresencePhase = "working" | "done" | "failed";

/** Chart entity families the AI reports in its current action. */
export type AiPresenceChangeKind =
  | "line"
  | "lineGroup"
  | "note"
  | "event"
  | "shaderEvent"
  | "blockArea"
  | "marker"
  | "metadata"
  | "timing";

/** One changed entity family and how many objects it covers. */
export interface AiPresenceChange {
  readonly kind: AiPresenceChangeKind;
  readonly count: number;
}

/** What the AI just did, kept for the fading highlight and label. */
export interface AiPresenceAction {
  readonly kind: "preview" | "edit";
  readonly status: string;
  readonly label?: string;
  readonly affectedObjectIds: readonly string[];
  /** Entity families with their changed counts, in a stable display order. */
  readonly changes: readonly AiPresenceChange[];
  readonly at: number;
}

/**
 * One AI presence record shaped like a room member's presence so the same
 * overlay math can place it. `memberId` and `area` identify the AI peer.
 */
export type AiPresenceState = MemberPresence & {
  readonly memberId: typeof AI_PRESENCE_MEMBER_ID;
  readonly area: "edit";
  readonly updatedAt: number;
  readonly phase: AiPresencePhase;
  readonly runId?: string;
  readonly action?: AiPresenceAction;
};

/** Fields the runtime or a cell helper may update on the AI presence. */
export type AiPresencePatch = Partial<Omit<AiPresenceState, "memberId" | "area" | "updatedAt">>;

let current: AiPresenceState | null = null;
const listeners = new Set<() => void>();
let visible = true;
let focusSequence = 0;

/** The current AI presence record, or null when no AI has acted. */
export function getAiPresence(): AiPresenceState | null {
  return current;
}

/** The current AI presence while fresh; stale records read as absent. */
export function getFreshAiPresence(now = Date.now()): AiPresenceState | null {
  if (!current || now - current.updatedAt > AI_PRESENCE_TTL_MS) {
    return null;
  }
  return current;
}

/** Subscribe to AI presence changes; returns a disposer. */
export function subscribeAiPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the human chose to show the AI cursor overlay. */
export function isAiPresenceVisible(): boolean {
  return visible;
}

/** Show or hide the AI cursor overlay without discarding its last state. */
export function setAiPresenceVisible(next: boolean): void {
  if (visible === next) {
    return;
  }
  visible = next;
  emit();
}

/** Flip the AI cursor overlay; the last presence is kept for a later reveal. */
export function toggleAiPresenceVisible(): void {
  setAiPresenceVisible(!visible);
}

/** Monotonic focus request counter read by the mounted overlay host. */
export function aiPresenceFocusSequence(): number {
  return focusSequence;
}

/** Ask the mounted editor to jump the human view to the AI's current beat. */
export function requestAiPresenceFocus(): void {
  focusSequence += 1;
  if (!visible) {
    visible = true;
  }
  emit();
}

/** Notify presence observers without letting one failure block the rest. */
function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error("[redux.aiPresence] listener failed", error);
    }
  }
}

/** Replace one presence field with a frozen copy so snapshots stay stable. */
function freezePresence(value: AiPresenceState): AiPresenceState {
  return Object.freeze({
    ...value,
    ...(value.selectedNoteIds
      ? { selectedNoteIds: Object.freeze([...value.selectedNoteIds]) }
      : {}),
    ...(value.selectedEventIds
      ? { selectedEventIds: Object.freeze([...value.selectedEventIds]) }
      : {}),
    ...(value.action
      ? {
          action: Object.freeze({
            ...value.action,
            affectedObjectIds: Object.freeze([...value.action.affectedObjectIds]),
            changes: Object.freeze(
              value.action.changes.map((change) => Object.freeze({ ...change })),
            ),
          }),
        }
      : {}),
  });
}

/** Merge a patch into the local AI presence and restart its expiry window. */
export function updateAiPresence(patch: AiPresencePatch, now = Date.now()): AiPresenceState {
  const base: AiPresenceState =
    current ??
    Object.freeze({
      memberId: AI_PRESENCE_MEMBER_ID,
      area: "edit",
      updatedAt: now,
      phase: "working",
      timeline: true,
    });
  const next: AiPresenceState = Object.freeze({
    ...base,
    ...patch,
    memberId: AI_PRESENCE_MEMBER_ID,
    area: "edit",
    updatedAt: now,
  });
  current = freezePresence(next);
  emit();
  return current;
}

/** Remove the AI presence immediately when the document/editor tears down. */
export function clearAiPresence(): void {
  if (current === null) {
    return;
  }
  current = null;
  emit();
}

/** Convert a beat triple or numeric beat into its number form. */
export function beatNumberOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((part) => typeof part === "number" && Number.isFinite(part)) &&
    value[2] !== 0
  ) {
    return value[0] + value[1] / value[2];
  }
  return undefined;
}

/** Derive the visual target, working set, and action from one transaction diff. */
function presenceFromDiff(
  diff: TransactionDiffSummary | undefined,
  action: AiPresenceAction,
): AiPresencePatch {
  const changes = diff?.changes ?? [];
  const selectedNoteIds: string[] = [];
  const selectedEventIds: string[] = [];
  for (const change of changes) {
    if (!change.objectId) {
      continue;
    }
    if (change.kind === "note") {
      selectedNoteIds.push(change.objectId);
    } else if (change.kind === "event") {
      selectedEventIds.push(change.objectId);
    }
  }
  const session = getSelectionSession();
  let lineIndex = diff?.affectedLineIndices?.[0];
  if (lineIndex === undefined) {
    lineIndex = changes.find((change) => change.lineIndex !== undefined)?.lineIndex;
  }
  const lineId =
    lineIndex !== undefined ? session?.chart.judgeLineList?.[lineIndex]?.id : undefined;
  let beat = diff?.beatRange?.start;
  let positionX: number | undefined;
  const wantedNotes = new Set(selectedNoteIds);
  for (const line of session?.chart.judgeLineList ?? []) {
    for (const note of line.notes ?? []) {
      if (!note.id || !wantedNotes.has(note.id)) {
        continue;
      }
      if (typeof note.positionX === "number") {
        positionX = note.positionX;
      }
      if (beat === undefined) {
        beat = beatNumberOf(note.startTime);
      }
      break;
    }
    if (positionX !== undefined && beat !== undefined) {
      break;
    }
  }
  return {
    ...(beat !== undefined ? { beat, playheadBeat: beat } : {}),
    ...(lineId ? { lineId } : {}),
    ...(positionX !== undefined ? { positionX } : {}),
    selectedNoteIds: selectedNoteIds.length ? selectedNoteIds : undefined,
    selectedEventIds: selectedEventIds.length ? selectedEventIds : undefined,
    timeline: true,
    timelineArea: selectedEventIds.length && !selectedNoteIds.length ? "events" : "notes",
    action,
  };
}

/** Sum one transaction collection delta into a single change count. */
function collectionTotal(
  counts:
    { readonly inserted: number; readonly updated: number; readonly deleted: number } | undefined,
): number {
  return counts ? counts.inserted + counts.updated + counts.deleted : 0;
}

/** Turn one transaction diff into the ordered entity families it touched. */
export function buildPresenceChanges(
  diff: TransactionDiffSummary | undefined,
): readonly AiPresenceChange[] {
  if (!diff) {
    return Object.freeze([]);
  }
  const changes: AiPresenceChange[] = [];
  const push = (kind: AiPresenceChangeKind, count: number): void => {
    if (count > 0) {
      changes.push(Object.freeze({ kind, count }));
    }
  };
  push("line", collectionTotal(diff.lines));
  push("lineGroup", diff.lineGroupsChanged ? 1 : 0);
  push("note", collectionTotal(diff.notes));
  push("event", collectionTotal(diff.events));
  push("shaderEvent", collectionTotal(diff.shaderEvents));
  push("blockArea", collectionTotal(diff.blockAreas));
  push("marker", collectionTotal(diff.markers));
  push("metadata", diff.metadataFields.length);
  push("timing", diff.timingChanged ? 1 : 0);
  return Object.freeze(changes);
}

/** Publish a pending plan/transaction preview as the AI's current working set. */
export function recordAiPresencePreview(
  diff: TransactionDiffSummary | undefined,
  options: { label?: string; status?: string; affectedObjectIds?: readonly string[] } = {},
): void {
  const action: AiPresenceAction = Object.freeze({
    kind: "preview",
    status: options.status ?? "previewed",
    ...(options.label ? { label: options.label } : {}),
    affectedObjectIds: Object.freeze([...(options.affectedObjectIds ?? [])]),
    changes: buildPresenceChanges(diff),
    at: Date.now(),
  });
  updateAiPresence(presenceFromDiff(diff, action));
}

/** Publish one committed/rejected AI transaction record as the last action. */
export function recordAiPresenceTransaction(record: CodeCellTransactionRecord): void {
  const action: AiPresenceAction = Object.freeze({
    kind: "edit",
    status: record.status,
    ...(record.label ? { label: record.label } : {}),
    affectedObjectIds: Object.freeze([...record.affectedObjectIds]),
    changes: buildPresenceChanges(record.diff),
    at: Date.now(),
  });
  const patch = presenceFromDiff(record.diff, action);
  if (patch.beat === undefined) {
    // A metadata-only edit still records what happened even when it has no
    // chart location to point at.
    updateAiPresence({ action, phase: current?.phase ?? "working" });
    return;
  }
  updateAiPresence(patch);
}

/** Move the AI's probe head when it requests an offscreen frame at a beat. */
export function recordAiPresenceFrame(request: { readonly beat?: unknown }): void {
  const beat = beatNumberOf(request.beat);
  if (beat === undefined) {
    return;
  }
  updateAiPresence({ beat, playheadBeat: beat, timelineArea: "notes" });
}

/** Mark the start of one AI run; the cursor keeps pointing at the last target. */
export function recordAiPresenceRunStart(run: CodeCellActiveRun): void {
  updateAiPresence({
    phase: "working",
    runId: run.id,
    action: undefined,
    selectedNoteIds: undefined,
    selectedEventIds: undefined,
  });
}

/** Mark the end of one AI run; the presence fades on its normal TTL. */
export function recordAiPresenceRunFinish(result: CodeCellResult): void {
  updateAiPresence({
    phase: result.ok ? "done" : "failed",
    ...(result.ok ? { runId: undefined } : {}),
  });
}

/** Feed one runtime event into the presence state (used by the installer and tests). */
export function handleAiPresenceRuntimeEvent(event: CodeCellRuntimeEvent): void {
  switch (event.type) {
    case "start":
      recordAiPresenceRunStart(event.run);
      break;
    case "transaction":
      recordAiPresenceTransaction(event.record);
      break;
    case "finish":
      recordAiPresenceRunFinish(event.result);
      break;
    default:
      break;
  }
}

let runtimeRecorderInstalled = false;

/**
 * Subscribe the presence store to Code Cell runtime events.
 *
 * The app bootstrap installs this once. The disposer removes the subscription
 * and allows a later test or hot-reload instance to install it again.
 */
export function installAiPresenceRuntimeRecorder(): () => void {
  if (runtimeRecorderInstalled) {
    return () => {};
  }
  runtimeRecorderInstalled = true;
  const stop = subscribeCodeCellRuntimeEvents(handleAiPresenceRuntimeEvent);
  // A room is a human-only surface; drop any leftover AI cursor as soon as the
  // local editor joins one, so the overlay never implies the AI is a member.
  const stopRoomWatch = collaborationActive.subscribe(() => {
    if (collaborationActive.get()) {
      clearAiPresence();
    }
  });
  return () => {
    stop();
    stopRoomWatch();
    runtimeRecorderInstalled = false;
  };
}

/** Clear the module state between isolated tests. */
export function resetAiPresenceForTests(): void {
  current = null;
  visible = true;
  focusSequence = 0;
  runtimeRecorderInstalled = false;
  emit();
}
