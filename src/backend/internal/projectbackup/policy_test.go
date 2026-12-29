// Tests for portable preference filtering, covering dot- and colon-prefixed
// extension keys during both snapshot export and restore merge.
package projectbackup

import (
	"encoding/json"
	"testing"
)

func decodeSectionMap(t *testing.T, raw json.RawMessage) map[string]string {
	t.Helper()
	var parsed map[string]string
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode preference section: %v", err)
	}
	return parsed
}

func TestPortablePreferencesExcludesExtensionAndModKeys(t *testing.T) {
	input := `{
		"settings": {
			"theme": "dark",
			"mode": "edit",
			"extensions-catalog-url": "https://example.com/catalog.json",
			"extension:builtin.official@1.0.0": "retired",
			"extension:demo.pet:mood": "happy",
			"mod:demo.pet:mood": "legacy",
			"extension.demo.pet.flag": "on",
			"mod.demo.pet.flag": "legacy"
		},
		"values": {
			"grid.snap": "4",
			"extension:demo.pet:state": "saved",
			"mod:demo.pet:state": "legacy",
			"extension.demo.pet.value": "1",
			"mod.demo.pet.value": "2"
		}
	}`

	exported, err := portablePreferences([]byte(input))
	if err != nil {
		t.Fatalf("portablePreferences: %v", err)
	}

	var portable Preferences
	if err := json.Unmarshal(exported, &portable); err != nil {
		t.Fatalf("decode portable preferences: %v", err)
	}

	settings := decodeSectionMap(t, portable.Sections["settings"])
	if settings["theme"] != "dark" || settings["mode"] != "edit" || settings["extensions-catalog-url"] != "https://example.com/catalog.json" {
		t.Fatalf("portable settings lost non-extension keys: %#v", settings)
	}
	for _, key := range []string{
		"extension:builtin.official@1.0.0",
		"extension:demo.pet:mood",
		"mod:demo.pet:mood",
		"extension.demo.pet.flag",
		"mod.demo.pet.flag",
	} {
		if _, exists := settings[key]; exists {
			t.Fatalf("portable settings leaked excluded key %q", key)
		}
	}

	values := decodeSectionMap(t, portable.Sections["values"])
	if values["grid.snap"] != "4" {
		t.Fatalf("portable values lost non-extension keys: %#v", values)
	}
	for _, key := range []string{
		"extension:demo.pet:state",
		"mod:demo.pet:state",
		"extension.demo.pet.value",
		"mod.demo.pet.value",
	} {
		if _, exists := values[key]; exists {
			t.Fatalf("portable values leaked excluded key %q", key)
		}
	}
}

func TestMergePreferencesIgnoresExcludedSnapshotKeysAndKeepsHostValues(t *testing.T) {
	current := `{
		"settings": {
			"theme": "light",
			"extension:demo.pet:mood": "host-colon",
			"mod:demo.pet:mood": "host-mod-colon",
			"extension.demo.pet.flag": "host-dot",
			"mod.demo.pet.flag": "host-mod-dot"
		},
		"values": {
			"grid.snap": "4",
			"extension:demo.pet:state": "host-value-colon",
			"mod:demo.pet:state": "host-value-mod-colon",
			"extension.demo.pet.value": "host-value-dot",
			"mod.demo.pet.value": "host-value-mod-dot"
		}
	}`
	snapshot := `{
		"format": "rpe-redux-project-preferences",
		"version": 1,
		"policy": "portable-v1",
		"sections": {
			"settings": {
				"theme": "dark",
				"extension:demo.pet:mood": "snap-colon",
				"mod:demo.pet:mood": "snap-mod-colon",
				"extension.demo.pet.flag": "snap-dot",
				"mod.demo.pet.flag": "snap-mod-dot",
				"extension:snap-only": "bad",
				"mod:snap-only": "bad",
				"extension.snap-only": "bad",
				"mod.snap-only": "bad"
			},
			"values": {
				"grid.snap": "8",
				"extension:demo.pet:state": "snap-value-colon",
				"mod:demo.pet:state": "snap-value-mod-colon",
				"extension.demo.pet.value": "snap-value-dot",
				"mod.demo.pet.value": "snap-value-mod-dot",
				"extension:snap-only": "bad",
				"mod:snap-only": "bad",
				"extension.snap-only": "bad",
				"mod.snap-only": "bad"
			}
		}
	}`

	mergedBytes, err := mergePreferences([]byte(current), []byte(snapshot))
	if err != nil {
		t.Fatalf("mergePreferences: %v", err)
	}

	var merged map[string]json.RawMessage
	if err := json.Unmarshal(mergedBytes, &merged); err != nil {
		t.Fatalf("decode merged preferences: %v", err)
	}

	settings := decodeSectionMap(t, merged["settings"])
	if settings["theme"] != "dark" {
		t.Fatalf("merged settings did not apply portable key: %#v", settings)
	}
	expectedHostSettings := map[string]string{
		"extension:demo.pet:mood": "host-colon",
		"mod:demo.pet:mood":       "host-mod-colon",
		"extension.demo.pet.flag": "host-dot",
		"mod.demo.pet.flag":       "host-mod-dot",
	}
	for key, want := range expectedHostSettings {
		if settings[key] != want {
			t.Fatalf("merged settings[%q] = %q, want %q", key, settings[key], want)
		}
	}
	for _, key := range []string{"extension:snap-only", "mod:snap-only", "extension.snap-only", "mod.snap-only"} {
		if _, exists := settings[key]; exists {
			t.Fatalf("merged settings imported excluded snapshot key %q", key)
		}
	}

	values := decodeSectionMap(t, merged["values"])
	if values["grid.snap"] != "8" {
		t.Fatalf("merged values did not apply portable key: %#v", values)
	}
	expectedHostValues := map[string]string{
		"extension:demo.pet:state": "host-value-colon",
		"mod:demo.pet:state":       "host-value-mod-colon",
		"extension.demo.pet.value": "host-value-dot",
		"mod.demo.pet.value":       "host-value-mod-dot",
	}
	for key, want := range expectedHostValues {
		if values[key] != want {
			t.Fatalf("merged values[%q] = %q, want %q", key, values[key], want)
		}
	}
	for _, key := range []string{"extension:snap-only", "mod:snap-only", "extension.snap-only", "mod.snap-only"} {
		if _, exists := values[key]; exists {
			t.Fatalf("merged values imported excluded snapshot key %q", key)
		}
	}
}
