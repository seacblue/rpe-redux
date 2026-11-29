/**
 * Mounts the single host for design-system popups.
 *
 * Controls request a popup through `controlActions`; this component chooses the
 * reusable panel and portals it above clipped surfaces, while honouring an
 * explicit boundary supplied by the owning surface. It does not own control
 * values or decide which product field opened the popup.
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  closeControlPopup,
  getPopup,
  popupAnchorVisible,
  repositionControlPopup,
  subscribePopup,
} from "./controlActions.ts";
import { trackFloatingAnchor } from "../patterns/floatingAnchor.ts";
import { useHoldFloatingSurface } from "../patterns/floatingSurface.ts";
import { useAppRootHost, useFloatingHost } from "../patterns/portalHost.tsx";
import { SelectPopup } from "./SelectPopup.tsx";
import { ColorPopup } from "./ColorPopup.tsx";
import { StepperPopup } from "./StepperPopup.tsx";
import { installControls } from "./enhance.ts";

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
  const attached = Boolean(popup && popupAnchorVisible(popup.element));
  useHoldFloatingSurface(attached);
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
  if (!popup || !attached) {
    return null;
  }
  // Keyed by the open sequence so a second open of the same control starts with
  // fresh panel state.
  const panel =
    popup.kind === "select" ? (
      <SelectPopup key={popup.seq} state={popup} />
    ) : popup.kind === "color" ? (
      <ColorPopup key={popup.seq} state={popup} />
    ) : (
      <StepperPopup key={popup.seq} state={popup} />
    );
  // Keep ordinary popups in the app root. Surfaces such as the embedded script
  // editor can opt into a clipping boundary so a zoomed control cannot paint
  // over its surrounding rail.
  const host =
    (popup.kind === "select"
      ? (popup.anchor.modal?.element ?? popup.anchor.boundary?.element)
      : null) ??
    floatingHost ??
    appRoot ??
    popup.element.ownerDocument.body;
  return createPortal(panel, host);
}
