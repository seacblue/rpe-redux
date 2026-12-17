package mcp

import (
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

// TestDefaultToolCatalogUsesMinimalReadEditTools guards the minimal flat
// surface: guide, read (context + chart views), and edit (apply/undo/review).
// Removed tool names and aliases never return to tools/list.
func TestDefaultToolCatalogUsesMinimalReadEditTools(t *testing.T) {
	server := NewServer(t.TempDir())
	expected := []string{"redux_guide", "redux_read", "redux_edit", "redux_script"}
	visible := toolNames(server.mcpToolsForSession(""))
	if strings.Join(visible, ",") != strings.Join(expected, ",") {
		t.Fatalf("default tools = %v, want %v", visible, expected)
	}
	for _, removed := range []string{
		"redux_tools", "redux_status", "redux_document_state", "redux_editor_context",
		"redux_context", "redux_chart_summary", "redux_chart_read", "redux_chart_validate",
		"redux_chart_apply", "redux_undo_ai", "redux_chart_propose", "redux_proposal_accept",
		"redux_proposal_reject", "redux_proposal", "preview_frame", "preview_frame_data",
		"media", "chart_inspect", "extension_scripts",
	} {
		if _, ok := server.mcpTools[removed]; ok {
			t.Errorf("removed tool %q is still registered", removed)
		}
	}
	readProperties := server.mcpTools["redux_read"].InputSchema["properties"].(map[string]any)
	if got := readProperties["view"].(map[string]any)["enum"].([]string); strings.Join(got, ",") != "context,summary,page,inspect,frame" {
		t.Errorf("redux_read views = %v", got)
	}
	editProperties := server.mcpTools["redux_edit"].InputSchema["properties"].(map[string]any)
	if got := editProperties["action"].(map[string]any)["enum"].([]string); strings.Join(got, ",") != "apply,undo,accept,reject" {
		t.Errorf("redux_edit actions = %v", got)
	}
}
