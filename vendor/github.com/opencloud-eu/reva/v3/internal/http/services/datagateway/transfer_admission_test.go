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
	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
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
		}, Target: upstream.URL + "/fixture", Scope: "simple-upload"}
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
		{"no-scope", jwt.SigningMethodHS256, func(c *transferClaims) { c.Scope = "" }, false, 403},
		{"unknown-scope", jwt.SigningMethodHS256, func(c *transferClaims) { c.Scope = "unknown" }, false, 403},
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

func TestTransferMethodAndRedirectBoundary(t *testing.T) {
	const secret = "synthetic-http-scope"
	var calls, redirects atomic.Int32
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirects.Add(1)
		w.WriteHeader(200)
	}))
	defer redirect.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get(TokenTransportHeader) != "" {
			t.Error("capability forwarded to data provider")
		}
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, redirect.URL, 307)
		case "/not-modified":
			w.Header().Set("ETag", "fixture")
			w.WriteHeader(304)
		default:
			w.WriteHeader(200)
		}
	}))
	defer upstream.Close()
	s := &svc{conf: &config{TransferSharedSecret: secret}, client: upstream.Client()}
	s.setHandler()
	for _, tc := range []struct {
		scope, method, target, override string
		status                          int
	}{
		{rhttp.TransferRead, "GET", "/ok", "", 200}, {rhttp.TransferRead, "HEAD", "/ok", "", 200},
		{rhttp.TransferRead, "PATCH", "/ok", "", 403}, {rhttp.TransferRead, "PUT", "/ok", "", 403}, {rhttp.TransferRead, "DELETE", "/ok", "", 403},
		{rhttp.TransferSimpleUpload, "PUT", "/ok", "", 200}, {rhttp.TransferSimpleUpload, "GET", "/ok", "", 403}, {rhttp.TransferSimpleUpload, "PATCH", "/ok", "", 403},
		{rhttp.TransferTusUpload, "HEAD", "/ok", "", 200}, {rhttp.TransferTusUpload, "PATCH", "/ok", "", 200}, {rhttp.TransferTusUpload, "DELETE", "/ok", "", 200},
		{rhttp.TransferTusUpload, "GET", "/ok", "", 403}, {rhttp.TransferTusUpload, "POST", "/ok", "", 403},
		{rhttp.TransferRead, "GET", "/ok", "DELETE", 403}, {rhttp.TransferTusUpload, "PATCH", "/ok", "GET", 403},
		{rhttp.TransferSimpleUpload, "PUT", "/redirect", "", 502}, {rhttp.TransferRead, "GET", "/redirect", "", 502},
		{rhttp.TransferRead, "GET", "/not-modified", "", 304},
	} {
		token, err := rhttp.SignTransfer(upstream.URL+tc.target, tc.scope, secret, time.Now().Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		before := calls.Load()
		req := httptest.NewRequest(tc.method, "http://fixture.invalid/"+token, strings.NewReader("abc"))
		if tc.override != "" {
			req.Header.Set("X-HTTP-Method-Override", tc.override)
		}
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("%s %s %s: status=%d want=%d", tc.scope, tc.method, tc.target, rec.Code, tc.status)
		}
		want := before + 1
		if tc.status == 403 {
			want = before
		}
		if calls.Load() != want || redirects.Load() != 0 {
			t.Fatal("incorrect upstream request admission")
		}
		if tc.status == 502 && rec.Header().Get("Location") != "" {
			t.Fatal("redirect forwarded")
		}
		if tc.status == 304 && rec.Header().Get("ETag") != "fixture" {
			t.Fatal("conditional response lost")
		}
	}
}

func TestTransferReadQueryBinding(t *testing.T) {
	const secret = "synthetic-internal-query"
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.RawQuery != "filename=original" {
			t.Error("signed query not preserved")
		}
		w.WriteHeader(200)
	}))
	defer upstream.Close()
	s := &svc{conf: &config{TransferSharedSecret: secret}, client: upstream.Client()}
	s.setHandler()
	token, err := rhttp.SignTransfer(upstream.URL+"/file?filename=original", rhttp.TransferRead, secret, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"?", "?filename=other", "?%66ilename=other", "?filename=original&filename=other"} {
		rr := httptest.NewRecorder()
		s.Handler().ServeHTTP(rr, httptest.NewRequest("GET", "/"+token+q, nil))
		if rr.Code != 403 || calls.Load() != 0 {
			t.Fatal("unsigned query routed")
		}
	}
	rr := httptest.NewRecorder()
	s.Handler().ServeHTTP(rr, httptest.NewRequest("GET", "/"+token, nil))
	if rr.Code != 200 || calls.Load() != 1 {
		t.Fatal("signed target refused")
	}
}
