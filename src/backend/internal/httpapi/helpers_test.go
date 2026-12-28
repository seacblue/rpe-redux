// Shared store fixtures for the HTTP contract tests.

package httpapi

import (
	"net/http"
	"path/filepath"
	"testing"

	"rperedux/server/internal/preferences"
	"rperedux/server/internal/store"
)

// testStore opens the SQLite store in a temporary directory for one test.
func testStore(t *testing.T) *store.Store {
	t.Helper()
	data, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = data.Close() })
	return data
}

// testInternalToken returns the process write credential for authorized HTTP tests.
func testInternalToken(t *testing.T) string {
	t.Helper()
	token, err := preferences.Token()
	if err != nil || token == "" {
		t.Fatalf("preferences.Token(): %v", err)
	}
	return token
}

// attachInternalWriteToken sets the per-process write token header on request.
func attachInternalWriteToken(t *testing.T, request *http.Request) {
	t.Helper()
	request.Header.Set(preferences.TokenHeader, testInternalToken(t))
}
