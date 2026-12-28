/** Clickable collaboration invitation links. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRoomInviteLink,
  buildWebRoomInviteLink,
  buildRoomServerUrl,
  createRoomPassword,
  normalizeRoomServerUrl,
  parseRoomServerUrlParts,
  parseRoomInviteLink,
  parseWebRoomInviteUrl,
} from "../../../core/collaboration/invite.ts";

test("invite links round-trip the endpoint, room id, and password", () => {
  const invite = {
    serverUrl: "wss://example.trycloudflare.com",
    invite: "INVITE5678",
    roomId: "ROOM2345",
  };
  const link = buildRoomInviteLink(invite);
  assert.match(link, /^rperedux:\/\/join\?/);
  assert.match(link, /room=ROOM2345/);
  assert.deepEqual(parseRoomInviteLink(link), invite);
});

test("links from older builds still resolve by endpoint and password", () => {
  const link = "rperedux://join?server=wss%3A%2F%2Fexample.trycloudflare.com&invite=INVITE5678";
  assert.deepEqual(parseRoomInviteLink(link), {
    serverUrl: "wss://example.trycloudflare.com",
    invite: "INVITE5678",
  });
});

test("web invite URLs round-trip through the static app origin", () => {
  const invite = {
    serverUrl: "wss://example.trycloudflare.com",
    invite: "INVITE5678",
    roomId: "ROOM2345",
  };
  const link = buildWebRoomInviteLink(invite, "https://seacblue.github.io/rpe-redux/?old=1#top");
  assert.match(link, /^https:\/\/seacblue\.github\.io\/rpe-redux\/\?join=1&/);
  assert.equal(link.includes("old=1"), false);
  assert.equal(link.includes("#top"), false);
  assert.deepEqual(parseWebRoomInviteUrl(link), invite);
  assert.equal(parseWebRoomInviteUrl("https://seacblue.github.io/rpe-redux/"), null);
  assert.equal(
    parseWebRoomInviteUrl("https://seacblue.github.io/rpe-redux/?join=1&server=x"),
    null,
  );
});

test("generated room passwords are typeable and distinct", () => {
  const first = createRoomPassword();
  const second = createRoomPassword();
  assert.equal(first.length, 8);
  assert.match(first, /^[A-HJ-NP-Z2-9]+$/);
  assert.notEqual(first, second);
});

test("manual addresses normalize to ws or wss", () => {
  assert.equal(normalizeRoomServerUrl("192.168.1.10:47831"), "ws://192.168.1.10:47831");
  assert.equal(normalizeRoomServerUrl("localhost:47831"), "ws://localhost:47831");
  assert.equal(normalizeRoomServerUrl("room.example.com:47831"), "wss://room.example.com:47831");
  assert.equal(normalizeRoomServerUrl("http://example.com/rooms"), "ws://example.com/rooms");
  assert.equal(normalizeRoomServerUrl("https://example.com"), "wss://example.com");
  assert.equal(normalizeRoomServerUrl("wss://example.com/rooms"), "wss://example.com/rooms");
  assert.equal(
    normalizeRoomServerUrl("https://example.com/rooms#fragment"),
    "wss://example.com/rooms",
  );
  assert.equal(normalizeRoomServerUrl("ftp://example.com"), "");
  assert.equal(normalizeRoomServerUrl(""), "");
});

test("room server fields split and rebuild supported endpoints", () => {
  assert.deepEqual(parseRoomServerUrlParts("wss://room.example.com:47831/rooms"), {
    address: "room.example.com",
    port: "47831",
    protocol: "wss",
    path: "/rooms",
  });
  assert.equal(
    buildRoomServerUrl({
      address: "room.example.com",
      port: "47831",
      protocol: "wss",
      path: "/rooms",
    }),
    "wss://room.example.com:47831/rooms",
  );
  assert.deepEqual(parseRoomServerUrlParts("", "wss"), {
    address: "",
    port: "",
    protocol: "wss",
    path: "",
  });
  assert.equal(
    buildRoomServerUrl({ address: "2001:db8::1", port: "47831", protocol: "ws", path: "" }),
    "ws://[2001:db8::1]:47831",
  );
});

test("room server field parsing preserves an invalid port for validation", () => {
  assert.deepEqual(parseRoomServerUrlParts("wss://room.example.com:70000/rooms"), {
    address: "room.example.com",
    port: "70000",
    protocol: "wss",
    path: "/rooms",
  });
  assert.deepEqual(parseRoomServerUrlParts("[2001:db8::1]:99999/rooms"), {
    address: "2001:db8::1",
    port: "99999",
    protocol: "ws",
    path: "/rooms",
  });
});

test("invalid or incomplete invite links are rejected", () => {
  assert.equal(parseRoomInviteLink("https://example.com/join?room=x"), null);
  assert.equal(parseRoomInviteLink("rperedux://join?room=x&invite=y"), null);
  assert.equal(parseRoomInviteLink("rperedux://other?server=x&room=x&invite=y"), null);
});
