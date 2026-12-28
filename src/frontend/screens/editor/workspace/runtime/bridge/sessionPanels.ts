/**
 * Refreshes the inspector panes after a session change, routing each pane to its
 * own renderer. Pane internals stay with the inspector; this module owns only
 * which pane refreshes.
 */
import { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { Beat } from "../../../../../../core/global/chart/timing/beat.ts";

import { renderProperties } from "../../../inspector/notes/noteInspector.ts";
import { renderEventInspector } from "../../../inspector/events/eventInspector.ts";
import type { EditorUiState } from "../composition/editorUiState.ts";

import type { Timeline } from "../../timeline/surface/timeline.ts";
import type { LayerButtons } from "../../timeline/layers/layerButtons.ts";
import type { MultiEditPanel } from "../../../inspector/multiEdit/multiEdit.ts";
import type { MultiLinePanel } from "../../../inspector/multiLine/MultiLinePanel.tsx";

import { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { NoteHitSoundOptions } from "../../../inspector/notes/model.ts";
import { selectionGestureActive } from "./selectionGestureGate.ts";

/** Feature handles the session publication refreshes. */
export interface SessionPanelOptions {
  ui: EditorUiState;
  timeline: Pick<Timeline, "setPreview" | "changed" | "rectangleSelection" | "sweepSelection"> & {
    gestures: Pick<Timeline["gestures"], "eventPlacementType">;
  };
  layerButtons: Pick<LayerButtons, "render">;
  multiEdit: Pick<MultiEditPanel, "sync">;
  multiLinePanel: Pick<MultiLinePanel, "render">;
  currentBeat(): number;
  reportError(error: unknown): void;
  notify(message: string, level?: string, duration?: number): void;
  nudgeBeatInput(value: Beat, direction: number): Beat | null;
  hitSoundOptions: NoteHitSoundOptions;
}
/** Refresh only the relevant panel contents, leaving routing to its own module. */
export function createSessionPanels(runtime: SessionPanelOptions) {
  /** Replans the batch preview unless a sweep or marquee still owns the selection. */
  const syncMultiEdit = (): void => {
    if (selectionGestureActive(runtime.timeline)) {
      return;
    }
    runtime.multiEdit.sync();
  };
  /** Refresh inspector-owned values after a selection-only session change. */
  const refreshSelection = (
    session: EditorSession,
    currentTempo: TempoMap,
    activePane: string,
  ): void => {
    if (activePane === "multi") {
      syncMultiEdit();
    }
    renderProperties(
      session,
      runtime.ui.notes,
      currentTempo,
      runtime.reportError,
      runtime.nudgeBeatInput,
      false,
      runtime.hitSoundOptions,
    );
    renderEventInspector(
      session,
      currentTempo,
      runtime.currentBeat,
      runtime.reportError,
      runtime.notify,
      runtime.nudgeBeatInput,
      runtime.timeline,
      runtime.ui.events,
    );
    if (session.eventSelection.size) {
      const firstEventKey = session.eventSelection.values().next().value ?? "";
      runtime.timeline.gestures.eventPlacementType = firstEventKey.split(":")[0];
    }
  };
  return {
    /** Refreshes the active pane plus the note and event inspectors. */
    refresh(session: EditorSession, currentTempo: TempoMap, activePane: string): void {
      runtime.layerButtons.render();
      if (activePane === "multi") {
        syncMultiEdit();
      }
      if (activePane === "multi-line") {
        runtime.multiLinePanel.render();
      }
      renderProperties(
        session,
        runtime.ui.notes,
        currentTempo,
        runtime.reportError,
        runtime.nudgeBeatInput,
        false,
        runtime.hitSoundOptions,
      );
      renderEventInspector(
        session,
        currentTempo,
        runtime.currentBeat,
        runtime.reportError,
        runtime.notify,
        runtime.nudgeBeatInput,
        runtime.timeline,
        runtime.ui.events,
      );
      if (session.eventSelection.size) {
        const firstEventKey = session.eventSelection.values().next().value ?? "";
        runtime.timeline.gestures.eventPlacementType = firstEventKey.split(":")[0];
      }
    },
    refreshSelection,
  };
}
