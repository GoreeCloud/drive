// SPDX-License-Identifier: Apache-2.0
package rhttp

import (
	"github.com/golang-jwt/jwt/v5"
	"net/http/httptest"
	"testing"
	"time"
)

func TestTransferScopeMatrix(t *testing.T) {
	const secret = "synthetic-scope-fixture"
	for _, tc := range []struct {
		scope   string
		allowed map[string]bool
	}{
		{TransferRead, map[string]bool{"GET": true, "HEAD": true}},
		{TransferSimpleUpload, map[string]bool{"PUT": true}},
		{TransferTusUpload, map[string]bool{"HEAD": true, "PATCH": true, "DELETE": true}},
	} {
		token, err := SignTransfer("https://fixture.invalid/data/session", tc.scope, secret, time.Now().Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		for _, method := range []string{"GET", "HEAD", "PUT", "PATCH", "DELETE", "POST", "OPTIONS", "CONNECT", "TRACE", "get"} {
			req := httptest.NewRequest(method, "https://fixture.invalid/data", nil)
			got, err := VerifyTransfer(token, secret, req)
			if (err == nil) != tc.allowed[method] {
				t.Fatalf("%s %s unexpected admission", tc.scope, method)
			}
			if err == nil && (got.Scope != tc.scope || got.Target != "https://fixture.invalid/data/session") {
				t.Fatal("wrong verified scope or target")
			}
		}
		for method := range tc.allowed {
			for _, header := range []string{"X-HTTP-Method-Override", "X-Method-Override", "X-HTTP-Method"} {
				req := httptest.NewRequest(method, "https://fixture.invalid/data", nil)
				req.Header.Set(header, "DELETE")
				if _, err := VerifyTransfer(token, secret, req); err == nil {
					t.Fatal("override header admitted")
				}
			}
		}
	}
	for _, scope := range []string{"", "unknown", "read,tus-upload", "READ"} {
		claims := TransferClaims{RegisteredClaims: jwt.RegisteredClaims{
			Audience: jwt.ClaimStrings{"reva"}, IssuedAt: jwt.NewNumericDate(time.Now()), ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
		}, Target: "https://fixture.invalid/data/session", Scope: scope}
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := VerifyTransfer(token, secret, httptest.NewRequest("GET", "https://fixture.invalid/data", nil)); err == nil {
			t.Fatal("unscoped or unknown token admitted")
		}
		if _, err := SignTransfer(claims.Target, scope, secret, time.Now().Add(time.Minute)); err == nil {
			t.Fatal("invalid scope signed")
		}
	}
	if _, err := UploadTransferScope("unknown"); err == nil {
		t.Fatal("unknown upload protocol")
	}
}

func TestTransferReadQueryBinding(t *testing.T) {
	const secret = "synthetic-query-binding"
	token, err := SignTransfer("https://fixture.invalid/data/file?filename=original", TransferRead, secret, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"?", "?filename=other", "?%66ilename=other", "?filename=original&filename=other", "?%zz", "?unused=1"} {
		if _, err := VerifyTransfer(token, secret, httptest.NewRequest("GET", "/data"+query, nil)); err == nil {
			t.Fatalf("unsigned query accepted: %q", query)
		}
	}
	c, err := VerifyTransfer(token, secret, httptest.NewRequest("GET", "/data", nil))
	if err != nil || c.Target != "https://fixture.invalid/data/file?filename=original" {
		t.Fatal("signed query lost")
	}
	upload, err := SignTransfer("https://fixture.invalid/data/session", TransferSimpleUpload, secret, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := VerifyTransfer(upload, secret, httptest.NewRequest("PUT", "/data?checksum=fixture", nil)); err != nil {
		t.Fatal("legacy upload query refused")
	}
}
