/**
 * Transient stage-transform session and zero-allocation live drag draft.
 *
 * UI chrome subscribes to `noiseTransformSession` for mode/target/drag-state
 * transitions, while high-frequency pointer updates mutate a single reusable
 * draft object and notify only `subscribeNoiseTransformDraft` listeners so
 * dragging triggers zero React re-renders.
 */
import type { BlockArea, BlockAreaPoint } from "../../global/chart/noise/blockArea.ts";
import { beatCopy, type Beat } from "../../global/chart/timing/beat.ts";
import { createValue, type ValueCell } from "../../state/values.ts";
import { blockAreaSelectionKey, selectBlockArea } from "./blockAreaSelection.ts";
import {
  computeNoiseTransformCornersInto,
  type NoiseTransformHandle,
  type NoiseTransformPose,
} from "./noiseTransformMath.ts";

/** How a completed stage drag writes back into the area's event tracks. */
export type NoiseTransformCommitMode = "current" | "keyframe";

/** Reusable mutable draft updated in place during an active pointer drag. */
export interface NoiseTransformDraft {
  active: boolean;
  areaKey: string;
  areaIndex: number;
  beat: Beat;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  baseWidth: number;
  baseHeight: number;
  anchorOffsetX: number;
  anchorOffsetY: number;
  handle: NoiseTransformHandle | null;
  readonly corners: [BlockAreaPoint, BlockAreaPoint, BlockAreaPoint, BlockAreaPoint];
}

/** Immutable snapshot returned when a drag finishes cleanly. */
export interface NoiseTransformDraftSnapshot {
  readonly areaKey: string;
  readonly areaIndex: number;
  readonly beat: Beat;
  readonly pose: NoiseTransformPose;
  readonly originPose: NoiseTransformPose;
  readonly handle: NoiseTransformHandle | null;
  readonly commitMode: NoiseTransformCommitMode;
  readonly corners: readonly [BlockAreaPoint, BlockAreaPoint, BlockAreaPoint, BlockAreaPoint];
}

/** Observable state driving stage-transform chrome without per-frame churn. */
export interface NoiseTransformSessionState {
  readonly active: boolean;
  readonly areaKey: string | null;
  readonly commitMode: NoiseTransformCommitMode;
  readonly dragging: boolean;
  readonly activeHandle: NoiseTransformHandle | null;
}

/** Parameters required to begin a stage-transform pointer drag. */
export interface BeginNoiseTransformDragInput {
  readonly areaKey: string;
  readonly areaIndex: number;
  readonly beat: Beat;
  readonly pose: NoiseTransformPose;
  readonly handle: NoiseTransformHandle;
  readonly rotationAspect: number;
}

const activeDraft: NoiseTransformDraft = {
  active: false,
  areaKey: "",
  areaIndex: -1,
  beat: [0, 0, 1],
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  baseWidth: 0,
  baseHeight: 0,
  anchorOffsetX: 0,
  anchorOffsetY: 0,
  handle: null,
  corners: [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ],
};

let originPoseSnapshot: NoiseTransformPose | null = null;
const draftListeners = new Set<() => void>();

/** Notify frame-level draft subscribers without touching `noiseTransformSession`. */
function notifyDraftListeners(): void {
  for (const listener of [...draftListeners]) {
    listener();
  }
}

/** Copy pose scalars into the reusable draft record. */
function writePoseToDraft(pose: NoiseTransformPose, rotationAspect: number): void {
  activeDraft.x = pose.x;
  activeDraft.y = pose.y;
  activeDraft.scaleX = pose.scaleX;
  activeDraft.scaleY = pose.scaleY;
  activeDraft.rotation = pose.rotation;
  activeDraft.baseWidth = pose.baseWidth;
  activeDraft.baseHeight = pose.baseHeight;
  activeDraft.anchorOffsetX = pose.anchorOffsetX;
  activeDraft.anchorOffsetY = pose.anchorOffsetY;
  computeNoiseTransformCornersInto(pose, rotationAspect, activeDraft.corners);
}

/** Clone the current draft pose into an immutable object. */
function clonePoseFromDraft(): NoiseTransformPose {
  return {
    x: activeDraft.x,
    y: activeDraft.y,
    scaleX: activeDraft.scaleX,
    scaleY: activeDraft.scaleY,
    rotation: activeDraft.rotation,
    baseWidth: activeDraft.baseWidth,
    baseHeight: activeDraft.baseHeight,
    anchorOffsetX: activeDraft.anchorOffsetX,
    anchorOffsetY: activeDraft.anchorOffsetY,
  };
}

/** Clear the active draft without notifying `noiseTransformSession`. */
function clearDraft(): boolean {
  if (!activeDraft.active) {
    return false;
  }
  activeDraft.active = false;
  activeDraft.handle = null;
  originPoseSnapshot = null;
  return true;
}

/** Observable UI state for the noise-area stage transform tool. */
export const noiseTransformSession: ValueCell<NoiseTransformSessionState> =
  createValue<NoiseTransformSessionState>({
    initial: {
      active: false,
      areaKey: null,
      commitMode: "current",
      dragging: false,
      activeHandle: null,
    },
  });

/** Open stage transform mode targeting `areaKey` and synchronize selection. */
export function openNoiseTransform(
  areaKey: string,
  options?: { readonly commitMode?: NoiseTransformCommitMode },
): void {
  const hadDraft = clearDraft();
  const previous = noiseTransformSession.get();
  noiseTransformSession.set({
    active: true,
    areaKey,
    commitMode: options?.commitMode ?? previous.commitMode,
    dragging: false,
    activeHandle: null,
  });
  selectBlockArea(areaKey);
  if (hadDraft) {
    notifyDraftListeners();
  }
}

/** Exit stage transform mode and discard any active transient drag draft. */
export function closeNoiseTransform(): void {
  const hadDraft = clearDraft();
  const previous = noiseTransformSession.get();
  noiseTransformSession.set({
    active: false,
    areaKey: null,
    commitMode: previous.commitMode,
    dragging: false,
    activeHandle: null,
  });
  if (hadDraft) {
    notifyDraftListeners();
  }
}

/** Retarget stage transform mode and selection to `areaKey`. */
export function setNoiseTransformTarget(areaKey: string): void {
  const hadDraft = clearDraft();
  noiseTransformSession.update({
    areaKey,
    dragging: false,
    activeHandle: null,
  });
  selectBlockArea(areaKey);
  if (hadDraft) {
    notifyDraftListeners();
  }
}

/** Switch the commit strategy used when pointer drags finish. */
export function setNoiseTransformCommitMode(mode: NoiseTransformCommitMode): void {
  noiseTransformSession.update({ commitMode: mode });
}

/** Read the reusable active drag draft, or `null` when no drag is in progress. */
export function getActiveNoiseTransformDraft(): Readonly<NoiseTransformDraft> | null {
  return activeDraft.active ? activeDraft : null;
}

/** Return true when `draft` currently overrides the rendered pose of `(area, index)`. */
export function matchesNoiseTransformDraft(
  draft: Readonly<NoiseTransformDraft> | null | undefined,
  area: BlockArea,
  index: number,
): boolean {
  return Boolean(draft && draft.active && draft.areaKey === blockAreaSelectionKey(area, index));
}

/** Initialize the reusable drag draft and enter the dragging session state. */
export function beginNoiseTransformDrag(
  init: BeginNoiseTransformDragInput,
): Readonly<NoiseTransformDraft> {
  activeDraft.active = true;
  activeDraft.areaKey = init.areaKey;
  activeDraft.areaIndex = init.areaIndex;
  activeDraft.beat[0] = init.beat[0];
  activeDraft.beat[1] = init.beat[1];
  activeDraft.beat[2] = init.beat[2];
  activeDraft.handle = init.handle;
  writePoseToDraft(init.pose, init.rotationAspect);
  originPoseSnapshot = clonePoseFromDraft();
  noiseTransformSession.update({
    areaKey: init.areaKey,
    dragging: true,
    activeHandle: init.handle,
  });
  notifyDraftListeners();
  return activeDraft;
}

/**
 * Update the active drag draft in place for one pointer frame.
 *
 * Never writes to `noiseTransformSession`, keeping React surfaces idle until
 * the drag ends or is cancelled.
 */
export function updateNoiseTransformDrag(
  pose: NoiseTransformPose,
  rotationAspect: number,
): Readonly<NoiseTransformDraft> | null {
  if (!activeDraft.active) {
    return null;
  }
  writePoseToDraft(pose, rotationAspect);
  notifyDraftListeners();
  return activeDraft;
}

/** Abort the active drag draft without committing any chart change. */
export function cancelNoiseTransformDrag(): boolean {
  if (!clearDraft()) {
    return false;
  }
  noiseTransformSession.update({
    dragging: false,
    activeHandle: null,
  });
  notifyDraftListeners();
  return true;
}

/** Complete the active drag draft and return an immutable snapshot for commit. */
export function endNoiseTransformDrag(): NoiseTransformDraftSnapshot | null {
  if (!activeDraft.active || !originPoseSnapshot) {
    return null;
  }
  const snapshot: NoiseTransformDraftSnapshot = {
    areaKey: activeDraft.areaKey,
    areaIndex: activeDraft.areaIndex,
    beat: beatCopy(activeDraft.beat),
    pose: clonePoseFromDraft(),
    originPose: originPoseSnapshot,
    handle: activeDraft.handle,
    commitMode: noiseTransformSession.get().commitMode,
    corners: [
      { x: activeDraft.corners[0].x, y: activeDraft.corners[0].y },
      { x: activeDraft.corners[1].x, y: activeDraft.corners[1].y },
      { x: activeDraft.corners[2].x, y: activeDraft.corners[2].y },
      { x: activeDraft.corners[3].x, y: activeDraft.corners[3].y },
    ],
  };
  clearDraft();
  noiseTransformSession.update({
    dragging: false,
    activeHandle: null,
  });
  notifyDraftListeners();
  return snapshot;
}

/** Subscribe to per-frame draft mutations during pointer drags. */
export function subscribeNoiseTransformDraft(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}
