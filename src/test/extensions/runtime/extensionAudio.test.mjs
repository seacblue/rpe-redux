/** Verifies the Extension audio capability gate and host-owned cue limits. */
import assert from "node:assert/strict";
import test from "node:test";
import { createExtensionUiContext } from "../../../core/extensions/extensionUiContext.ts";
import { connectExtensionAudioHost } from "../../../core/extensions/extensionAudio.ts";

function manifest(capabilities) {
  return {
    id: "test.extension-audio",
    name: "Extension Audio",
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities,
  };
}

test("ui.playSound requires audio.play", () => {
  const context = createExtensionUiContext(
    manifest([]),
    undefined,
    new AbortController().signal,
    new Set(),
  );
  assert.throws(
    () => context.playSound({ cue: "boop" }),
    (error) => error?.code === "capabilityDenied" && error?.capability === "audio.play",
  );
});

test("ui.playSound forwards named cues and applies a per-package burst limit", () => {
  const requests = [];
  const disconnect = connectExtensionAudioHost({
    playSound(request) {
      requests.push(request);
    },
  });
  try {
    const context = createExtensionUiContext(
      manifest(["audio.play"]),
      undefined,
      new AbortController().signal,
      new Set(["audio.play"]),
    );
    for (let index = 0; index < 13; index += 1) {
      context.playSound({ cue: "boop", volume: 2 });
    }
    assert.equal(requests.length, 12);
    assert.deepEqual(requests[0], { cue: "boop", volume: 1 });
  } finally {
    disconnect();
  }
});
