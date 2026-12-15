/**
 * AI presence labels describe the affected chart families in the active
 * language instead of echoing recipe names or protocol methods.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AI_PRESENCE_MEMBER_ID } from "../../../core/edit/codecell/presence.ts";
import { formatAiPresenceLabel } from "../../../frontend/screens/editor/workspace/aiPresence/aiPresenceLabel.ts";
import { getLanguage, setLanguage, t } from "../../../i18n/index.ts";

function presence(overrides = {}) {
  return {
    memberId: AI_PRESENCE_MEMBER_ID,
    area: "edit",
    updatedAt: 1,
    phase: "working",
    ...overrides,
  };
}

function withLanguage(language, run) {
  const previous = getLanguage();
  setLanguage(language);
  try {
    return run();
  } finally {
    setLanguage(previous);
  }
}

test("Chinese labels enumerate judge lines, notes, events, and metadata", () => {
  withLanguage("zh", () => {
    const preview = formatAiPresenceLabel(
      presence({
        action: {
          kind: "preview",
          status: "planned",
          label: "MCP add tap",
          affectedObjectIds: [],
          changes: [
            { kind: "line", count: 2 },
            { kind: "note", count: 3 },
            { kind: "event", count: 1 },
          ],
          at: 1,
        },
      }),
      t,
    );
    assert.equal(preview, "AI 正在预览 2 条判定线、3 个音符、1 条事件的改动");

    const committed = formatAiPresenceLabel(
      presence({
        phase: "done",
        action: {
          kind: "edit",
          status: "committed",
          affectedObjectIds: [],
          changes: [
            { kind: "metadata", count: 2 },
            { kind: "timing", count: 1 },
          ],
          at: 1,
        },
      }),
      t,
    );
    assert.equal(committed, "AI 刚修改了 谱面信息、BPM 时值");

    const rejected = formatAiPresenceLabel(
      presence({
        phase: "done",
        action: {
          kind: "edit",
          status: "rejected",
          affectedObjectIds: [],
          changes: [{ kind: "note", count: 1 }],
          at: 1,
        },
      }),
      t,
    );
    assert.equal(rejected, "AI 的改动被拒绝：1 个音符");

    assert.equal(formatAiPresenceLabel(presence({ phase: "failed" }), t), "AI 遇到错误");
    assert.equal(
      formatAiPresenceLabel(
        presence({
          action: {
            kind: "preview",
            status: "planned",
            affectedObjectIds: [],
            changes: [],
            at: 1,
          },
        }),
        t,
      ),
      "AI 正在准备改动",
    );
    assert.equal(formatAiPresenceLabel(presence({ phase: "done" }), t), "AI");
  });
});

test("English labels use the same change families", () => {
  withLanguage("en", () => {
    const label = formatAiPresenceLabel(
      presence({
        action: {
          kind: "preview",
          status: "planned",
          affectedObjectIds: [],
          changes: [
            { kind: "lineGroup", count: 1 },
            { kind: "marker", count: 2 },
          ],
          at: 1,
        },
      }),
      t,
    );
    assert.equal(label, "AI is previewing 1 line group(s), 2 marker(s) changes");
  });
});
