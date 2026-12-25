package download

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
)

func TestIfMatch(t *testing.T) {
	for _, tc := range []struct {
		name    string
		values  []string
		current string
		want    bool
	}{
		{"absent", nil, "", true},
		{"wildcard", []string{"*"}, "", true},
		{"match", []string{`"v1"`}, "\"v1\"", true},
		{"weak", []string{"W/\"v1\""}, "\"v1\"", false},
		{"weak-current", []string{"\"v1\""}, "W/\"v1\"", false},
		{"multiple", []string{"\"v0\"", " \"v1\""}, "\"v1\"", true},
		{"comma-in-tag", []string{"\"a,b\", \"v1\""}, "\"a,b\"", true},
		{"stale", []string{"\"v0\""}, "\"v1\"", false},
		{"mixed-wildcard", []string{"*, \"v1\""}, "\"v1\"", false},
		{"malformed-tail", []string{"\"v1\", garbage"}, "\"v1\"", false},
		{"empty", []string{""}, "\"v1\"", false},
		{"trailing-comma", []string{"\"v1\","}, "\"v1\"", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := http.Header{}
			for _, v := range tc.values {
				h.Add("If-Match", v)
			}
			if got := ifMatch(h, tc.current); got != tc.want {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}
}

type testReader struct {
	*bytes.Reader
	closed bool
}

func (r *testReader) Close() error { r.closed = true; return nil }

type testFS struct {
	storage.FS
	initial, final string
	reader         *testReader
	opened         bool
}

func (f *testFS) Download(_ context.Context, _ *provider.Reference, open func(*provider.ResourceInfo) bool) (*provider.ResourceInfo, io.ReadCloser, error) {
	meta := func(tag string) *provider.ResourceInfo {
		return &provider.ResourceInfo{Id: &provider.ResourceId{StorageId: "storage", SpaceId: "space", OpaqueId: "file"},
			Path: "/file", Size: 6, Etag: tag, MimeType: "application/octet-stream", Mtime: &types.Timestamp{Seconds: 1}}
	}
	first := meta(f.initial)
	if !open(first) {
		return first, nil, nil
	}
	f.opened = true
	f.reader = &testReader{Reader: bytes.NewReader([]byte("abcdef"))}
	return meta(f.final), f.reader, nil
}

func TestConditionalDownload(t *testing.T) {
	for _, tc := range []struct {
		name, match, ifrange, initial, final, rangeValue, body string
		status                                                 int
		opened                                                 bool
	}{
		{"unconditional", "", "", "\"v1\"", "\"v1\"", "", "abcdef", 200, true},
		{"match", "\"v1\"", "", "\"v1\"", "\"v1\"", "bytes=2-4", "cde", 206, true},
		{"stale-match", "\"v0\"", "", "\"v1\"", "\"v1\"", "bytes=2-4", "", 412, false},
		{"replacement", "\"v1\"", "", "\"v1\"", "\"v2\"", "bytes=2-4", "", 412, true},
		{"range-match", "", "\"v1\"", "\"v1\"", "\"v1\"", "bytes=2-4", "cde", 206, true},
		{"range-replaced", "", "\"v1\"", "\"v1\"", "\"v2\"", "bytes=2-4", "abcdef", 200, true},
		{"range-weak", "", "W/\"v1\"", "\"v1\"", "\"v1\"", "bytes=2-4", "abcdef", 200, true},
		{"range-date", "", "Wed, 21 Oct 2015 07:28:00 GMT", "\"v1\"", "\"v1\"", "bytes=2-4", "abcdef", 200, true},
		{"range-unsatisfiable", "", "\"v1\"", "\"v1\"", "\"v1\"", "bytes=8-9", "", 416, true},
		{"both-stale", "\"v0\"", "\"v1\"", "\"v1\"", "\"v1\"", "bytes=2-4", "", 412, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &testFS{initial: tc.initial, final: tc.final}
			req := httptest.NewRequest(http.MethodGet, "http://example.test/file", nil)
			if tc.match != "" {
				req.Header.Set("If-Match", tc.match)
			}
			if tc.ifrange != "" {
				req.Header.Set("If-Range", tc.ifrange)
			}
			if tc.rangeValue != "" {
				req.Header.Set("Range", tc.rangeValue)
			}
			w := httptest.NewRecorder()
			GetOrHeadFile(w, req, f, "", nil)
			if w.Code != tc.status || w.Body.String() != tc.body || f.opened != tc.opened {
				t.Fatalf("status=%d body=%q opened=%v", w.Code, w.Body.String(), f.opened)
			}
			if f.reader != nil && !f.reader.closed {
				t.Fatal("reader not closed")
			}
			if tc.status == 206 && w.Header().Get("Content-Range") != "bytes 2-4/6" {
				t.Fatal("wrong range header")
			}
			if tc.status == 200 && w.Header().Get("Content-Range") != "" {
				t.Fatal("unexpected range header")
			}
		})
	}
}

func TestRepeatedIfRangeFallsBack(t *testing.T) {
	f := &testFS{initial: "\"v1\"", final: "\"v1\""}
	req := httptest.NewRequest(http.MethodGet, "http://example.test/file", nil)
	req.Header.Set("Range", "bytes=2-4")
	req.Header.Add("If-Range", "\"v1\"")
	req.Header.Add("If-Range", "\"v1\"")
	w := httptest.NewRecorder()
	GetOrHeadFile(w, req, f, "", nil)
	if w.Code != 200 || w.Body.String() != "abcdef" || w.Header().Get("Content-Range") != "" {
		t.Fatal("ambiguous condition did not fall back to full content")
	}
}

func TestHeadIfMatch(t *testing.T) {
	for _, tc := range []struct {
		tag    string
		status int
	}{
		{"\"v1\"", 200}, {"\"old\"", 412},
	} {
		f := &testFS{initial: "\"v1\"", final: "\"v1\""}
		req := httptest.NewRequest(http.MethodHead, "http://example.test/file", nil)
		req.Header.Set("If-Match", tc.tag)
		w := httptest.NewRecorder()
		GetOrHeadFile(w, req, f, "", nil)
		if w.Code != tc.status || w.Body.Len() != 0 || f.opened {
			t.Fatalf("HEAD status=%d body=%q opened=%v", w.Code, w.Body.String(), f.opened)
		}
	}
}
