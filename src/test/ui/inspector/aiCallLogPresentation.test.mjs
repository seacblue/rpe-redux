/** Empty MCP call activity keeps the same full-height composition as review history. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const panelSource = read("frontend/screens/editor/inspector/ai/McpCallLogPanel.tsx");
const aiStyles = read("frontend/screens/editor/inspector/ai/aiSessions.less");

test("an empty MCP call log owns the panel height like review history", () => {
  assert.match(aiStyles, /\.redux-ai-activity \{[\s\S]*?flex: 1 1 auto;[\s\S]*?\n\}/u);
  assert.match(aiStyles, /\.redux-ai-calls \{[\s\S]*?flex: 1 1 auto;[\s\S]*?\n\}/u);
});

test("empty MCP call history omits its title and controls", () => {
  assert.match(panelSource, /const showChrome = calls\.length > 0 \|\| failed;/u);
  assert.match(panelSource, /\{showChrome && \([\s\S]*?className="redux-ai-calls-head"/u);
});
