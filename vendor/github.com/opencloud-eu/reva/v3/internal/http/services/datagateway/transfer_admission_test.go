// SPDX-License-Identifier: Apache-2.0
package datagateway

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestTransferAdmission(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/fixture" || r.Method != "PUT" {
			t.Error("wrong target")
		}
		w.WriteHeader(200)
	}))
	defer upstream.Close()
	secret := []byte("synthetic-test-key-not-for-runtime-use")
	s := &svc{conf: &config{TransferSharedSecret: string(secret)}, client: upstream.Client()}
	s.setHandler()
	valid := func() transferClaims {
		return transferClaims{RegisteredClaims: jwt.RegisteredClaims{
			Audience: jwt.ClaimStrings{"reva"}, IssuedAt: jwt.NewNumericDate(time.Now().Add(-time.Minute)),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
		}, Target: upstream.URL + "/fixture"}
	}
	for _, tc := range []struct {
		name     string
		method   jwt.SigningMethod
		change   func(*transferClaims)
		wrongKey bool
		want     int
	}{
		{"valid", jwt.SigningMethodHS256, nil, false, 200},
		{"wrong-algorithm", jwt.SigningMethodHS384, nil, false, 403},
		{"wrong-signature", jwt.SigningMethodHS256, nil, true, 403},
		{"no-expiry", jwt.SigningMethodHS256, func(c *transferClaims) { c.ExpiresAt = nil }, false, 403},
		{"expired", jwt.SigningMethodHS256, func(c *transferClaims) { c.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-time.Second)) }, false, 403},
		{"no-audience", jwt.SigningMethodHS256, func(c *transferClaims) { c.Audience = nil }, false, 403},
		{"wrong-audience", jwt.SigningMethodHS256, func(c *transferClaims) { c.Audience = jwt.ClaimStrings{"other"} }, false, 403},
		{"no-issued-at", jwt.SigningMethodHS256, func(c *transferClaims) { c.IssuedAt = nil }, false, 403},
		{"future-issued-at", jwt.SigningMethodHS256, func(c *transferClaims) { c.IssuedAt = jwt.NewNumericDate(time.Now().Add(time.Hour)) }, false, 403},
		{"no-target", jwt.SigningMethodHS256, func(c *transferClaims) { c.Target = "" }, false, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			claims := valid()
			if tc.change != nil {
				tc.change(&claims)
			}
			key := secret
			if tc.wrongKey {
				key = []byte("unrelated-synthetic-key")
			}
			token, err := jwt.NewWithClaims(tc.method, claims).SignedString(key)
			if err != nil {
				t.Fatal(err)
			}
			before := calls.Load()
			req := httptest.NewRequest("PUT", "http://fixture.invalid/transfer", strings.NewReader("abc"))
			req.Header.Set(TokenTransportHeader, token)
			w := httptest.NewRecorder()
			s.Handler().ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Fatalf("status=%d want=%d", w.Code, tc.want)
			}
			if tc.want == 200 && calls.Load() != before+1 || tc.want != 200 && calls.Load() != before {
				t.Fatal("incorrect upstream admission")
			}
		})
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, valid()).SignedString(secret)
	if err != nil {
		t.Fatal(err)
	}
	before := calls.Load()
	req := httptest.NewRequest("PUT", "http://fixture.invalid/"+token, strings.NewReader("abc"))
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 || calls.Load() != before+1 {
		t.Fatal("path token compatibility failed")
	}
	req = httptest.NewRequest("PUT", "http://fixture.invalid/transfer", nil)
	req.Header.Add(TokenTransportHeader, token)
	req.Header.Add(TokenTransportHeader, token)
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 403 || calls.Load() != before+1 {
		t.Fatal("ambiguous token admitted")
	}
}
