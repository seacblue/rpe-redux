/**
 * Shared submit-time validation feedback: flashes invalid controls and explains
 * the first problem in the action's danger tooltip.
 */
import { t } from "../../i18n/index.ts";
import { setTransientTooltip } from "./TooltipHost.tsx";

/** One invalid control and the user-facing reason it needs attention. */
export interface ValidationIssue {
  control: Element | null;
  message: string;
}

interface FlashState {
  timer: number;
}

const flashStates = new WeakMap<Element, FlashState>();

/** Requests one replayable red flash on a field without leaving it red. */
export function flashValidationControl(control: Element | null): void {
  if (typeof HTMLElement === "undefined" || !(control instanceof HTMLElement)) {
    return;
  }
  const previous = flashStates.get(control);
  if (previous) {
    window.clearTimeout(previous.timer);
  }
  control.removeAttribute("data-validation-flash");
  // Reading layout restarts the CSS animation when the action is clicked again.
  void control.offsetWidth;
  control.setAttribute("data-validation-flash", "true");
  const timer = window.setTimeout(() => {
    control.removeAttribute("data-validation-flash");
    flashStates.delete(control);
  }, 560);
  flashStates.set(control, { timer });
}

/**
 * Reports invalid form controls beside their submit action.
 *
 * Returns true when at least one issue was reported. Callers should stop the
 * submit path in that case; all supplied fields flash, while the tooltip names
 * the first problem and how many additional fields still need attention.
 */
export function reportValidationIssues(
  anchor: HTMLElement | null,
  issues: readonly ValidationIssue[],
): boolean {
  const reported = issues.filter((issue) => issue.message.trim().length > 0);
  if (reported.length === 0) {
    return false;
  }
  for (const issue of reported) {
    flashValidationControl(issue.control);
  }
  if (
    typeof HTMLElement !== "undefined" &&
    anchor instanceof HTMLElement &&
    !reported.some((issue) => issue.control instanceof HTMLElement)
  ) {
    flashValidationControl(anchor);
  }
  const first = reported[0];
  const description =
    reported.length === 1
      ? first.message
      : t("design.validation.more", {
          message: first.message,
          count: reported.length - 1,
        });
  if (typeof HTMLElement !== "undefined" && anchor instanceof HTMLElement) {
    const showTooltip = () => {
      setTransientTooltip({
        anchor,
        placement: "below",
        tone: "danger",
        title: t("design.validation.title"),
        description,
      });
    };
    // Blur-time validation runs before the document focusout listener that
    // dismisses hover/focus tips. Defer so the report survives that same event.
    window.setTimeout(showTooltip, 0);
  }
  return true;
}
