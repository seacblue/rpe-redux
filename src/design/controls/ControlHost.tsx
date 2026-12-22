/**
 * Mounts the single host for design-system popups.
 *
 * Controls request a popup through `controlActions`; this component chooses the
 * reusable panel and portals it above clipped surfaces, while honouring an
 * explicit boundary supplied by the owning surface. It does not own control
 * values or decide which product field opened the popup. A closing popup stays
 * mounted for one exit motion so dropdowns and pickers dismiss smoothly.
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  closeControlPopup,
  getPopup,
  getRetainedPopup,
  popupAnchorVisible,
  repositionControlPopup,
  subscribePopup,
  subscribeRetainedPopup,
} from "./controlActions.ts";
import { trackFloatingAnchor } from "../patterns/floatingAnchor.ts";
import { useHoldFloatingSurface } from "../patterns/floatingSurface.ts";
import { useAppRootHost, useFloatingHost } from "../patterns/portalHost.tsx";
import { usePresence } from "../patterns/usePresence.ts";
import { SelectPopup } from "./SelectPopup.tsx";
import { ColorPopup } from "./ColorPopup.tsx";
import { StepperPopup } from "./StepperPopup.tsx";
import { installControls } from "./enhance.ts";

/** Exit motion budget shared with `--design-dur-overlay` at normal speed. */
const POPUP_EXIT_MS = 180;

/**
 * Mounts whichever custom panel a control asked for.
 *
 * It is one host rather than a popup per control because a control's popup has
 * to escape its own subtree: panels live inside scrolling, clipped rails, and a
 * panel rendered in place would be cut off by the first `overflow: hidden`
 * ancestor. The anchor may provide a surface boundary when that clipping is
 * intentional; otherwise the popup remains viewport-bound. Only one can ever
 * be open, which is the behaviour a dropdown and a colour picker both want.
 */
export function ControlHost() {
  useEffect(() => installControls(), []);
  const appRoot = useAppRootHost();
  const floatingHost = useFloatingHost();
  const popup = useSyncExternalStore(subscribePopup, getPopup);
  const retainedPopup = useSyncExternalStore(subscribeRetainedPopup, getRetainedPopup);
  const attached = Boolean(popup && popupAnchorVisible(popup.element));
  const open = Boolean(popup && attached);
  const { mounted } = usePresence(open, POPUP_EXIT_MS);
  useHoldFloatingSurface(open);
  const anchorElement = popup?.element ?? null;
  useLayoutEffect(() => {
    if (!anchorElement) {
      return undefined;
    }
    // The shared floating loop re-measures the native control every frame, so a
    // panel closing, a row scrolling, or playback moving the control is the
    // same signal. The popup store survives a hidden anchor; `null` closes it.
    return trackFloatingAnchor(anchorElement, (box) => {
      if (!box) {
        closeControlPopup();
        return;
      }
      repositionControlPopup();
    });
  }, [anchorElement]);
  const displayed = popup ?? retainedPopup;
  if (!displayed || !mounted) {
    return null;
  }
  const motionState = open ? "open" : "closing";
  // Keyed by the open sequence so a second open of the same control starts with
  // fresh panel state.
  const panel =
    displayed.kind === "select" ? (
      <SelectPopup key={displayed.seq} state={displayed} motionState={motionState} />
    ) : displayed.kind === "color" ? (
      <ColorPopup key={displayed.seq} state={displayed} motionState={motionState} />
    ) : (
      <StepperPopup key={displayed.seq} state={displayed} motionState={motionState} />
    );
  // Keep ordinary popups in the app root. A modal is its own top layer, so
  // viewport-fixed panels portaled outside it paint underneath the dialog; the
  // select and colour panels therefore enter the dialog that owns their anchor
  // and place themselves against its client box. Surfaces such as the embedded
  // script editor can still opt a select into a clipping boundary so a zoomed
  // control cannot paint over its surrounding rail.
  const host =
    (displayed.kind === "select" || displayed.kind === "color"
      ? (displayed.anchor.modal?.element ??
        (displayed.kind === "select" ? displayed.anchor.boundary?.element : null))
      : null) ??
    floatingHost ??
    appRoot ??
    displayed.element.ownerDocument.body;
  return createPortal(panel, host);
}
