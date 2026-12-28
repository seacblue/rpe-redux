/** Provides one observable timeline for pointer-driven flow editing operations. */

export type FlowInteractionKind =
  "select" | "drag-start" | "drag-over" | "drop" | "cancel" | "insert" | "reorder" | "pan";

export type FlowInteractionSurface = "canvas" | "step" | "expression" | "editor";

export type FlowInteractionEvent = Readonly<{
  sequence: number;
  kind: FlowInteractionKind;
  surface: FlowInteractionSurface;
  source?: string;
  target?: string;
  pointerId?: number;
  timestamp: number;
}>;

export type FlowInteractionSnapshot = Readonly<{
  active: FlowInteractionEvent | null;
  last: FlowInteractionEvent | null;
  events: readonly FlowInteractionEvent[];
}>;

type Listener = () => void;
const MAX_EVENTS = 100;
let sequence = 0;
let snapshot: FlowInteractionSnapshot = Object.freeze({ active: null, last: null, events: [] });
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function update(event: FlowInteractionEvent, active: FlowInteractionEvent | null): void {
  const events = [...snapshot.events, event].slice(-MAX_EVENTS);
  snapshot = Object.freeze({ active, last: event, events });
  notify();
}

/** Publish one normalized operation to the shared flow interaction timeline. */
export function publishFlowInteraction(
  input: Omit<FlowInteractionEvent, "sequence" | "timestamp">,
): FlowInteractionEvent {
  const event: FlowInteractionEvent = Object.freeze({
    ...input,
    sequence: ++sequence,
    timestamp: Date.now(),
  });
  const active =
    event.kind === "drag-start" || event.kind === "drag-over"
      ? event
      : event.kind === "drop" ||
          event.kind === "cancel" ||
          event.kind === "insert" ||
          event.kind === "reorder"
        ? null
        : snapshot.active;
  update(event, active);
  return event;
}

/** Start observing the shared flow interaction timeline. */
export function subscribeFlowInteractions(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Return the latest bounded interaction timeline for diagnostics and top-level UI. */
export function getFlowInteractionSnapshot(): FlowInteractionSnapshot {
  return snapshot;
}

/** Reset the timeline in tests or when an editor surface is unmounted. */
export function resetFlowInteractions(): void {
  sequence = 0;
  snapshot = Object.freeze({ active: null, last: null, events: [] });
  notify();
}
