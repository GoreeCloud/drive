// SPDX-License-Identifier: Apache-2.0
package ocdav

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/rs/zerolog"
)

func TestCreateOnlyCondition(t *testing.T) {
	for _, tc := range []struct {
		name         string
		values       []string
		match, since string
		ok           bool
	}{
		{"unconditional", nil, "", "", true},
		{"ordinary-if-match", nil, "\"v1\"", "", true},
		{"exclusive", []string{"*"}, "", "", true},
		{"trimmed", []string{" \t* "}, "", "", true},
		{"tag", []string{"\"v1\""}, "", "", false},
		{"empty", []string{""}, "", "", false},
		{"duplicates", []string{"*", "*"}, "", "", false},
		{"list", []string{"*, \"v1\""}, "", "", false},
		{"combined-match", []string{"*"}, "\"v1\"", "", false},
		{"combined-date", []string{"*"}, "", "Wed, 21 Oct 2015 07:28:00 GMT", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPut, "http://example.test/file", nil)
			for _, v := range tc.values {
				r.Header.Add("If-None-Match", v)
			}
			if tc.match != "" {
				r.Header.Set("If-Match", tc.match)
			}
			if tc.since != "" {
				r.Header.Set("If-Unmodified-Since", tc.since)
			}
			w := httptest.NewRecorder()
			if got := checkPreconditions(w, r, zerolog.Nop()); got != tc.ok {
				t.Fatalf("admission=%v", got)
			}
			if !tc.ok && w.Code != http.StatusNotImplemented {
				t.Fatalf("status=%d", w.Code)
			}
			if tc.ok && len(tc.values) > 0 && r.Header.Get("If-None-Match") != "*" {
				t.Fatal("wildcard not canonical")
			}
		})
	}
}

func TestExclusiveAndPartialPutRejected(t *testing.T) {
	r := httptest.NewRequest(http.MethodPut, "http://example.test/file", nil)
	r.Header.Set("If-None-Match", "*")
	r.Header.Set("Content-Range", "bytes 0-1/2")
	w := httptest.NewRecorder()
	if checkPreconditions(w, r, zerolog.Nop()) || w.Code != http.StatusNotImplemented {
		t.Fatal("conditional partial PUT admitted")
	}
}

func TestConditionalEmptyPutRefusedBeforeGateway(t *testing.T) {
	for _, condition := range []string{"If-None-Match", "If-Match"} {
		r := httptest.NewRequest(http.MethodPut, "http://example.test/file", nil)
		r.Header.Set("Content-Length", "0")
		r.Header.Set(condition, "*")
		w := httptest.NewRecorder()
		// No gateway is configured: any attempted mutation would fail this test.
		(&svc{}).handlePut(context.Background(), w, r, &provider.Reference{Path: "./file"}, zerolog.Nop())
		if w.Code != http.StatusNotImplemented {
			t.Fatalf("%s: status=%d", condition, w.Code)
		}
	}
}

func TestExclusiveHTTPFraming(t *testing.T) {
	for _, tc := range []struct {
		name            string
		length          int64
		encoding        []string
		content, upload []string
		ok              bool
	}{
		{"parsed length", 3, nil, nil, nil, true},
		{"matching hints", 3, nil, []string{"3"}, []string{"3"}, true},
		{"zero", 0, nil, nil, nil, true},
		{"unknown", -1, nil, nil, []string{"3"}, false},
		{"chunked", 3, []string{"chunked"}, nil, []string{"3"}, false},
		{"wrong content", 3, nil, []string{"4"}, nil, false},
		{"wrong upload", 3, nil, nil, []string{"4"}, false},
		{"duplicate", 3, nil, nil, []string{"3", "3"}, false},
		{"comma", 3, nil, []string{"3,3"}, nil, false},
		{"signed", 3, nil, nil, []string{"+3"}, false},
		{"empty", 3, nil, nil, []string{""}, false},
		{"overflow", 3, nil, nil, []string{"999999999999999999999"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPut, "http://example.test/file", nil)
			r.ContentLength = tc.length
			r.TransferEncoding = tc.encoding
			for _, v := range tc.content {
				r.Header.Add("Content-Length", v)
			}
			for _, v := range tc.upload {
				r.Header.Add("Upload-Length", v)
			}
			n, err := exclusiveContentLength(r)
			if (err == nil) != tc.ok || tc.ok && n != tc.length {
				t.Fatalf("length=%d err=%v", n, err)
			}
			if !tc.ok {
				r.Header.Set("If-None-Match", "*")
				w := httptest.NewRecorder()
				(&svc{}).handlePut(context.Background(), w, r, &provider.Reference{Path: "./file"}, zerolog.Nop())
				if w.Code != 400 {
					t.Fatalf("bad framing reached gateway: status=%d", w.Code)
				}
			}
		})
	}
}

func TestExclusiveFinderLengthRewriteRefused(t *testing.T) {
	r := httptest.NewRequest(http.MethodPut, "http://example.test/file", nil)
	r.Header.Set("If-None-Match", "*")
	r.Header.Set("X-Expected-Entity-Length", "3")
	w := httptest.NewRecorder()
	(&svc{}).handlePut(context.Background(), w, r, &provider.Reference{Path: "./file"}, zerolog.Nop())
	if w.Code != 501 || r.ContentLength != 0 {
		t.Fatal("Finder rewrite admitted")
	}
}
