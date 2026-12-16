package mcp

import "testing"

// TestDefaultToolCatalogUsesDirectMcpTools guards the post-Code-Cell surface:
// the server exposes direct chart tools and never registers a cell runner.
func TestDefaultToolCatalogUsesDirectMcpTools(t *testing.T) {
	server := NewServer(t.TempDir())
	server.mcpMu.Lock()
	defer server.mcpMu.Unlock()

	required := []string{
		"redux_status",
		"redux_instances",
		"redux_guide",
		"redux_document_state",
		"redux_editor_context",
		"redux_chart_summary",
		"redux_chart_read",
		"redux_chart_validate",
		"redux_chart_apply",
		"preview_frame",
		"preview_frame_data",
		"media",
		"chart_inspect",
		"extension_scripts",
	}
	for _, name := range required {
		if _, ok := server.mcpTools[name]; !ok {
			t.Errorf("missing direct MCP tool %q", name)
		}
	}
	for _, removed := range []string{"codecell_run", "codecell_status", "codecell_instances", "codecell_guide"} {
		if _, ok := server.mcpTools[removed]; ok {
			t.Errorf("obsolete tool %q is still registered", removed)
		}
	}
	if _, ok := server.mcpTools["redux_chart_apply"].InputSchema["required"]; !ok {
		t.Error("redux_chart_apply schema must require request and expectedChartFingerprint")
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
