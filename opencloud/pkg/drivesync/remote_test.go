// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const testSpace = "storage$space"
const testRoot = testSpace + "!root"
const testFile = testSpace + "!file"
const testFolder = testSpace + "!nested"
const testEmpty = testSpace + "!empty"
const testBearer = "fixture.test-token"
const testTag = `"fixture-v1"`

func remoteRecord(id, name string, folder bool, size int64) map[string]any {
	v := map[string]any{"id": id, "name": name, "eTag": testTag, "size": size}
	if folder {
		v["folder"] = map[string]any{}
	} else {
		v["file"] = map[string]any{}
	}
	return v
}
func remoteFixture(t *testing.T, mode string) *httptest.Server {
	t.Helper()
	var lists atomic.Int32
	var actors atomic.Int32
	var early atomic.Int32
	return httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+testBearer || r.Header.Get("Cookie") != "" || r.Header.Get("Accept-Encoding") != "identity" || r.Header.Get("Cache-Control") != "no-store" {
			t.Error("incorrect request")
			w.WriteHeader(403)
			return
		}
		if mode == "denied" {
			w.WriteHeader(403)
			return
		}
		base := "/graph/v1.0/drives/" + testSpace + "/items/"
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if err := json.NewEncoder(w).Encode(v); err != nil {
				t.Error("fixture encode failed")
			}
		}
		switch r.URL.Path {
		case "/graph/v1.0/me":
			id := "fixture-user"
			if mode == "actor-mismatch" || (mode == "actor-changed" && actors.Add(1) > 1) {
				id = "different-user"
			}
			send(map[string]any{"id": id})
		case base + testRoot:
			if r.URL.RawQuery != "" {
				t.Error("unexpected query")
			}
			rec := remoteRecord(testRoot, "root", true, 3)
			if mode == "root-mismatch" {
				rec["id"] = testFolder
			}
			if mode == "redirect" {
				http.Redirect(w, r, "https://other.invalid/", 302)
				return
			}
			send(rec)
		case base + testRoot + "/children":
			if r.URL.RawQuery == "gc-page-size=200" {
				count := lists.Add(1)
				rec := remoteRecord(testFile, "file.txt", false, 3)
				if mode == "flat" {
					send(map[string]any{"value": []any{rec}})
					return
				}

				next := "?gc-page-size=200&gc-page-token=1." + strings.Repeat("a", 64)
				switch mode {
				case "changed":
					if count > 1 {
						rec["eTag"] = `"fixture-v2"`
					}
				case "cross-scope":
					rec["id"] = "other$space!file"
				case "duplicate":
					fmt.Fprint(w, `{"value":[],"value":[]}`)
					return
				case "bad-link":
					next = "https://other.invalid/"
				case "bad-offset":
					next = "?gc-page-size=200&gc-page-token=2." + strings.Repeat("a", 64)
				case "remote-item":
					rec["remoteItem"] = map[string]any{}
				case "bad-facet":
					rec["folder"] = "not an object"
				case "bad-name":
					rec["name"] = "../escape"
				case "weak-tag":
					rec["eTag"] = `W/"weak"`
				}
				send(map[string]any{"value": []any{rec}, "@odata.nextLink": next})
			} else if r.URL.RawQuery == "gc-page-size=200&gc-page-token=1."+strings.Repeat("a", 64) {
				if mode == "empty-continuation" {
					send(map[string]any{"value": []any{}})
					return
				}
				rec := remoteRecord(testFolder, "nested", true, 0)
				if mode == "repeated-id" {
					rec["id"] = testFile
				}
				if mode == "case-collision" {
					rec["name"] = "FILE.TXT"
				}
				send(map[string]any{"value": []any{rec}})
			} else {
				t.Error("unexpected continuation")
				w.WriteHeader(400)
			}
		case base + testFolder + "/children":
			if r.URL.RawQuery != "gc-page-size=200" {
				t.Error("unexpected nested query")
			}
			send(map[string]any{"value": []any{remoteRecord(testEmpty, "empty", false, 0)}})
		case "/dav/spaces/" + testFile, "/dav/spaces/" + testEmpty:
			id := strings.TrimPrefix(r.URL.Path, "/dav/spaces/")
			if r.Header.Get("If-Match") != testTag || r.URL.RawQuery != "" {
				t.Error("incorrect conditional request")
			}
			if mode == "processing-forever" || (mode == "processing" && early.Add(1) <= 2) {
				w.WriteHeader(http.StatusTooEarly)
				return
			}
			content := "abc"
			if id == testEmpty {
				content = ""
			}
			if mode == "wrong-id" {
				id = testFolder
			}
			w.Header().Set("OC-FileId", id)
			w.Header().Set("ETag", testTag)
			w.Header().Set("Content-Type", "application/octet-stream")
			if mode == "wrong-tag" {
				w.Header().Set("ETag", `"wrong"`)
			}
			if mode == "duplicate-id-header" {
				w.Header().Add("OC-FileId", id)
			}
			if mode == "stale" {
				w.WriteHeader(412)
				return
			}
			if mode == "range" {
				w.Header().Set("Content-Range", "bytes 0-2/3")
			}
			if mode == "encoded" {
				w.Header().Set("Content-Encoding", "gzip")
			}
			if mode == "oversize" {
				content += "x"
			}
			w.Header().Set("Content-Length", fmt.Sprint(len(content)))
			fmt.Fprint(w, content)
		default:
			t.Error("unexpected path")
			w.WriteHeader(404)
		}
	}))
}
func TestRemoteInventory(t *testing.T) {
	s := remoteFixture(t, "")
	defer s.Close()
	got, err := remoteInventory(context.Background(), s.URL, testSpace, testRoot, testBearer, 3, s.Client().Transport)
	if err != nil {
		t.Fatal(err)
	}
	if got.RootIdentity != s.URL+"|"+testSpace+"|"+testRoot || got.Bytes != 3 || got.Directories != 1 || len(got.Resources) != 3 || len(got.Entries) != 2 || got.Entries[0].Path != "file.txt" || got.Entries[0].SHA256 != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" || got.Entries[1].Path != "nested/empty" {
		t.Fatalf("wrong inventory: %+v", got)
	}
	if got, err := remoteInventory(context.Background(), s.URL, testSpace, testRoot, testBearer, 2, s.Client().Transport); err == nil || got.Entries != nil {
		t.Fatal("byte budget not enforced")
	}
}
func TestRemoteInventoryRejectsIncompleteAndUnsafe(t *testing.T) {
	for _, mode := range []string{"denied", "root-mismatch", "redirect", "changed", "cross-scope", "duplicate", "bad-link", "bad-offset", "empty-continuation", "remote-item", "bad-facet", "bad-name", "weak-tag", "repeated-id", "case-collision", "wrong-id", "wrong-tag", "duplicate-id-header", "stale", "range", "encoded", "oversize"} {
		t.Run(mode, func(t *testing.T) {
			s := remoteFixture(t, mode)
			defer s.Close()
			got, err := remoteInventory(context.Background(), s.URL, testSpace, testRoot, testBearer, 100, s.Client().Transport)
			if err == nil || got.Entries != nil || got.Resources != nil {
				t.Fatal("unsafe snapshot admitted")
			}
		})
	}
}
func TestRemoteConfigurationAndToken(t *testing.T) {
	s := remoteFixture(t, "")
	defer s.Close()
	for _, origin := range []string{"", strings.Replace(s.URL, "https:", "http:", 1), s.URL + "/", s.URL + "?x=1", s.URL + "#x", "https://user:password@example.invalid"} {
		if _, err := remoteInventory(context.Background(), origin, testSpace, testRoot, testBearer, 3, s.Client().Transport); err == nil {
			t.Fatal("invalid origin")
		}
	}
	if _, err := remoteInventory(context.Background(), s.URL, testSpace, "other$space!root", testBearer, 3, s.Client().Transport); err == nil {
		t.Fatal("invalid root")
	}
	for _, input := range []string{"", "bad token", "token\nextra", strings.Repeat("x", 8193), "token\r\n"} {
		if _, err := ReadToken(strings.NewReader(input)); err == nil {
			t.Fatal("invalid token")
		}
	}
	if token, err := ReadToken(strings.NewReader(testBearer + "\n")); err != nil || token != testBearer {
		t.Fatal("valid token refused")
	}
	// The production client must refuse the untrusted fixture certificate.
	if got, err := RemoteInventory(context.Background(), s.URL, testSpace, testRoot, testBearer, 3); err == nil || got.Entries != nil {
		t.Fatal("untrusted TLS admitted")
	}
}

func TestRemoteInventoryActorBinding(t *testing.T) {
	for _, mode := range []string{"", "actor-mismatch", "actor-changed"} {
		t.Run(mode, func(t *testing.T) {
			s := remoteFixture(t, mode)
			defer s.Close()
			got, err := remoteInventoryForActor(context.Background(), s.URL, testSpace, testRoot, testBearer, "fixture-user", 3, s.Client().Transport)
			if mode == "" {
				if err != nil || got.Bytes != 3 {
					t.Fatal("matching actor refused", err)
				}
			} else if err == nil || got.Entries != nil {
				t.Fatal("incorrect actor admitted")
			}
		})
	}
}

func TestRemoteInventoryWaitsForProcessing(t *testing.T) {
	delay := processingDelay
	t.Cleanup(func() { processingDelay = delay })
	processingDelay = time.Millisecond

	read := func(ctx context.Context, mode string) (Inventory, error) {
		s := remoteFixture(t, mode)
		defer s.Close()
		return remoteInventory(ctx, s.URL, testSpace, testRoot, testBearer, 3, s.Client().Transport)
	}
	want, e := read(context.Background(), "")
	if e != nil {
		t.Fatal(e)
	}
	got, e := read(context.Background(), "processing")
	if e != nil || !reflect.DeepEqual(got.Entries, want.Entries) {
		t.Fatalf("published content not read: %v", e)
	}
	if _, e = read(context.Background(), "processing-forever"); e == nil {
		t.Fatal("unpublished content accepted")
	}
	processingDelay = time.Hour
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	started := time.Now()
	if _, e = read(ctx, "processing-forever"); e == nil || time.Since(started) > 5*time.Second {
		t.Fatal("cancellation did not end the wait")
	}
}
