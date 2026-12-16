package mcp

import (
	"testing"
	"time"
)

// TestBridgeTracksChartTitle verifies that an AI caller can tell windows apart
// by both the file-backed chart name and the human META title.
func TestBridgeTracksChartTitle(t *testing.T) {
	server := NewServer(t.TempDir())
	conn := &bridgeConn{id: "window-1"}
	server.applyControlFrameLocked(conn, map[string]any{
		"chartName":   "98516655.json",
		"chartTitle":  "Antler",
		"hasDocument": true,
		"mcpEnabled":  true,
		"focused":     true,
	}, time.Now())
	snapshot := conn.snapshotLocked("")
	if snapshot.ChartName != "98516655.json" || snapshot.ChartTitle != "Antler" {
		t.Fatalf("snapshot names = %q / %q", snapshot.ChartName, snapshot.ChartTitle)
	}
}
