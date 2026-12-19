/** Owns the shell-level portal host for controls that float above workspace content. */

import { useState } from "react";
import { PortalHostProvider } from "../patterns/portalHost.tsx";
import { ControlHost } from "./ControlHost.tsx";

/** Mount the control host outside isolated shell content so its stacking order is effective. */
export function ControlPopupLayer(): React.JSX.Element {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <PortalHostProvider floatingHost={host}>
      <div ref={setHost} className="redux-control-popup-host" />
      <ControlHost />
    </PortalHostProvider>
  );
}
