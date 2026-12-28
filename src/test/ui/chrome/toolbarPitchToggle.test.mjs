/** Verify the playback toolbar toggle shares the persisted pitch setting. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  preservePitchEnabled,
  togglePreservePitch,
} from "../../../frontend/chrome/transport/pitchPolicy.ts";
import { readEditorDisplaySettings } from "../../../frontend/screens/settings/editorDisplaySettings.ts";

test("pitch toggle starts enabled and writes the shared setting", () => {
  const initial = preservePitchEnabled();
  try {
    assert.equal(initial, true);
    assert.equal(readEditorDisplaySettings().pitchStrategy, "preserve");
    togglePreservePitch();
    assert.equal(preservePitchEnabled(), false);
    assert.equal(readEditorDisplaySettings().pitchStrategy, "resample");
    togglePreservePitch();
    assert.equal(preservePitchEnabled(), true);
    assert.equal(readEditorDisplaySettings().pitchStrategy, "preserve");
  } finally {
    if (preservePitchEnabled() !== initial) {
      togglePreservePitch();
    }
  }
});
