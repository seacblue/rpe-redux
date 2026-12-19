/**
 * Owns leaving and re-entering the workspace: the home view, the unsaved-document
 * decision, and the reset work that must precede it. Document persistence stays
 * in the document service.
 */
import { requestActionChoice } from "../../../../../overlays/modals/prompts.ts";
import { MODAL_PRIORITY } from "../../../../../overlays/modals/modalQueue.ts";
import { t } from "../../../../../../i18n/index.ts";
import {
  getEditorVisibility,
  setEditorVisibility,
} from "../../../../../../core/edit/state/visibility.ts";
import {
  collaborationPreparing,
  collaborationRoom,
  collaborationRoomDocument,
} from "../../../../../../core/collaboration/ui.ts";
import { TOOLBAR_REFRESH_EVENT } from "../../../../../../core/shell/shellEventNames.ts";
import { createLateBound } from "../../../../../../core/utils/lateBound.ts";
import { collaborationRoomExit } from "../../collaboration/roomExit.ts";
import { isSavedResult, planLeaveEditor } from "./leaveEditor.ts";

/** Editor services the home transition drives while leaving a document. */
export interface WorkspaceNavigationOptions {
  atHome(): boolean;
  hasDocument(): boolean;
  resetLineSwitcher(): void;
  setMuteCurrentLine(muted: boolean): void;
  setLineInfoVisible(visible: boolean): void;
  pausePlayback(): void;
  cancelTimelinePlacement(): void;
  refreshHome(): Promise<void>;
  invalidate(): void;
  hasUnsavedChanges(): boolean;
  save(): Promise<unknown>;
  closeDocument(): void;
  reportError(error: unknown): void;
}

/** Whether returning to the Project document store also releases the open document. */
interface LeaveProjectListOptions {
  releaseDocument: boolean;
}

/** Owns the editor-to-Project-list transition and its unsaved-document decision. */
export function createWorkspaceNavigation(options: WorkspaceNavigationOptions) {
  /** Shows or hides the home view and resets the editor chrome for it. */
  const setHome = (visible: boolean) => {
    setEditorVisibility({
      ...getEditorVisibility(),
      atHome: visible,
      hasDocument: options.hasDocument(),
      // The home screen has no open document to be unsaved.
      dirty: visible ? false : getEditorVisibility().dirty,
    });
    if (visible) {
      options.resetLineSwitcher();
      options.setMuteCurrentLine(false);
      options.setLineInfoVisible(false);
    }
    window.dispatchEvent(new Event(TOOLBAR_REFRESH_EVENT));
    if (visible) {
      options.pausePlayback();
      options.cancelTimelinePlacement();
      options.refreshHome().catch(options.reportError);
    }
    options.invalidate();
  };

  /** Guards against a second Project-list request while the confirmation is open. */
  let leaving = false;

  /**
   * Pauses the editor and returns to the Project document store after one confirmation.
   *
   * Every path asks first, even a saved document. The prompt gains Save and
   * Discard only when the document is dirty, and it names the room outcome when
   * returning would also close or leave a collaboration session. `releaseDocument`
   * closes the open chart once the answer leaves the editor; without it the chart
   * stays open behind the Project document store. Returns true when the Project document store is showing and
   * false when the user stayed.
   */
  const leaveProjectList = async ({
    releaseDocument,
  }: LeaveProjectListOptions): Promise<boolean> => {
    if (options.atHome()) {
      return true;
    }
    if (leaving) {
      return false;
    }
    leaving = true;
    try {
      options.pausePlayback();
      const plan = planLeaveEditor({
        hasDocument: options.hasDocument(),
        dirty: options.hasUnsavedChanges(),
        roomDocument: collaborationRoomDocument.get(),
        collaboration: collaborationRoom.get(),
        collaborationPreparing: collaborationPreparing.get(),
      });
      // A dismissed prompt answers "cancel": the editor stays where it is.
      const answer = await requestActionChoice({
        title: t(plan.titleKey),
        description: t(plan.descriptionKey),
        entries: plan.choices.map((choice) => ({
          value: choice.action,
          label: t(choice.labelKey),
          variant: choice.variant,
        })),
        cancelValue: "cancel",
        priority: MODAL_PRIORITY.closePrompt,
      });
      if (answer === "cancel") {
        return false;
      }
      try {
        if (answer === "save") {
          const result = await options.save();
          // A completed save is authoritative: leave even when a later dirty
          // flag lands while the save is settling. A refused save must not
          // discard the document, so it still keeps the editor open.
          if (!isSavedResult(result) && options.hasUnsavedChanges()) {
            throw new Error(t("editor.app.error.stillUnsaved"));
          }
        }
        if (answer === "discard" || releaseDocument) {
          options.closeDocument();
        }
        if (plan.room !== "none") {
          collaborationRoomExit.exit();
        }
        setHome(true);
        return true;
      } catch (failure) {
        options.reportError(failure);
        return false;
      }
    } finally {
      leaving = false;
    }
  };

  /** Shows the Project document store and leaves the chart open behind it. */
  const openProjectList = (): Promise<boolean> => leaveProjectList({ releaseDocument: false });

  /** Closes the chart and shows the Project document store through the same confirmation. */
  const closeProjectList = (): Promise<boolean> => leaveProjectList({ releaseDocument: true });

  /**
   * Leave for an address change without prompting when nothing blocks it.
   *
   * History navigation is not an explicit quit gesture, so a clean document
   * with no room hides the workspace directly. Dirty edits and room ownership
   * still use the one Project-list prompt, which can save, discard, or cancel.
   */
  const leaveForRoute = async (): Promise<boolean> => {
    if (options.atHome()) {
      return true;
    }
    const plan = planLeaveEditor({
      hasDocument: options.hasDocument(),
      dirty: options.hasUnsavedChanges(),
      roomDocument: collaborationRoomDocument.get(),
      collaboration: collaborationRoom.get(),
      collaborationPreparing: collaborationPreparing.get(),
    });
    if (!plan.dirty && plan.room === "none" && !plan.temporaryDocument) {
      setHome(true);
      return true;
    }
    return openProjectList();
  };

  return { setHome, openProjectList, closeProjectList, leaveForRoute };
}

// ------------------------------------------------------------ the Project document store trip

const navigationBinding = createLateBound<ReturnType<typeof createWorkspaceNavigation>>();

/**
 * Hands the mounted editor's home transition to the commands below and returns
 * that navigation handle alongside its disposer.
 */
export function bindWorkspaceNavigation(options: WorkspaceNavigationOptions): {
  navigation: ReturnType<typeof createWorkspaceNavigation>;
  dispose: () => void;
} {
  const navigation = createWorkspaceNavigation(options);
  return { navigation, dispose: navigationBinding.bind(navigation) };
}

/** The Project-list transition, as the Page menu, the rail and the editor's own lifecycle see it. */
export const navigation = Object.freeze({
  setHome: (visible: boolean): void => navigationBinding.value()?.setHome(visible),
  openProjectList: (): void => {
    void navigationBinding.value()?.openProjectList();
  },
  /** File → Return to Project list: one prompt, then the document is released. */
  closeProjectList: (): void => {
    void navigationBinding.value()?.closeProjectList();
  },
});
