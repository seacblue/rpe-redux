/** Owns workspace-wide input routing before individual timeline surfaces see events. */
import type { ResourceScope } from "../../../../../../core/utils/resourceScope.ts";
import type { Timeline } from "../../timeline/surface/timeline.ts";
import type { WorkspaceSelectionManager } from "../../selection/workspaceSelectionManager.ts";
import type { SweepDrag } from "../../../../../../core/edit/timeline/types.ts";
import {
  dragPrekeyClaimsPress,
  dragPrekeyHeld,
  selectedHoldTarget,
} from "../../../../../../core/edit/timeline/dragPrekey.ts";
import { captureSelection } from "../../../../../../core/edit/selection/snapshot.ts";
import { timelineSweepEnabled } from "../../../../../../core/edit/timeline/selection.ts";
import { lockSweepArea, timelineSweepMode } from "../../timeline/selection/sweepSelection.ts";
import { matchesSelectionShortcut } from "../../timeline/selection/selectionShortcuts.ts";
import { SELECTION_SHORTCUT_IDS } from "../../../../../../core/edit/selection/control.ts";
import {
  finishCapturedSelectionGesture,
  isShiftLeftPointer,
  isShiftTimelineSelectionEndpoint,
} from "../../timeline/selection/selectionGestureCompletion.ts";
import { stageWheelAction } from "../../timeline/interaction/stageWheelOwnership.ts";
import { curvePreviewMode } from "../../../curveEvents/mode.ts";
import { samplingActive } from "../../../sampling/samplingSession.ts";
import { freeCameraState } from "../../stage/freeCamera/freeCamera.ts";

/** Capture a pointer without letting an already-cancelled browser pointer abort routing. */
function capturePointer(stage: HTMLElement, pointerId: number): void {
  if (!stage.isConnected || !Number.isFinite(pointerId)) {
    return;
  }
  try {
    stage.setPointerCapture?.(pointerId);
  } catch {
    // Window capture remains active and continues the gesture when the browser
    // has already released the native pointer (common after WebView focus changes).
  }
}

/** Release a pointer capture if the browser still considers it active. */
function releasePointer(stage: HTMLElement, pointerId: number): void {
  if (!stage.isConnected || !Number.isFinite(pointerId)) {
    return;
  }
  try {
    if (!stage.hasPointerCapture?.(pointerId)) {
      return;
    }
    stage.releasePointerCapture?.(pointerId);
  } catch {
    // The gesture is already complete; there is nothing left to route.
  }
}

/** Classify a timeline canvas even when a browser wrapper changes the target identity. */
function timelineArea(target: EventTarget | null, timeline: Timeline): "notes" | "events" | null {
  if (!(target instanceof Element)) {
    return null;
  }
  if (target === timeline.notesCanvas || target.closest?.("#notes") === timeline.notesCanvas) {
    return "notes";
  }
  if (target === timeline.eventsCanvas || target.closest?.("#events") === timeline.eventsCanvas) {
    return "events";
  }
  return null;
}

/**
 * Whether a target inside the stage already has its own wheel owner.
 *
 * A scroll container between the pointer target and the stage owns the
 * gesture, including sampling's floating editor body. Form controls keep their
 * native wheel behavior (text scrolling/number stepping) instead of seeking the
 * timeline.
 */
function ownsWheelGesture(target: Element, stage: HTMLElement, event: WheelEvent): boolean {
  if (
    target.closest("input, textarea, select, [contenteditable='true'], [role='slider']") !== null
  ) {
    return true;
  }
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
  for (let element = target as HTMLElement | null; element && element !== stage;) {
    const style = getComputedStyle(element);
    const overflow = horizontal ? style.overflowX : style.overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") {
      return true;
    }
    element = element.parentElement;
  }
  return false;
}

/** Attach the workspace input router to the window capture phase. */
export interface WorkspaceInputDispatcher {
  /** Install the workspace-level wheel command after runtime navigation is ready. */
  setWheelHandler(handler: ((event: WheelEvent) => void) | null): void;
  /** Install the workspace-level keyboard command after runtime shortcuts are ready. */
  setKeyHandler(handler: ((event: KeyboardEvent) => void) | null): void;
  /** Install the workspace-level context-menu command after shortcut bindings are ready. */
  setContextMenuHandler(handler: ((event: MouseEvent) => void) | null): void;
}

export function attachWorkspaceInputDispatcher(
  stage: HTMLElement,
  timeline: Timeline,
  workspaceSelection: WorkspaceSelectionManager,
  scope: ResourceScope,
): WorkspaceInputDispatcher {
  let wheelHandler: ((event: WheelEvent) => void) | null = null;
  let keyHandler: ((event: KeyboardEvent) => void) | null = null;
  let contextMenuHandler: ((event: MouseEvent) => void) | null = null;
  let consumedPointerId: number | null = null;
  scope.listen(
    window,
    "pointerdown",
    (event: PointerEvent) => {
      const area = timelineArea(event.target, timeline);
      const active = timeline.rectangleSelection() || timeline.sweepSelection();
      if (active) {
        if (!isShiftLeftPointer(event)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const finished = finishCapturedSelectionGesture(timeline, event);
        if (finished) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (!area) {
        return;
      }
      const session = timeline.getSession();
      const sourceCanvas = area === "notes" ? timeline.notesCanvas : timeline.eventsCanvas;
      const sourcePoint = timeline.viewport.point(event, sourceCanvas);
      const panelCount = timeline.viewport.panelCount(area);
      const multiLineActive = session.multiLineActive && session.multiLineMode === area;
      const sweepMode = timelineSweepEnabled({ multiLineActive, panelCount })
        ? timelineSweepMode(session, event, area)
        : null;
      const noteHit = area === "notes" ? timeline.hit(sourcePoint) : undefined;
      const eventHit =
        area === "events" ? timeline.gestures.eventInteraction.hit(sourcePoint) : undefined;
      const sourceHit = Boolean(noteHit ?? eventHit);
      const prekey = dragPrekeyHeld();
      const singleSelectedHold =
        area === "notes" && prekey && !timeline.gestures.pendingHold && session.focus === "notes"
          ? Boolean(selectedHoldTarget(session.selectedNoteEntries()))
          : false;
      const singleSelectedEvent =
        area === "events" &&
        prekey &&
        !timeline.gestures.eventInteraction.pending &&
        captureSelection(session).events.length === 1;
      const edgeGestureOwnsPress = dragPrekeyClaimsPress({
        area,
        button: event.button,
        ctrlKey: event.ctrlKey,
        prekey,
        holdHit: area === "notes" && noteHit?.item.type === 2,
        eventHit: Boolean(eventHit),
        singleSelectedHold,
        singleSelectedEvent,
      });
      if (
        sweepMode &&
        !edgeGestureOwnsPress &&
        !isShiftLeftPointer(event) &&
        (event.button === 2 ||
          (!sourceHit && !timeline.gestures.tool && !timeline.gestures.pendingHold))
      ) {
        const worldX =
          sourcePoint.x + timeline.viewport.multiLineViewportOffset(sourceCanvas.clientWidth, area);
        lockSweepArea(session, area);
        const drag: SweepDrag = {
          kind: "sweep",
          area,
          button: event.button,
          remove: sweepMode === "remove",
          pointerId: event.pointerId,
          start: sourcePoint,
          current: sourcePoint,
          startWorldX: worldX,
          currentWorldX: worldX,
          lastSweepPoint: sourcePoint,
          lastSweepWorldX: worldX,
          sweepPoints: [sourcePoint],
        };
        workspaceSelection.begin({ drag, canvas: sourceCanvas, area });
        consumedPointerId = event.pointerId;
        timeline.gestures.beginSelectionHistory(session);
        timeline.changed();
        capturePointer(stage, event.pointerId);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!isShiftTimelineSelectionEndpoint(event, timeline)) {
        return;
      }
      const remove = matchesSelectionShortcut(
        SELECTION_SHORTCUT_IDS.marqueeRemove,
        event,
        area,
        "timeline",
        event.target,
      );
      const marquee =
        isShiftTimelineSelectionEndpoint(event, timeline) ||
        matchesSelectionShortcut(
          SELECTION_SHORTCUT_IDS.marquee,
          event,
          area,
          "timeline",
          event.target,
        );
      if (!marquee && !remove) {
        return;
      }
      timeline.beginRectangleSelection(event, area, remove);
      consumedPointerId = event.pointerId;
      timeline.changed();
      capturePointer(stage, event.pointerId);
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  scope.listen(
    window,
    "pointermove",
    (event: PointerEvent) => {
      const active = timeline.rectangleSelection() || timeline.sweepSelection();
      if (!active) {
        return;
      }
      timeline.updateRectangle(event);
      timeline.updateSweep(event);
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  const finish = (event: PointerEvent) => {
    const active = timeline.rectangleSelection() || timeline.sweepSelection();
    if (!active) {
      if (consumedPointerId === event.pointerId) {
        consumedPointerId = null;
        releasePointer(stage, event.pointerId);
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    if (event.target !== stage && !timelineArea(event.target, timeline)) {
      return;
    }
    const finished = finishCapturedSelectionGesture(timeline, event);
    if (finished) {
      consumedPointerId = event.pointerId;
      releasePointer(stage, event.pointerId);
    }
    // The first pointerup intentionally leaves a rectangle awaiting the next
    // Shift pointerdown. It still belongs to the workspace and must not leak
    // into Timeline.up, which would otherwise clear the active gesture.
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  scope.listen(window, "pointerup", finish, true);
  scope.listen(window, "pointercancel", finish, true);
  scope.listen(
    window,
    "wheel",
    (event: WheelEvent) => {
      if (
        event.defaultPrevented ||
        !(event.target instanceof Element) ||
        event.target === timeline.notesCanvas ||
        event.target === timeline.eventsCanvas
      ) {
        return;
      }
      // Only the stage owns timeline wheel commands. Inspector panes, the
      // sidebar, the toolbar, dialogs, and settings are independent scroll
      // surfaces and must never seek the timeline behind them.
      if (!stage.contains(event.target)) {
        return;
      }
      // Camera and sampling surfaces own the stage gesture while visible. A
      // scrollable editor or form control inside the stage owns it locally.
      if (
        stageWheelAction({
          freeCamera: freeCameraState.get().active,
          curvePreview: curvePreviewMode.get(),
          sampling: samplingActive(),
          defaultPrevented: event.defaultPrevented,
        }) !== "timeline" ||
        ownsWheelGesture(event.target, stage, event)
      ) {
        return;
      }
      wheelHandler?.(event);
    },
    { passive: false },
  );
  scope.listen(window, "keydown", (event: KeyboardEvent) => keyHandler?.(event), true);
  scope.listen(window, "contextmenu", (event: MouseEvent) => contextMenuHandler?.(event), true);
  return {
    setWheelHandler(handler) {
      wheelHandler = handler;
    },
    setKeyHandler(handler) {
      keyHandler = handler;
    },
    setContextMenuHandler(handler) {
      contextMenuHandler = handler;
    },
  };
}
