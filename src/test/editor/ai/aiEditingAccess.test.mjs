/**
 * AI editing permissions: first-enable seeding, guide filtering, field-level
 * transaction policy, settings convergence, mode/cancel synchronization, and
 * paired reset handling.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CODE_CELL_ACCESS_MODE_KEY,
  CODE_CELL_ALLOW_ASSET_MUTATION_KEY,
  CODE_CELL_ALLOW_LINE_DELETION_KEY,
  CODE_CELL_CUSTOM_PROMPT_KEY,
  CODE_EXECUTION_KEY,
  codeCellAccessMode,
  codeCellAllowAssetMutation,
  codeCellAllowLineDeletion,
} from "../../../core/codecell/enabled.ts";
import { codeCellRuntime } from "../../../core/codecell/runtime.ts";
import { filterAiGuide } from "../../../core/edit/codecell/aiGuide.ts";
import { aiTransactionIssues } from "../../../core/edit/aiEditingPolicy.ts";
import {
  AI_EDITING_INITIALIZED_KEY,
  aiEditingFeatureEnabledCount,
  aiEditingFeatureStates,
  seedAiEditingAccess,
} from "../../../core/settings/editingAiAccess.ts";
import {
  EDITING_FEATURE_AI_KEYS,
  EDITING_FEATURE_KEYS,
  EDITING_FEATURES,
} from "../../../core/settings/editingFeatureKeys.ts";
import { settingsRegistry } from "../../../core/settings/settings.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../../core/state/preferences.ts";
import { values } from "../../../core/state/values.ts";
import {
  resetSettingToDefault,
  settingShowsReset,
} from "../../../frontend/screens/settings/settingResetState.ts";

const S = PREFERENCE_SECTIONS.settings;

function settingsSection() {
  return readPreference(S, {});
}

function withSettings(settings, run) {
  const previous = settingsSection();
  writePreference(S, settings);
  try {
    return run();
  } finally {
    writePreference(S, previous);
  }
}

function allEnabled() {
  return Object.fromEntries(EDITING_FEATURES.map((feature) => [feature, true]));
}

test("the first code-cell enable copies human permissions and then stops following them", () => {
  withSettings(
    {
      "code-execution-enabled": true,
      [EDITING_FEATURE_KEYS.noteSpeed]: false,
      [EDITING_FEATURE_KEYS.fakeNotes]: true,
    },
    () => {
      assert.equal(seedAiEditingAccess(), true);
      const stored = settingsSection();
      assert.equal(stored[EDITING_FEATURE_AI_KEYS.noteSpeed], false);
      assert.equal(stored[EDITING_FEATURE_AI_KEYS.fakeNotes], true);
      assert.equal(stored[AI_EDITING_INITIALIZED_KEY], true);
      assert.equal(seedAiEditingAccess(), false);

      writePreference(S, {
        ...stored,
        [EDITING_FEATURE_KEYS.noteSpeed]: true,
      });
      assert.equal(seedAiEditingAccess(), false);
      assert.equal(aiEditingFeatureStates().noteSpeed, false);
    },
  );
});

test("the guide drops line and block passages for restricted features", () => {
  const guide = [
    "intro",
    "<!-- ai-block:noteSpeed -->",
    "speed block",
    "<!-- /ai-block:noteSpeed -->",
    "| speed | ... | <!-- ai-line:noteSpeed -->",
    "| size | ... | <!-- ai-line:noteSize -->",
    "<!-- ai-line:unknownFeature -->",
    "tail",
  ].join("\n");
  const states = allEnabled();
  states.noteSpeed = false;
  const filtered = filterAiGuide(guide, states);
  assert.equal(filtered, ["intro", "| size | ... |", "tail"].join("\n"));
});

test("mismatched closing block markers cannot prematurely unhide a restricted block", () => {
  const guide = [
    "before",
    "<!-- ai-block:noteSpeed -->",
    "hidden-1",
    "<!-- /ai-block:noteSize -->",
    "still-hidden-2",
    "<!-- /ai-block:noteSpeed -->",
    "after",
  ].join("\n");
  const states = allEnabled();
  states.noteSpeed = false;
  assert.equal(filterAiGuide(guide, states), ["before", "after"].join("\n"));
});

test("the transaction policy blocks gated note, line, and event writes", () => {
  withSettings(
    {
      "code-execution-enabled": true,
      [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
      [EDITING_FEATURE_AI_KEYS.noteVisibleTime]: false,
      [EDITING_FEATURE_AI_KEYS.eventLayers]: false,
      [EDITING_FEATURE_AI_KEYS.extendedEvents]: false,
      [EDITING_FEATURE_AI_KEYS.lineBpmFactor]: false,
    },
    () => {
      const issues = aiTransactionIssues(
        {
          lines: {
            update: [{ id: "line-1", patch: { bpmfactor: 2, Name: "Allowed" } }],
          },
          notes: {
            insert: [
              {
                lineId: "line-1",
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  speed: 2,
                  isFake: 1,
                },
              },
            ],
            update: [{ id: "note-1", patch: { visibleTime: 2 } }],
          },
          events: {
            insert: [
              {
                lineId: "line-1",
                eventType: "scaleXEvents",
                event: { startTime: [0, 0, 1], endTime: [0, 1, 1], start: 0, end: 1 },
              },
              {
                lineId: "line-1",
                eventType: "moveXEvents",
                layer: 2,
                event: { startTime: [0, 0, 1], endTime: [0, 1, 1], start: 0, end: 1 },
              },
            ],
          },
        },
        null,
      );
      const paths = issues.map((issue) => issue.path);
      assert.ok(paths.includes("lines.update[0].patch.bpmfactor"));
      assert.ok(paths.includes("notes.insert[0].note.speed"));
      assert.ok(paths.includes("notes.update[0].patch.visibleTime"));
      assert.ok(paths.includes("events.insert[0].eventType"));
      assert.ok(paths.includes("events.insert[1].layer"));
      assert.equal(
        paths.some((path) => path?.endsWith("isFake")),
        false,
      );
    },
  );
});

test("the transaction policy resolves an existing event's track by id", () => {
  withSettings(
    {
      "code-execution-enabled": true,
      [EDITING_FEATURE_AI_KEYS.eventLayers]: false,
      [EDITING_FEATURE_AI_KEYS.extendedEvents]: false,
    },
    () => {
      const chart = {
        judgeLineList: [
          {
            eventLayers: [{}, { moveXEvents: [{ id: "event-layer-1" }] }],
            extended: { scaleXEvents: [{ id: "event-extended" }] },
          },
        ],
      };
      const issues = aiTransactionIssues(
        {
          events: {
            update: [{ id: "event-layer-1", patch: { start: 10 } }],
            delete: ["event-extended"],
          },
        },
        chart,
      );
      assert.deepEqual(
        issues.map((issue) => issue.path),
        ["events.update[0].id", "events.delete[0]"],
      );
    },
  );
});

test("codeCell registers policy settings with safe defaults and guards", async () => {
  await import("../../../core/settings/features/codeCell.ts");
  const modeField = settingsRegistry.definition(CODE_CELL_ACCESS_MODE_KEY);
  const lineDeleteField = settingsRegistry.definition(CODE_CELL_ALLOW_LINE_DELETION_KEY);
  const assetMutationField = settingsRegistry.definition(CODE_CELL_ALLOW_ASSET_MUTATION_KEY);
  assert.ok(modeField);
  assert.equal(modeField.default, "write");
  assert.deepEqual(modeField.enabledWhen, { key: CODE_EXECUTION_KEY, equals: true });
  assert.ok(lineDeleteField);
  assert.equal(lineDeleteField.default, false);
  assert.ok(assetMutationField);
  assert.equal(assetMutationField.default, false);
  assert.equal(values.byId.has(CODE_CELL_CUSTOM_PROMPT_KEY), true);

  withSettings({}, () => {
    assert.equal(codeCellAccessMode(), "off");
    assert.equal(codeCellAllowLineDeletion(), false);
    assert.equal(codeCellAllowAssetMutation(), false);
  });
  withSettings({ [CODE_EXECUTION_KEY]: true }, () => {
    assert.equal(codeCellAccessMode(), "write");
    assert.equal(codeCellAllowLineDeletion(), false);
    assert.equal(codeCellAllowAssetMutation(), false);
  });
});

test("access mode syncs with the master toggle and cancels running cells on disable", async () => {
  const { installCodeCellAccessSync } = await import("../../../core/settings/features/codeCell.ts");
  installCodeCellAccessSync();
  const originalCancel = codeCellRuntime.cancel.bind(codeCellRuntime);
  let cancelCalls = 0;
  codeCellRuntime.cancel = () => {
    cancelCalls += 1;
    originalCancel();
  };
  try {
    withSettings({ [CODE_EXECUTION_KEY]: false, [CODE_CELL_ACCESS_MODE_KEY]: "write" }, () => {
      values.byId.setUser(CODE_EXECUTION_KEY, true);
      assert.equal(values.byId.get(CODE_CELL_ACCESS_MODE_KEY), "write");

      // Setting mode to "off" turns off the master switch and cancels running cells.
      values.byId.setUser(CODE_CELL_ACCESS_MODE_KEY, "off");
      assert.equal(values.byId.get(CODE_EXECUTION_KEY), false);
      assert.ok(cancelCalls >= 1);

      // Re-enabling master when mode was "off" restores write mode.
      values.byId.setUser(CODE_EXECUTION_KEY, true);
      assert.equal(values.byId.get(CODE_CELL_ACCESS_MODE_KEY), "write");

      // Disabling master directly cancels any active run.
      const beforeDisable = cancelCalls;
      values.byId.setUser(CODE_EXECUTION_KEY, false);
      assert.equal(cancelCalls, beforeDisable + 1);

      // Resetting code-cell-access-mode while master is off must never silently
      // re-enable code execution without the consent dialog.
      const modeField = settingsRegistry.definition(CODE_CELL_ACCESS_MODE_KEY);
      assert.ok(modeField);
      resetSettingToDefault(modeField);
      assert.equal(values.byId.get(CODE_EXECUTION_KEY), false);
      assert.equal(values.byId.get(CODE_CELL_ACCESS_MODE_KEY), "off");
    });
  } finally {
    codeCellRuntime.cancel = originalCancel;
  }
});

test("settingShowsReset and resetSettingToDefault handle paired AI editing toggles", async () => {
  await import("../../../core/settings/features/codeCell.ts");
  await import("../../../core/settings/features/editingFeatures.ts");
  const noteSpeedField = settingsRegistry.definition(EDITING_FEATURE_KEYS.noteSpeed);
  const modeField = settingsRegistry.definition(CODE_CELL_ACCESS_MODE_KEY);
  assert.ok(noteSpeedField);
  assert.ok(modeField);

  // When paired gate is inactive, a stale paired override does not show reset on a default field.
  assert.equal(
    settingShowsReset(noteSpeedField, true, { pairedActive: false, pairedCurrent: false }),
    false,
  );
  // When paired gate is active, modifying only the paired toggle DOES show reset.
  assert.equal(
    settingShowsReset(noteSpeedField, true, { pairedActive: true, pairedCurrent: false }),
    true,
  );
  // Disabled mode field with `hideResetWhenDisabled` omits reset while the row is disabled.
  assert.equal(settingShowsReset(modeField, "read", { disabled: true }), false);
  assert.equal(settingShowsReset(modeField, "read", { disabled: false }), true);

  withSettings(
    {
      [CODE_EXECUTION_KEY]: true,
      [EDITING_FEATURE_KEYS.noteSpeed]: false,
      [EDITING_FEATURE_AI_KEYS.noteSpeed]: false,
    },
    () => {
      assert.equal(aiEditingFeatureEnabledCount(), EDITING_FEATURES.length - 1);
      resetSettingToDefault(noteSpeedField);
      assert.equal(values.byId.get(EDITING_FEATURE_KEYS.noteSpeed), true);
      assert.equal(values.byId.get(EDITING_FEATURE_AI_KEYS.noteSpeed), true);
      assert.equal(aiEditingFeatureStates().noteSpeed, true);
      assert.equal(
        settingShowsReset(noteSpeedField, values.byId.get(EDITING_FEATURE_KEYS.noteSpeed), {
          pairedActive: true,
          pairedCurrent: values.byId.get(EDITING_FEATURE_AI_KEYS.noteSpeed),
        }),
        false,
      );
      assert.equal(aiEditingFeatureEnabledCount(), EDITING_FEATURES.length);
    },
  );
});

test("aiTransactionIssues enforces policy across shaderEvents, effects, blockAreas, markers, and workspaceShaders", () => {
  withSettings(
    {
      [CODE_EXECUTION_KEY]: true,
      [EDITING_FEATURE_AI_KEYS.extendedEvents]: false,
      [EDITING_FEATURE_AI_KEYS.bezier]: false,
      [EDITING_FEATURE_AI_KEYS.easingRange]: false,
    },
    () => {
      const issues = aiTransactionIssues(
        {
          shaderEvents: {
            insert: [
              {
                event: {
                  shader: "chromatic",
                  startTime: [0, 0, 1],
                  endTime: [2, 0, 1],
                  bezier: 1,
                },
              },
            ],
            update: [{ id: "sh-1", patch: { easingLeft: 0.2 } }],
            delete: ["sh-2"],
          },
          effects: {
            insert: [{ effect: { shader: "blur", easingRight: 0.8 } }],
          },
          blockAreas: {
            insert: [
              {
                area: {
                  bottomLeft: { x: -100, y: -100 },
                  topRight: { x: 100, y: 100 },
                  appearTime: [0, 0, 1],
                  disappearTime: [4, 0, 1],
                  moveXEvents: [
                    {
                      startTime: [0, 0, 1],
                      endTime: [2, 0, 1],
                      start: 0,
                      end: 100,
                      bezier: 1,
                    },
                  ],
                },
              },
            ],
          },
          markers: {
            insert: [{ marker: { beat: 2, name: "Drop" } }],
          },
          workspaceShaders: {
            register: [
              { id: "ai.pass", label: "AI", source: "void main() {}", position: "before-ui" },
            ],
            enable: ["ai.pass"],
          },
        },
        null,
      );
      const paths = issues.map((issue) => issue.path);
      assert.ok(paths.includes("shaderEvents.insert[0]"));
      assert.ok(paths.includes("shaderEvents.insert[0].event.bezier"));
      assert.ok(paths.includes("shaderEvents.update[0].patch.easingLeft"));
      assert.ok(paths.includes("shaderEvents.delete[0]"));
      assert.ok(paths.includes("effects.insert[0]"));
      assert.ok(paths.includes("effects.insert[0].effect.easingRight"));
      assert.ok(paths.includes("blockAreas.insert[0]"));
      assert.ok(paths.includes("blockAreas.insert[0].area.moveXEvents[0].bezier"));
      assert.ok(paths.includes("markers.insert[0]"));
      assert.ok(paths.includes("workspaceShaders.register"));
      assert.ok(paths.includes("workspaceShaders.enable"));
    },
  );

  // Even when all 17 editing features are enabled, workspaceShaders stay denied by default for AI.
  withSettings({ [CODE_EXECUTION_KEY]: true }, () => {
    const denied = aiTransactionIssues({ workspaceShaders: { disable: ["ext.pass"] } }, null);
    assert.deepEqual(
      denied.map((issue) => issue.path),
      ["workspaceShaders.disable"],
    );
    const allowed = aiTransactionIssues({ workspaceShaders: { disable: ["ext.pass"] } }, null, {
      allowWorkspaceShaders: true,
    });
    assert.deepEqual(allowed, []);
  });
});
