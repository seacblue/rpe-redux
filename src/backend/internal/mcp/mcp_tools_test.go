package mcp

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func toolNames(tools []MCPTool) []string {
	names := make([]string, 0, len(tools))
	for _, tool := range tools {
		names = append(names, tool.Name)
	}
	return names
}

// TestDefaultToolCatalogUsesDirectMcpTools guards the focused default surface:
// core chart tools are listed, optional toolsets stay discoverable through
// redux_tools, and obsolete Code Cell tools never return.
func TestDefaultToolCatalogUsesDirectMcpTools(t *testing.T) {
	server := NewServer(t.TempDir())
	core := []string{
		"redux_status",
		"redux_guide",
		"redux_tools",
		"redux_document_state",
		"redux_editor_context",
		"redux_chart_summary",
		"redux_chart_read",
		"redux_chart_validate",
		"redux_chart_apply",
		"redux_undo_ai",
		"redux_chart_propose",
		"redux_chart_transform",
		"redux_proposal_accept",
		"redux_proposal_reject",
	}
	visible := toolNames(server.mcpToolsForSession(""))
	if strings.Join(visible, ",") != strings.Join(core, ",") {
		t.Fatalf("default tools = %v, want %v", visible, core)
	}
	optional := []string{
		"preview_frame",
		"preview_frame_data",
		"media",
		"chart_inspect",
		"extension_scripts",
		"workbench_scripts_list",
		"workbench_script_get",
		"workbench_script_compile",
		"workbench_script_save",
		"workbench_script_preview",
	}
	for _, name := range optional {
		if _, ok := server.mcpTools[name]; !ok {
			t.Errorf("missing optional MCP tool %q", name)
		}
	}
	for _, removed := range []string{"redux_instances", "codecell_run", "codecell_status", "codecell_instances", "codecell_guide"} {
		if _, ok := server.mcpTools[removed]; ok {
			t.Errorf("obsolete tool %q is still registered", removed)
		}
	}

	sessionID := "tool-group-test"
	contextWithSession := context.WithValue(context.Background(), mcpSessionContextKey{}, sessionID)
	controlled, err := server.mcpToolTools(contextWithSession, map[string]any{"action": "enable", "group": "preview"})
	if err != nil || controlled == nil || controlled.IsError {
		t.Fatalf("enable preview group = %#v, %v", controlled, err)
	}
	afterEnable := toolNames(server.mcpToolsForSession(sessionID))
	for _, name := range []string{"redux_status", "preview_frame", "preview_frame_data", "media"} {
		if !strings.Contains(","+strings.Join(afterEnable, ",")+",", ","+name+",") {
			t.Errorf("session tool list is missing %q after enabling preview: %v", name, afterEnable)
		}
	}
	if strings.Contains(","+strings.Join(afterEnable, ",")+",", ",chart_inspect,") {
		t.Errorf("inspect group must stay hidden until enabled: %v", afterEnable)
	}
	disabled, err := server.mcpToolTools(contextWithSession, map[string]any{"action": "disable", "group": "preview"})
	if err != nil || disabled == nil || disabled.IsError {
		t.Fatalf("disable preview group = %#v, %v", disabled, err)
	}
	if got := toolNames(server.mcpToolsForSession(sessionID)); strings.Join(got, ",") != strings.Join(core, ",") {
		t.Fatalf("tools after disabling preview = %v, want core %v", got, core)
	}

	if _, ok := server.mcpTools["redux_chart_apply"].InputSchema["$defs"]; ok {
		t.Error("redux_chart_apply must not embed the full transaction schema in tools/list")
	}
	for _, name := range []string{"redux_chart_apply", "redux_chart_validate"} {
		encoded, _ := json.Marshal(server.mcpTools[name].InputSchema)
		if len(encoded) > 1500 {
			t.Errorf("%s input schema is %d bytes; keep tools/list lean", name, len(encoded))
		}
		if strings.Contains(string(encoded), "chartTransaction") {
			t.Errorf("%s input schema still embeds chartTransaction", name)
		}
	}
	readProperties := server.mcpTools["redux_chart_read"].InputSchema["properties"].(map[string]any)
	for _, filter := range []string{"fromBeat", "toBeat", "lineId", "lineIndex", "eventType", "layer", "noteType"} {
		if _, ok := readProperties[filter]; !ok {
			t.Errorf("redux_chart_read schema is missing filter %q", filter)
		}
	}
	collections := readProperties["collection"].(map[string]any)["enum"].([]string)
	hasTiming := false
	for _, collection := range collections {
		if collection == "timing" {
			hasTiming = true
		}
	}
	if !hasTiming {
		t.Error("redux_chart_read schema must include the timing collection")
	}
}
