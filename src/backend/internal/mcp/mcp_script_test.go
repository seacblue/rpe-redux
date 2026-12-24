package mcp

import "testing"

// TestScriptToolUsesMountedScriptMethods keeps the public gateway aligned with
// the transport-neutral editor adapter instead of retired Extension aliases.
func TestScriptToolUsesMountedScriptMethods(t *testing.T) {
	cases := map[string]string{
		"list":     "scripts.list",
		"preview":  "scripts.preview",
		"run":      "scripts.run",
		"register": "scripts.registerTemporary",
		"clear":    "scripts.clearTemporary",
	}
	for action, want := range cases {
		if got := mcpScriptBridgeMethod(action); got != want {
			t.Errorf("action %q maps to %q, want %q", action, got, want)
		}
	}
	if got := mcpScriptBridgeMethod("unknown"); got != "" {
		t.Fatalf("unknown action maps to %q, want empty", got)
	}
}
