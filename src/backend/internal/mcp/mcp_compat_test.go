package mcp

import (
	"encoding/json"
	"testing"
	"time"
)

// TestToolGroupChangeNotifiesSubscribers checks the server-side signal used by
// HTTP SSE and, after transport synthesis, by stdio clients.
func TestToolGroupChangeNotifiesSubscribers(t *testing.T) {
	server := NewServer(t.TempDir())
	sessionID := "tools-list-changed-test"
	server.ensureMCPSession(sessionID)
	notifications, unsubscribe := server.subscribeMCPNotifications(sessionID)
	defer unsubscribe()
	if notifications == nil {
		t.Fatal("expected an MCP notification subscriber")
	}
	if !server.setMCPToolGroup(sessionID, "inspect", true) {
		t.Fatal("could not enable the inspect group")
	}
	select {
	case payload := <-notifications:
		var message map[string]any
		if err := json.Unmarshal(payload, &message); err != nil {
			t.Fatalf("notification is not JSON: %v", err)
		}
		if message["method"] != "notifications/tools/list_changed" {
			t.Fatalf("notification method = %v", message["method"])
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for tools/list_changed notification")
	}
}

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

// TestStdioRecognizesToolGroupMutation keeps the stdio notification bridge in
// sync with the redux_tools protocol contract.
func TestStdioRecognizesToolGroupMutation(t *testing.T) {
	line := []byte(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"redux_tools","arguments":{"action":"enable","group":"inspect"}}}`)
	if !isMCPToolsGroupMutation(line) {
		t.Fatal("enable request must be recognized as a tools group mutation")
	}
	if !mcpResponseSucceeded([]byte(`{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{}"}],"isError":false}}`)) {
		t.Fatal("successful response must emit list_changed")
	}
	if mcpResponseSucceeded([]byte(`{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{}"}],"isError":true}}`)) {
		t.Fatal("failed tool result must not emit list_changed")
	}
}
