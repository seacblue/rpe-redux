/** Publishes the multi-line inspector snapshot for the host runtime. */
import { flushSync } from "react-dom";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import type { Timeline } from "../../workspace/timeline/surface/timeline.ts";
import type { MultiLinePanelState } from "./model.ts";

export type MultiLineTimeline = Pick<Timeline, "changed" | "cancelPlacement">;

interface MultiLinePanelOptions {
  state: MultiLinePanelState;
  render?: () => void;
  timeline?: MultiLineTimeline | null;
}

/** Binds the multi-line panel view to the editor session snapshot. */
export class MultiLinePanel {
  private readonly state: MultiLinePanelState;
  private readonly getSession: () => EditorSession;
  private readonly renderSession: () => void;
  private readonly timeline: MultiLineTimeline | null;
  private renderVersion = 0;
  private disposed = false;

  /** Creates a panel publisher with an optional timeline refresh callback. */
  constructor(getSession: () => EditorSession, options: MultiLinePanelOptions) {
    this.state = options.state;
    this.getSession = getSession;
    this.renderSession = options.render ?? (() => {});
    this.timeline = options.timeline ?? null;
  }

  /** Publishes a new snapshot revision for the current session. */
  render(): void {
    if (this.disposed) {
      return;
    }
    const session = this.getSession();
    if (!session) {
      return;
    }
    this.renderVersion += 1;
    this.state.set({
      revision: this.renderVersion,
      props: {
        session,
        timeline: this.timeline,
        renderSession: this.renderSession,
      },
    });
  }

  /** Clears the snapshot and rejects later renders. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    flushSync(() => this.state.set(null));
  }
}
