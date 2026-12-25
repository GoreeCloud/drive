// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"golang.org/x/sys/unix"
)

type downloadFixture struct {
	server     *httptest.Server
	present    atomic.Bool
	reads      atomic.Int32
	rangeFirst atomic.Int32
	rangeLater atomic.Int32
	mode       atomic.Value
	payload    string
}

func newDownloadFixture(t *testing.T, payload string, root string) *downloadFixture {
	t.Helper()
	f := &downloadFixture{payload: payload}
	f.mode.Store("")
	f.server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+testBearer || r.Header.Get("Cookie") != "" || r.Header.Get("Accept-Encoding") != "identity" {
			t.Error("invalid transport request")
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if json.NewEncoder(w).Encode(v) != nil {
				t.Error("fixture response failed")
			}
		}
		mode := f.mode.Load().(string)
		base := "/graph/v1.0/drives/" + testSpace + "/items/"
		switch r.URL.Path {
		case "/graph/v1.0/me":
			actor := "fixture-user"
			if mode == "actor-change" && f.reads.Load() >= 2 {
				actor = "different-user"
			}
			send(map[string]any{"id": actor})
		case base + testRoot:
			send(remoteRecord(testRoot, "root", true, int64(len(payload))))
		case base + testRoot + "/children":
			if r.URL.RawQuery != "gc-page-size=200" {
				t.Error("unexpected pagination")
			}
			values := []any{}
			if f.present.Load() {
				values = append(values, remoteRecord(testFile, "file.txt", false, int64(len(payload))))
			}
			send(map[string]any{"value": values})
		case "/dav/spaces/" + testFile:
			if r.Header.Get("If-Match") != testTag {
				t.Error("missing If-Match")
				w.WriteHeader(412)
				return
			}
			if value := r.Header.Get("Range"); value != "" {
				var start, end int64
				if _, e := fmt.Sscanf(value, "bytes=%d-%d", &start, &end); e != nil || start < 0 || end < start || end >= int64(len(payload)) || end-start >= rangeChunk || value != fmt.Sprintf("bytes=%d-%d", start, end) {
					t.Error("invalid range request")
					w.WriteHeader(400)
					return
				}
				if start == 0 {
					f.rangeFirst.Add(1)
				} else {
					f.rangeLater.Add(1)
				}
				if mode == "range-fail" && start > 0 {
					w.WriteHeader(503)
					return
				}
				if mode == "range-version" {
					w.WriteHeader(412)
					return
				}
				if mode == "range-redirect" {
					http.Redirect(w, r, "https://other.invalid/", 302)
					return
				}
				w.Header().Set("Content-Type", "application/octet-stream")
				w.Header().Set("OC-FileId", testFile)
				w.Header().Set("ETag", testTag)
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, len(payload)))
				data := payload[start : end+1]
				switch mode {
				case "range-bad-offset":
					w.Header().Set("Content-Range", "bytes 0-0/1")
				case "range-bad-id":
					w.Header().Set("OC-FileId", testFolder)
				case "range-bad-etag":
					w.Header().Set("ETag", `"different"`)
				case "range-duplicate":
					w.Header().Add("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, len(payload)))
				case "range-multipart":
					w.Header().Set("Content-Type", "multipart/byteranges; boundary=fixture")
				case "range-encoding":
					w.Header().Set("Content-Encoding", "gzip")
				case "range-wrong-content":
					data = strings.Repeat("x", len(data))
				case "range-truncated":
					data = data[:len(data)-1]
				case "range-ignored":
					w.Header().Set("Content-Length", strconv.Itoa(len(data)))
					fmt.Fprint(w, data)
					return
				}
				w.Header().Set("Content-Length", strconv.Itoa(len(data)))
				w.WriteHeader(206)
				fmt.Fprint(w, data)
				return
			}
			n := f.reads.Add(1)
			w.Header().Set("OC-FileId", testFile)
			w.Header().Set("ETag", testTag)
			w.Header().Set("Content-Type", "application/octet-stream")
			content := payload
			// The first read is the claim scan, the second is staging,
			// the third is the pre-publication scan.
			if n == 2 {
				switch mode {
				case "bad-content":
					content = strings.Repeat("x", len(payload))
				case "wrong-id":
					w.Header().Set("OC-FileId", testFolder)
				case "stale":
					w.WriteHeader(412)
					return
				case "redirect":
					http.Redirect(w, r, "https://other.invalid/", 302)
					return
				case "collision":
					if e := os.WriteFile(filepath.Join(root, "file.txt"), []byte("winner"), 0600); e != nil {
						t.Error(e)
					}
				case "case-collision":
					if e := os.WriteFile(filepath.Join(root, "FILE.TXT"), []byte("winner"), 0600); e != nil {
						t.Error(e)
					}
				case "root-replaced":
					if e := os.Rename(root, root+".old"); e != nil {
						t.Error(e)
					} else if e = os.Mkdir(root, 0700); e != nil {
						t.Error(e)
					}
				}
			}
			w.Header().Set("Content-Length", fmt.Sprint(len(content)))
			fmt.Fprint(w, content)
		default:
			t.Error("unexpected path")
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}
func preparedDownload(t *testing.T, payload string) (string, SyncProfile, *Journal, *downloadFixture) {
	t.Helper()
	ctx := context.Background()
	dir, p := journalFixture(t)
	if e := os.Chmod(p.LocalRoot, 0700); e != nil {
		t.Fatal(e)
	}
	p.MaxBytes = max(p.MaxBytes, int64(len(payload))+10)
	f := newDownloadFixture(t, payload, p.LocalRoot)
	p.Origin = f.server.URL
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
	}
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	f.present.Store(true)
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	if _, e = j.QueuePlan(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	f.reads.Store(0)
	return dir, p, j, f
}
func TestDevelopmentDownloadPublicationAndRestart(t *testing.T) {
	for _, payload := range []string{"abc", ""} {
		t.Run(fmt.Sprint(len(payload)), func(t *testing.T) {
			ctx := context.Background()
			dir, p, j, f := preparedDownload(t, payload)
			q, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport)
			if e != nil {
				j.Close()
				t.Fatal(e)
			}
			o := q.Operations[0]
			if o.State != "verified" || o.Receipt == nil || o.Receipt.Bytes != int64(len(payload)) || o.Receipt.SHA256 != digestBytes([]byte(payload)) || o.Receipt.LocalRootIdentity != p.LocalIdentity {
				t.Fatal("invalid durable completion")
			}
			if raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || string(raw) != payload {
				t.Fatal("published data differs", e)
			}
			if s, e := os.Stat(filepath.Join(p.LocalRoot, "file.txt")); e != nil || s.Mode().Perm() != 0600 {
				t.Fatal("invalid publication permissions", e)
			}
			if files, e := os.ReadDir(p.LocalRoot); e != nil || len(files) != 1 {
				t.Fatal("unexpected staging files")
			}
			if f.reads.Load() != 3 {
				t.Fatal("missing independent observations", f.reads.Load())
			}
			j.Close()
			j, e = OpenJournal(ctx, dir)
			if e != nil {
				t.Fatal(e)
			}
			defer j.Close()
			got, e := j.ReadQueue(ctx)
			if e != nil || !reflect.DeepEqual(q, got) {
				t.Fatal("restart changed receipt", e)
			}
			if _, e = j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				t.Fatal("duplicate download")
			}
			if f.reads.Load() != 3 {
				t.Fatal("repeated completed transfer")
			}
		})
	}
}
func TestDevelopmentDownloadRefusesUnsafeAttempt(t *testing.T) {
	for _, mode := range []string{"bad-content", "wrong-id", "stale", "redirect", "actor-change", "collision", "case-collision", "root-replaced"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			dir, p, j, f := preparedDownload(t, "abc")
			f.mode.Store(mode)
			if _, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				j.Close()
				t.Fatal("unsafe attempt verified")
			}
			j.Close()
			j, e := OpenJournal(ctx, dir)
			if e != nil {
				t.Fatal(e)
			}
			defer j.Close()
			q, e := j.ReadQueue(ctx)
			if e != nil || q.Operations[0].State != "interrupted" || q.Operations[0].Receipt != nil {
				t.Fatal("failed attempt not fenced", e)
			}
			expected := ""
			name := "file.txt"
			if mode == "collision" {
				expected = "winner"
			}
			if mode == "case-collision" {
				expected = "winner"
				name = "FILE.TXT"
			}
			raw, e := os.ReadFile(filepath.Join(p.LocalRoot, name))
			if expected != "" {
				if e != nil || string(raw) != expected {
					t.Fatal("competing file changed", e)
				}
			} else if !os.IsNotExist(e) {
				t.Fatal("failed attempt published", e)
			}
			if files, e := os.ReadDir(p.LocalRoot); e != nil || len(files) > 1 {
				t.Fatal("unexpected named staging files")
			}
			if mode == "root-replaced" {
				if files, e := os.ReadDir(p.LocalRoot + ".old"); e != nil || len(files) != 0 {
					t.Fatal("renamed root modified", e)
				}
			}
		})
	}
}
func TestDevelopmentDownloadJournalFailureAfterPublication(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedDownload(t, "abc")
	// Fail the receipt transaction only, after the actual publication.
	if _, e := j.db.Exec(`CREATE TRIGGER refuse_completion BEFORE UPDATE ON operation_queue WHEN instr(CAST(NEW.data AS TEXT), '"state":"verified"')>0 BEGIN SELECT RAISE(ABORT,'fixture failure'); END`); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("failed receipt reported success")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "interrupted" {
		t.Fatal("interruption not recovered", e)
	}
	if raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || string(raw) != "abc" {
		t.Fatal("published file not preserved", e)
	}
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
	}
	q, e = j.ReconcileQueue(ctx, testBearer)
	if e != nil || q.Operations[0].State != "review" || q.Operations[0].Observation != "destination-matches-unattributed" || q.Operations[0].Receipt != nil {
		t.Fatal("unattributed completion admitted", e)
	}
}
func TestAtomicPublicationNeverReplaces(t *testing.T) {
	for _, mode := range []string{"file", "symlink", "directory"} {
		t.Run(mode, func(t *testing.T) {
			root := t.TempDir()
			r, _, e := rootOpen(root)
			if e != nil {
				t.Fatal(e)
			}
			defer r.Close()
			fd, e := unix.Openat(int(r.Fd()), ".", unix.O_TMPFILE|unix.O_RDWR|unix.O_CLOEXEC, 0600)
			if e != nil {
				t.Fatal(e)
			}
			f := os.NewFile(uintptr(fd), "fixture-staging")
			defer f.Close()
			if _, e = f.WriteString("abc"); e != nil {
				t.Fatal(e)
			}
			name := filepath.Join(root, "file.txt")
			switch mode {
			case "file":
				e = os.WriteFile(name, []byte("winner"), 0600)
			case "symlink":
				e = os.Symlink("elsewhere", name)
			case "directory":
				e = os.Mkdir(name, 0700)
			}
			if e != nil {
				t.Fatal(e)
			}
			before, e := os.Lstat(name)
			if e != nil {
				t.Fatal(e)
			}
			if e = publishDownload(r, f, "file.txt"); e == nil {
				t.Fatal("replaced existing path")
			}
			after, e := os.Lstat(name)
			if e != nil || !os.SameFile(before, after) {
				t.Fatal("destination replaced")
			}
		})
	}
}
func TestDevelopmentDownloadScopeAndOldSchema(t *testing.T) {
	ctx := context.Background()
	_, p, j, f := preparedDownload(t, "abc")
	defer j.Close()
	for _, origin := range []string{"https://fixture.invalid", "https://localhost:443", "http://127.0.0.1"} {
		if developmentOrigin(origin) {
			t.Fatal("unsafe development origin", origin)
		}
	}
	if e := os.Chmod(p.LocalRoot, 0755); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("nonprivate root admitted")
	}
	if e := os.Chmod(p.LocalRoot, 0700); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentDownload(ctx, testBearer, 2, f.server.Client().Transport); e == nil {
		t.Fatal("wrong operation admitted")
	}
	if f.reads.Load() != 0 {
		t.Fatal("denied attempt accessed server")
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "queued" {
		t.Fatal("denied attempt claimed", e)
	}
	q.Mode = "create-only-not-executable"
	raw, _ := json.Marshal(q)
	if _, e = j.db.Exec("UPDATE operation_queue SET data=?,digest=?; PRAGMA user_version=2", raw, digestBytes(raw)); e != nil {
		t.Fatal(e)
	}
	j.version = 2
	if _, e = j.ReadQueue(ctx); e != nil {
		t.Fatal("old queue unreadable", e)
	}
	if _, e = j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("old schema execution admitted")
	}
}

func TestIndependentPublicationReadbackRejectsChangedContent(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	if e := os.Chmod(root, 0700); e != nil {
		t.Fatal(e)
	}
	r, st, e := rootOpen(root)
	if e != nil {
		t.Fatal(e)
	}
	defer r.Close()
	fd, e := unix.Openat(int(r.Fd()), ".", unix.O_TMPFILE|unix.O_RDWR|unix.O_CLOEXEC, 0600)
	if e != nil {
		t.Fatal(e)
	}
	f := os.NewFile(uintptr(fd), "fixture-staging")
	defer f.Close()
	if e = f.Chmod(0600); e != nil {
		t.Fatal(e)
	}
	if _, e = f.WriteString("abc"); e != nil {
		t.Fatal(e)
	}
	if e = publishDownload(r, f, "file.txt"); e != nil {
		t.Fatal(e)
	}
	if _, e = f.WriteAt([]byte("bad"), 0); e != nil {
		t.Fatal(e)
	}
	p := SyncProfile{LocalRoot: root, LocalIdentity: rootIdentity(st)}
	o := Operation{Path: "file.txt", Size: 3, SHA256: digestBytes([]byte("abc"))}
	if _, e = verifyPublication(ctx, p, r, f, o); e == nil {
		t.Fatal("independent readback admitted changed bytes")
	}
	if raw, e := os.ReadFile(filepath.Join(root, "file.txt")); e != nil || string(raw) != "bad" {
		t.Fatal("failed readback removed or changed file", e)
	}
}
