package intake

import (
	"encoding/json"
	"os"
	"testing"
)

func TestSafeRelativePathMatchesHostLexicalRules(t *testing.T) {
	accepted := map[string]string{
		"chart.json":                    "chart.json",
		"extra/chart.json":              "extra/chart.json",
		`folder\chart.json`:             "folder/chart.json",
		"nested folder/with space.json": "nested folder/with space.json",
	}
	for input, want := range accepted {
		got, ok := safeRelativePath(input)
		if !ok || got != want {
			t.Errorf("safeRelativePath(%q) = (%q, %v), want (%q, true)", input, got, ok, want)
		}
	}
	rejected := []string{
		"",
		"/absolute/chart.json",
		"../escape.json",
		"folder/../chart.json",
		"folder/./chart.json",
		"folder//chart.json",
		`folder/..\escape.json`,
		`C:\chart.json`,
		"nul\x00chart.json",
	}
	for _, input := range rejected {
		if got, ok := safeRelativePath(input); ok {
			t.Errorf("safeRelativePath(%q) = (%q, true), want rejection", input, got)
		}
	}
}

func TestSafeRelativePathSharedPolicyVectors(t *testing.T) {
	data, err := os.ReadFile("../../../test/fixtures/relativePathPolicy.json")
	if err != nil {
		t.Fatalf("read shared path policy fixtures: %v", err)
	}
	var vectors struct {
		Accept []string `json:"accept"`
		Reject []string `json:"reject"`
	}
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatalf("decode shared path policy fixtures: %v", err)
	}
	for _, value := range vectors.Accept {
		if got, ok := safeRelativePath(value); !ok || got != value {
			t.Errorf("safeRelativePath(%q) = (%q, %v), want (%q, true)", value, got, ok, value)
		}
	}
	for _, value := range vectors.Reject {
		if got, ok := safeRelativePath(value); ok {
			t.Errorf("safeRelativePath(%q) = (%q, true), want rejection", value, got)
		}
	}
}
