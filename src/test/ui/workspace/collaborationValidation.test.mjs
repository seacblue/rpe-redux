/** Collaboration endpoint validation keeps errors on the field that owns them. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  isRoomCreateFormIncomplete,
  isRoomJoinFormIncomplete,
  validateRoomServerFields,
} from "../../../frontend/screens/editor/workspace/collaboration/collaborationValidation.ts";

test("an invalid port reports only the port field", () => {
  assert.deepEqual(
    validateRoomServerFields("wss://room.example.com:70000", "room.example.com", "70000"),
    [
      {
        field: "port",
        messageKey: "workspace.collaboration.validation.portInvalid",
      },
    ],
  );
});

test("an invalid host reports the address field even when a port is present", () => {
  assert.deepEqual(validateRoomServerFields("wss://bad host:47831", "bad host", "47831"), [
    {
      field: "address",
      messageKey: "workspace.collaboration.validation.serverInvalid",
    },
  ]);
});

test("create-room incomplete state follows the active host and password fields", () => {
  assert.equal(
    isRoomCreateFormIncomplete({
      desktop: false,
      serverUrl: "",
      hostMode: "tunnel",
      lanPort: "",
      password: "ABCDEFGH",
    }),
    true,
  );
  assert.equal(
    isRoomCreateFormIncomplete({
      desktop: false,
      serverUrl: "wss://room.example.com",
      hostMode: "tunnel",
      lanPort: "",
      password: "ABCDEFGH",
    }),
    false,
  );
  assert.equal(
    isRoomCreateFormIncomplete({
      desktop: true,
      serverUrl: "",
      hostMode: "lan",
      lanPort: "70000",
      password: "ABCDEFGH",
    }),
    true,
  );
});

test("join-room incomplete state follows the selected method", () => {
  assert.equal(
    isRoomJoinFormIncomplete({
      method: "link",
      link: "",
      serverUrl: "wss://room.example.com",
      password: "ABCD",
    }),
    true,
  );
  assert.equal(
    isRoomJoinFormIncomplete({
      method: "custom",
      link: "",
      serverUrl: "wss://room.example.com",
      password: "ABCD",
    }),
    false,
  );
});
