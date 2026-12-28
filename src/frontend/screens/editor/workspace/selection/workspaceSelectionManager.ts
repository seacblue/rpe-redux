/** Owns workspace-level rectangle and sweep gestures independently of timeline canvases. */
import type {
  RectangleDrag,
  SweepDrag,
  TimelineArea,
} from "../../../../../core/edit/timeline/types.ts";

export interface WorkspaceSelectionState {
  readonly drag: RectangleDrag | SweepDrag;
  readonly canvas: HTMLCanvasElement;
  readonly area: TimelineArea;
}
export type WorkspaceRectangleSelection = Omit<WorkspaceSelectionState, "drag"> & {
  readonly drag: RectangleDrag;
};
export type WorkspaceSweepSelection = Omit<WorkspaceSelectionState, "drag"> & {
  readonly drag: SweepDrag;
};

/** Stores the one selection gesture currently owned by the editor workspace. */
export class WorkspaceSelectionManager {
  private active: WorkspaceSelectionState | null = null;

  /** Return the active rectangle, if the workspace currently owns one. */
  rectangle(): WorkspaceRectangleSelection | null {
    return this.active?.drag.kind === "rectangle"
      ? (this.active as WorkspaceRectangleSelection)
      : null;
  }

  /** Return the active sweep, if the workspace currently owns one. */
  sweep(): WorkspaceSweepSelection | null {
    return this.active?.drag.kind === "sweep" ? (this.active as WorkspaceSweepSelection) : null;
  }

  /** Start one workspace-owned selection gesture. */
  begin(state: WorkspaceSelectionState): void {
    this.active = state;
  }

  /** End the workspace-owned selection gesture. */
  clear(): void {
    this.active = null;
  }
}
