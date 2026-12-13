// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
)

const fixtureCapability = "/data/fixture.header.signature"
const fixtureUploaded = testSpace + "!uploaded"

type uploadFixture struct {
	server                  *httptest.Server
	mu                      sync.Mutex
	content                 []byte
	expected                []byte
	published               bool
	mode                    string
	post, head, patch, read int
}

func newUploadFixture(t *testing.T, expected []byte, root string) *uploadFixture {
	t.Helper()
	f := &uploadFixture{expected: expected}
	f.server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		cap := r.URL.Path == fixtureCapability
		auth := r.Header.Get("Authorization")
		if (cap && auth != "") || (!cap && auth != "Bearer "+testBearer) || r.Header.Get("Cookie") != "" || r.Header.Get("Accept-Encoding") != "identity" || r.Header.Get("X-HTTP-Method-Override") != "" {
			t.Error("incorrect credential or request scope")
			w.WriteHeader(403)
			return
		}
		base := "/graph/v1.0/drives/" + testSpace + "/items/" + testRoot
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if json.NewEncoder(w).Encode(v) != nil {
				t.Error("fixture encode failed")
			}
		}
		switch r.URL.Path {
		case "/graph/v1.0/me":
			actor := "fixture-user"
			if f.mode == "actor-change" && f.published {
				actor = "changed-user"
			}
			send(map[string]any{"id": actor})
		case base:
			send(remoteRecord(testRoot, "root", true, 0))
		case base + "/children":
			values := []any{}
			if f.published {
				id := fixtureUploaded
				if f.mode == "readback-id" {
					id = testFile
				}
				values = append(values, remoteRecord(id, "file.txt", false, int64(len(f.expected))))
			}
			send(map[string]any{"value": values})
		case base + "/createUploadSession":
			f.post++
			if r.Method != "POST" || r.Header.Get("If-None-Match") != "*" || r.Header.Get("Content-Type") != "application/json" {
				t.Error("missing exclusive initiation")
				w.WriteHeader(400)
				return
			}
			var request struct {
				Item struct {
					Name     string `json:"name"`
					Size     int    `json:"fileSize"`
					Conflict string `json:"@microsoft.graph.conflictBehavior"`
				} `json:"item"`
			}
			if json.NewDecoder(r.Body).Decode(&request) != nil || request.Item.Name != "file.txt" || request.Item.Size != len(f.expected) || request.Item.Conflict != "fail" {
				t.Error("invalid initiation body")
				w.WriteHeader(400)
				return
			}
			if f.mode == "conflict" {
				w.WriteHeader(412)
				return
			}
			if f.mode == "lost-post" {
				w.WriteHeader(503)
				return
			}
			if f.mode == "duplicate-receipt" {
				fmt.Fprintf(w, `{"uploadUrl":"%s","uploadUrl":"%s","protocol":"tus","uploadLength":%d}`, fixtureCapability, fixtureCapability, len(f.expected))
				return
			}
			path := fixtureCapability
			if f.mode == "foreign-capability" {
				path = "https://other.invalid/data/a.b.c"
			}
			send(map[string]any{"uploadUrl": path, "protocol": "tus", "uploadLength": len(f.expected)})
		case fixtureCapability:
			if r.Header.Get("Tus-Resumable") != "1.0.0" {
				t.Error("missing TUS version")
				w.WriteHeader(400)
				return
			}
			w.Header().Set("Tus-Resumable", "1.0.0")
			switch r.Method {
			case "HEAD":
				f.head++
				offset := len(f.content)
				if f.mode == "nonzero-head" {
					offset = 1
				}
				w.Header().Set("Upload-Offset", strconv.Itoa(offset))
				w.Header().Set("Upload-Length", strconv.Itoa(len(f.expected)))
			case "PATCH":
				f.patch++
				if r.Header.Get("Upload-Offset") != strconv.Itoa(len(f.content)) || r.Header.Get("Content-Type") != "application/offset+octet-stream" || r.ContentLength < 1 || r.ContentLength > uploadChunk {
					t.Error("invalid chunk")
					w.WriteHeader(400)
					return
				}
				b, e := io.ReadAll(io.LimitReader(r.Body, uploadChunk+1))
				if e != nil || len(b) != int(r.ContentLength) || len(f.content)+len(b) > len(f.expected) || !bytes.Equal(b, f.expected[len(f.content):len(f.content)+len(b)]) {
					t.Error("wrong upload bytes")
					w.WriteHeader(400)
					return
				}
				f.content = append(f.content, b...)
				if f.mode == "source-change" && f.patch == 1 {
					if e := os.WriteFile(filepath.Join(root, "file.txt"), bytes.Repeat([]byte("x"), len(f.expected)), 0600); e != nil {
						t.Error(e)
					}
				}
				if f.mode == "expired" {
					w.WriteHeader(410)
					return
				}
				if f.mode == "lost-patch" {
					w.WriteHeader(503)
					return
				}
				if len(f.content) == len(f.expected) {
					f.published = true
				}
				if f.mode == "lost-final" && f.published {
					w.WriteHeader(503)
					return
				}
				offset := len(f.content)
				if f.mode == "bad-offset" {
					offset--
				}
				id := fixtureUploaded
				if f.mode == "cross-space" {
					id = "other$space!file"
				}
				if f.mode == "changed-id" && f.patch > 1 {
					id = testFile
				}
				if f.mode == "root-id" {
					id = testRoot
				}
				w.Header().Set("OC-FileId", id)
				w.Header().Set("Upload-Offset", strconv.Itoa(offset))
				w.WriteHeader(204)
			default:
				t.Error("unexpected TUS method")
				w.WriteHeader(400)
			}
		case "/dav/spaces/" + fixtureUploaded, "/dav/spaces/" + testFile:
			f.read++
			if !f.published || r.Header.Get("If-Match") != testTag {
				t.Error("unconditional or unpublished read")
				w.WriteHeader(412)
				return
			}
			content := f.content
			if f.mode == "bad-readback" {
				content = bytes.Repeat([]byte("z"), len(content))
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("OC-FileId", strings.TrimPrefix(r.URL.Path, "/dav/spaces/"))
			w.Header().Set("ETag", testTag)
			w.Header().Set("Content-Length", strconv.Itoa(len(content)))
			w.Write(content)
		default:
			t.Error("unexpected route")
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}
func preparedUpload(t *testing.T, content []byte) (string, SyncProfile, *Journal, *uploadFixture) {
	t.Helper()
	ctx := context.Background()
	dir, p := journalFixture(t)
	if e := os.Chmod(p.LocalRoot, 0700); e != nil {
		t.Fatal(e)
	}
	p.MaxBytes = int64(len(content)) + 10
	f := newUploadFixture(t, content, p.LocalRoot)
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
	if e = os.WriteFile(filepath.Join(p.LocalRoot, "file.txt"), content, 0600); e != nil {
		j.Close()
		t.Fatal(e)
	}
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	if _, e = j.QueuePlan(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	return dir, p, j, f
}
func TestDevelopmentUploadVerifiedReceiptAndRestart(t *testing.T) {
	ctx := context.Background()
	content := bytes.Repeat([]byte("a"), uploadChunk+3)
	dir, p, j, f := preparedUpload(t, content)
	q, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport)
	if e != nil {
		j.Close()
		t.Fatal(e)
	}
	o := q.Operations[0]
	if o.State != "verified" || o.Receipt != nil || o.UploadReceipt == nil || o.UploadReceipt.RemoteID != fixtureUploaded || o.UploadReceipt.RemoteETag != testTag || o.UploadReceipt.LocalRootIdentity != p.LocalIdentity || o.UploadReceipt.Bytes != int64(len(content)) || o.UploadReceipt.SHA256 != digestBytes(content) {
		t.Fatal("invalid receipt")
	}
	f.mu.Lock()
	if !f.published || !bytes.Equal(f.content, content) || f.post != 1 || f.head != 1 || f.patch != 2 || f.read != 1 {
		t.Error("unexpected transfer sequence")
	}
	f.mu.Unlock()
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	got, e := j.ReadQueue(ctx)
	if e != nil || !reflect.DeepEqual(q, got) {
		t.Fatal("receipt changed", e)
	}
	if _, e = j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("duplicate upload admitted")
	}
	raw, e := json.Marshal(got)
	if e != nil || bytes.Contains(raw, []byte(testBearer)) || bytes.Contains(raw, []byte(fixtureCapability)) {
		t.Fatal("credential persisted")
	}
	if raw, e = os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || !bytes.Equal(raw, content) {
		t.Fatal("local source changed", e)
	}
}
func TestDevelopmentUploadAmbiguousAndUnsafeResponses(t *testing.T) {
	for _, mode := range []string{"conflict", "lost-post", "duplicate-receipt", "foreign-capability", "nonzero-head", "bad-offset", "cross-space", "root-id", "changed-id", "expired", "lost-patch", "lost-final", "bad-readback", "readback-id", "actor-change", "source-change"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			content := bytes.Repeat([]byte("a"), uploadChunk+3)
			dir, _, j, f := preparedUpload(t, content)
			f.mu.Lock()
			f.mode = mode
			f.mu.Unlock()
			if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				j.Close()
				t.Fatal("unsafe upload verified")
			}
			j.Close()
			j, e := OpenJournal(ctx, dir)
			if e != nil {
				t.Fatal(e)
			}
			defer j.Close()
			q, e := j.ReadQueue(ctx)
			if e != nil || q.Operations[0].State != "interrupted" || q.Operations[0].UploadReceipt != nil {
				t.Fatal("failed upload not fenced", e)
			}
			if _, e = j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				t.Fatal("interrupted upload repeated")
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			if f.post != 1 || f.head > 1 || f.patch > 2 {
				t.Fatal("unexpected retry")
			}
			if (mode == "conflict" || mode == "lost-post" || mode == "duplicate-receipt" || mode == "foreign-capability") && (f.head != 0 || f.patch != 0) {
				t.Fatal("invalid receipt dispatched")
			}
			if mode == "nonzero-head" && f.patch != 0 {
				t.Fatal("nonzero head accepted")
			}
			if mode == "source-change" && f.patch != 1 {
				t.Fatal("changed source dispatched")
			}
		})
	}
}
func TestDevelopmentUploadFailedReceiptPreservesRemote(t *testing.T) {
	ctx := context.Background()
	dir, _, j, f := preparedUpload(t, []byte("abc"))
	if _, e := j.db.Exec(`CREATE TRIGGER refuse_upload_receipt BEFORE UPDATE ON operation_queue WHEN instr(CAST(NEW.data AS TEXT), '"state":"verified"')>0 BEGIN SELECT RAISE(ABORT,'fixture failure'); END`); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("failed receipt reported success")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
	}
	q, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || q.Operations[0].State != "review" || q.Operations[0].Observation != "destination-matches-unattributed" || q.Operations[0].UploadReceipt != nil {
		t.Fatal("uncertain completion attributed", e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.published || string(f.content) != "abc" || f.post != 1 || f.patch != 1 {
		t.Fatal("remote bytes or transfer count changed")
	}
}
func TestDevelopmentUploadScopeAndSchema(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedUpload(t, []byte("abc"))
	if e := os.Chmod(p.LocalRoot, 0755); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("unsafe root accepted")
	}
	if e := os.Chmod(p.LocalRoot, 0700); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport); e == nil {
		t.Fatal("wrong operation accepted")
	}
	if _, e := j.db.Exec("PRAGMA user_version=3"); e != nil {
		t.Fatal(e)
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	if _, e = j.ReadQueue(ctx); e != nil {
		t.Fatal("old queue unreadable", e)
	}
	if _, e = j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("old queue uploaded")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.post != 0 || f.patch != 0 {
		t.Fatal("denied attempt dispatched")
	}
}
