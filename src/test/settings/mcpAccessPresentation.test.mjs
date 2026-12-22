/** The simplified MCP onboarding card and the renamed built-in theme labels. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const mcp = read("frontend/screens/settings/McpAccessControl.tsx");
const mcpSettings = read("core/settings/features/mcp.ts");
const zh = read("i18n/messages/zh/settings.ts");
const en = read("i18n/messages/en/settings.ts");
const dark = JSON.parse(read("assets/themes/dark/package.json"));
const rpe = JSON.parse(read("assets/themes/rpe-classic/package.json"));

test("the MCP onboarding card keeps only the single config copy action", () => {
  assert.match(mcp, /data-action="mcp-config-copy"/u);
  assert.match(mcp, /t\("settings\.mcp\.copyMcpConfig"\)/u);
  assert.ok(!mcp.includes("mcp-access-header"));
  assert.ok(!mcp.includes("mcp-access-origin"));
  for (const removed of [
    "prompt-copy",
    "prompt-edit",
    "mcp-config-json",
    "mcp-config-preview",
    "mcp-advanced",
    "mcp-access-permissions",
    "settings.mcp.copyPrompt",
    "settings.mcp.promptEdit",
    "settings.mcp.aiPrompt",
    "settings.mcp.openEditingPermissions",
  ]) {
    assert.ok(!mcp.includes(removed), `${removed} should not render in the MCP panel`);
  }
  assert.match(zh, /"settings\.mcp\.copyMcpConfig": "复制 MCP 配置"/u);
  assert.match(en, /"settings\.mcp\.copyMcpConfig": "Copy MCP config"/u);
  assert.match(zh, /这里的本地接口是给外部 AI Agent（如 Claude Code、Codex 等）调用的/u);
  assert.match(zh, /接入外部 AI Agent（2 步上手）/u);
  assert.match(en, /Connect an external AI Agent \(2 steps\)/u);
});

test("high-risk AI capability rows are no longer registered as settings", () => {
  assert.ok(!mcpSettings.includes("MCP_ALLOW_LINE_DELETION_KEY"));
  assert.ok(!mcpSettings.includes("MCP_ALLOW_ASSET_MUTATION_KEY"));
  assert.ok(!mcpSettings.includes("mcp-allow-line-deletion"));
  assert.ok(!mcpSettings.includes("mcp-allow-asset-mutation"));
});

test("the Chinese built-in theme names use the requested labels", () => {
  assert.equal(dark.name.zh, "经典");
  assert.equal(rpe.name.zh, "RPE 经典");
  assert.equal(rpe.name.en, "RPE Classic");
});
