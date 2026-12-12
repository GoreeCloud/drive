// SPDX-License-Identifier: Apache-2.0
package middleware

import (
	"github.com/golang-jwt/jwt/v5"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestDataGatewayScopeAdmission(t *testing.T) {
	const secret = "synthetic-proxy-scope-test"
	for _, tc := range []struct {
		scope, method, override string
		want                    bool
	}{
		{rhttp.TransferRead, "GET", "", true}, {rhttp.TransferRead, "HEAD", "", true},
		{rhttp.TransferRead, "PUT", "", false}, {rhttp.TransferRead, "DELETE", "", false},
		{rhttp.TransferSimpleUpload, "PUT", "", true}, {rhttp.TransferSimpleUpload, "GET", "", false},
		{rhttp.TransferSimpleUpload, "PATCH", "", false},
		{rhttp.TransferTusUpload, "HEAD", "", true}, {rhttp.TransferTusUpload, "PATCH", "", true},
		{rhttp.TransferTusUpload, "DELETE", "", true}, {rhttp.TransferTusUpload, "GET", "", false},
		{rhttp.TransferTusUpload, "POST", "", false}, {rhttp.TransferTusUpload, "PUT", "", false},
		{rhttp.TransferRead, "GET", "DELETE", false}, {rhttp.TransferTusUpload, "PATCH", "GET", false},
	} {
		token, err := rhttp.SignTransfer("http://storage.invalid/data/tus/session", tc.scope, secret, time.Now().Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		called := false
		handler := NewDataGatewayMiddleware("/data", secret, time.Minute).Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called = true
			if r.URL.Host != "storage.invalid" || r.URL.Path != "/data/tus/session" || r.Header.Get(TokenTransportHeader) != "" {
				t.Error("incorrect routing")
			}
			w.WriteHeader(204)
		}))
		req := httptest.NewRequest(tc.method, "/data/"+token, nil)
		if tc.override != "" {
			req.Header.Set("X-HTTP-Method-Override", tc.override)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if called != tc.want || (tc.want && rec.Code != 204) || (!tc.want && rec.Code != 403) {
			t.Fatalf("%s %s %s status=%d called=%v", tc.scope, tc.method, tc.override, rec.Code, called)
		}
	}
	// No old unscoped token, wrong audience, or ambiguous credential may route.
	for _, change := range []func(*transferClaims){
		func(c *transferClaims) { c.Scope = "" },
		func(c *transferClaims) { c.Audience = nil },
		func(c *transferClaims) { c.IssuedAt = nil },
		func(c *transferClaims) { c.ExpiresAt = nil },
	} {
		claims := transferClaims{RegisteredClaims: jwt.RegisteredClaims{Audience: jwt.ClaimStrings{"reva"}, IssuedAt: jwt.NewNumericDate(time.Now()), ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute))}, Target: "http://storage.invalid/data/tus/session", Scope: rhttp.TransferRead}
		change(&claims)
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
		if err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		NewDataGatewayMiddleware("/data", secret, time.Minute).Handler(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("invalid token routed") })).ServeHTTP(rec, httptest.NewRequest("GET", "/data/"+token, nil))
		if rec.Code != 403 {
			t.Fatal("invalid token not refused")
		}
	}
	token, err := rhttp.SignTransfer("http://storage.invalid/data/tus/session", rhttp.TransferRead, secret, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("GET", "/data", nil)
	req.Header.Add(TokenTransportHeader, token)
	req.Header.Add(TokenTransportHeader, token)
	rec := httptest.NewRecorder()
	NewDataGatewayMiddleware("/data", secret, time.Minute).Handler(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("ambiguous token routed") })).ServeHTTP(rec, req)
	if rec.Code != 403 {
		t.Fatal("ambiguous token not refused")
	}
	rec = httptest.NewRecorder()
	NewDataGatewayMiddleware("/data", secret, time.Minute).Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) })).ServeHTTP(rec, httptest.NewRequest("GET", "/database", nil))
	if rec.Code != 204 {
		t.Fatal("non-gateway path intercepted")
	}
}

func TestDataGatewayLocationScope(t *testing.T) {
	const secret = "synthetic-location-scope"
	direct := "http://storage.invalid/data/tus/00000000-0000-4000-8000-000000000001"
	got := rewriteInternalDataURL(direct, "https://drive.invalid", secret)
	u, err := url.Parse(got)
	if err != nil || u.Host != "drive.invalid" || !strings.HasPrefix(u.Path, "/data/tus/00000000-0000-4000-8000-000000000001/") {
		t.Fatal("direct TUS receipt not rewritten")
	}
	token := u.Path[strings.LastIndex(u.Path, "/")+1:]
	c, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest("PATCH", "/data", nil))
	if err != nil || c.Target != direct || c.Scope != rhttp.TransferTusUpload {
		t.Fatal("invalid TUS receipt scope")
	}
	if _, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest("GET", "/data", nil)); err == nil {
		t.Fatal("upload receipt granted read")
	}
	if rewriteInternalDataURL(got, "https://drive.invalid", secret) != got {
		t.Fatal("rewritten receipt was signed again")
	}
	for _, invalid := range []string{"", "://", "https://user@drive.invalid", "https://drive.invalid/path", "https://drive.invalid?query=1"} {
		if rewriteInternalDataURL(direct, invalid, secret) != direct {
			t.Fatal("invalid external base admitted")
		}
	}
	signed := "https://drive.invalid/data/" + token
	if rewriteInternalDataURL(signed, "https://drive.invalid", secret) != signed {
		t.Fatal("already signed capability was re-signed")
	}
}

func TestDataGatewayReadQueryBinding(t *testing.T) {
	const secret = "synthetic-proxy-query"
	token, err := rhttp.SignTransfer("http://storage.invalid/data/file?filename=original", rhttp.TransferRead, secret, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	handler := NewDataGatewayMiddleware("/data", secret, time.Minute).Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.RawQuery != "filename=original" {
			t.Error("signed query not preserved")
		}
		w.WriteHeader(200)
	}))
	for _, q := range []string{"?", "?filename=other", "?%66ilename=other", "?filename=original&filename=other"} {
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, httptest.NewRequest("GET", "/data/"+token+q, nil))
		if rr.Code != 403 || calls != 0 {
			t.Fatal("unsigned query routed")
		}
	}
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, httptest.NewRequest("GET", "/data/"+token, nil))
	if rr.Code != 200 || calls != 1 {
		t.Fatal("signed target refused")
	}
}
