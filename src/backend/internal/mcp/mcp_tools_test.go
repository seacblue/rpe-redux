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
}
