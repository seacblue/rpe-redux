/** Window-level host for remote cursors; room controls live in the inspector. */
import "./register.ts";
import { AiPresenceOverlay } from "../aiPresence/AiPresenceOverlay.tsx";
import { RemoteCursors } from "./RemoteCursors.tsx";
import { RemotePlayheads } from "./RemotePlayheads.tsx";
import { RoomProgressDialog } from "./RoomProgressDialog.tsx";

/** Mounts the presence cursor, playhead, and setup layers. */
export function CollaborationHosts() {
  return (
    <>
      <RemoteCursors />
      <RemotePlayheads />
      <AiPresenceOverlay />
      <RoomProgressDialog />
    </>
  );
}
