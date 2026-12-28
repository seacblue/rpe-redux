// Tests for preference token validation ensuring query-string tokens are rejected
// while header and bearer credentials are accepted.
package preferences

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTokenValidAcceptsHeadersAndRejectsQueryParameter(t *testing.T) {
	token, err := Token()
	if err != nil || token == "" {
		t.Fatalf("Token() failed: %v", err)
	}

	reqHeader := httptest.NewRequest(http.MethodPut, "/api/preferences", nil)
	reqHeader.Header.Set(TokenHeader, token)
	if !TokenValid(reqHeader) {
		t.Fatal("TokenValid rejected valid X-Redux-Preference-Token header")
	}

	reqBearer := httptest.NewRequest(http.MethodPut, "/api/preferences", nil)
	reqBearer.Header.Set("Authorization", "Bearer "+token)
	if !TokenValid(reqBearer) {
		t.Fatal("TokenValid rejected valid Authorization: Bearer header")
	}

	reqQuery := httptest.NewRequest(http.MethodPut, "/api/preferences?token="+token, nil)
	if TokenValid(reqQuery) {
		t.Fatal("TokenValid accepted URL query token")
	}

	reqBoth := httptest.NewRequest(http.MethodPut, "/api/preferences?token="+token, nil)
	reqBoth.Header.Set(TokenHeader, token)
	if TokenValid(reqBoth) {
		t.Fatal("TokenValid accepted request carrying token in URL query")
	}
}
