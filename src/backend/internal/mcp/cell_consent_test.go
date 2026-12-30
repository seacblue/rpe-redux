// Verify that window consent gates MCP routing while retaining cleanup access.
package mcp

import (
	"errors"
	"net/http"
	"testing"
	"time"
)

// TestMCPRequestNeedsConsent pins the discovery and cleanup methods that remain
// reachable while a window reports MCP consent off.
func TestMCPRequestNeedsConsent(t *testing.T) {
	for _, method := range []string{"mcp.guide", "schema.get", "chart.schema", "proposal.reject"} {
		if mcpRequestNeedsConsent(map[string]any{"method": method}) {
			t.Errorf("%s must stay reachable without MCP consent", method)
		}
	}
	for _, method := range []string{
		"chart.apply", "chart.read", "proposal.create", "proposal.accept",
		"history.undoSelf", "preview.frame", "media.render",
	} {
		if !mcpRequestNeedsConsent(map[string]any{"method": method}) {
			t.Errorf("%s must require MCP consent", method)
		}
	}
}

// TestResolveBridgeHonorsWindowMcpConsent verifies consent-aware window routing:
// the active window wins when it allows MCP, a disabled active window is skipped
// for an enabled background window on consent-required calls, explicit disabled
// instance ids are refused, and cleanup calls can still reach them.
func TestResolveBridgeHonorsWindowMcpConsent(t *testing.T) {
	now := time.Now().UTC()
	server := NewServer(t.TempDir())
	server.bridges["focused-off"] = &bridgeConn{
		id:          "focused-off",
		focused:     true,
		connectedAt: now,
		mcpEnabled:  false,
	}
	server.bridges["background-on"] = &bridgeConn{
		id:          "background-on",
		focused:     false,
		connectedAt: now.Add(time.Second),
		mcpEnabled:  true,
	}
	server.activeInstanceID = "focused-off"

	conn, err := server.resolveBridgeLocked("", false)
	if err != nil || conn == nil || conn.id != "focused-off" {
		t.Fatalf("discovery route = %#v, %v; want focused-off", conn, err)
	}
	conn, err = server.resolveBridgeLocked("", true)
	if err != nil || conn == nil || conn.id != "background-on" {
		t.Fatalf("consent route = %#v, %v; want background-on", conn, err)
	}

	if _, err := server.resolveBridgeLocked("focused-off", true); err == nil {
		t.Fatal("explicit instance with MCP off must be refused for consent-required calls")
	} else {
		var forward *forwardError
		if !errors.As(err, &forward) || forward.code != "disabled" || forward.status != http.StatusForbidden {
			t.Fatalf("explicit disabled error = %v", err)
		}
	}
	conn, err = server.resolveBridgeLocked("focused-off", false)
	if err != nil || conn == nil || conn.id != "focused-off" {
		t.Fatalf("cleanup route = %#v, %v; want focused-off", conn, err)
	}

	server.bridges["focused-off"].mcpEnabled = true
	conn, err = server.resolveBridgeLocked("", true)
	if err != nil || conn == nil || conn.id != "focused-off" {
		t.Fatalf("consent route with enabled active window = %#v, %v; want focused-off", conn, err)
	}
	server.bridges["focused-off"].mcpEnabled = false

	server.bridges["background-on"].mcpEnabled = false
	if _, err := server.resolveBridgeLocked("", true); err == nil {
		t.Fatal("no enabled window must refuse consent-required calls")
	} else {
		var forward *forwardError
		if !errors.As(err, &forward) || forward.code != "unavailable" || forward.status != http.StatusServiceUnavailable {
			t.Fatalf("no enabled window error = %v", err)
		}
	}
}
