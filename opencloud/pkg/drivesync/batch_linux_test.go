// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
)

type batchFile struct{ ID, Tag, Content string }
type batchFixture struct {
	mu                         sync.Mutex
	server                     *httptest.Server
	files                      map[string]batchFile
	uploadName, uploadContent  string
	uploadSize, posts, patches int
}

func newBatchFixture(t *testing.T) *batchFixture {
	t.Helper()
	f := &batchFixture{files: map[string]batchFile{}}
	f.server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		base := "/graph/v1.0/drives/" + testSpace + "/items/" + testRoot
		capability := "/data/fixture.batch.signature"
		expected := "Bearer " + testBearer
		if r.URL.Path == capability {
			expected = ""
		}
		if r.Header.Get("Authorization") != expected || r.Header.Get("Cookie") != "" {
			t.Error("credential scope")
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if json.NewEncoder(w).Encode(v) != nil {
				t.Error("fixture encode")
			}
		}
		switch r.URL.Path {
		case "/graph/v1.0/me":
			send(map[string]any{"id": "fixture-user"})
		case base:
			send(remoteRecord(testRoot, "root", true, 0))
		case base + "/children":
			names := []string{}
			for name := range f.files {
				names = append(names, name)
			}
			sort.Slice(names, func(i, j int) bool { return f.files[names[i]].ID < f.files[names[j]].ID })
			entries := []any{}
			for _, name := range names {
				file := f.files[name]
				rec := remoteRecord(file.ID, name, false, int64(len(file.Content)))
				rec["eTag"] = file.Tag
				entries = append(entries, rec)
			}
			send(map[string]any{"value": entries})
		case base + "/createUploadSession":
			if r.Method != "POST" || r.Header.Get("If-None-Match") != "*" {
				t.Error("exclusive initiation required")
				w.WriteHeader(400)
				return
			}
			var body struct {
				Item struct {
					Name     string `json:"name"`
					Size     int    `json:"fileSize"`
					Conflict string `json:"@microsoft.graph.conflictBehavior"`
				} `json:"item"`
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.Item.Conflict != "fail" || body.Item.Size < 1 {
				t.Error("invalid initiation")
				w.WriteHeader(400)
				return
			}
			if _, ok := f.files[body.Item.Name]; ok {
				w.WriteHeader(412)
				return
			}
			f.posts++
			f.uploadName = body.Item.Name
			f.uploadSize = body.Item.Size
			f.uploadContent = ""
			send(map[string]any{"uploadUrl": capability, "protocol": "tus", "uploadLength": f.uploadSize})
		case capability:
			if r.Header.Get("Tus-Resumable") != "1.0.0" {
				t.Error("missing TUS")
				w.WriteHeader(400)
				return
			}
			w.Header().Set("Tus-Resumable", "1.0.0")
			switch r.Method {
			case "HEAD":
				w.Header().Set("Upload-Length", strconv.Itoa(f.uploadSize))
				w.Header().Set("Upload-Offset", strconv.Itoa(len(f.uploadContent)))
			case "PATCH":
				raw, e := io.ReadAll(io.LimitReader(r.Body, uploadChunk+1))
				if e != nil || r.Header.Get("Upload-Offset") != strconv.Itoa(len(f.uploadContent)) || len(raw) > uploadChunk || len(f.uploadContent)+len(raw) > f.uploadSize {
					t.Error("invalid patch")
					w.WriteHeader(400)
					return
				}
				f.patches++
				f.uploadContent += string(raw)
				id := testSpace + "!upload-" + strconv.Itoa(f.posts)
				if len(f.uploadContent) == f.uploadSize {
					if _, ok := f.files[f.uploadName]; ok {
						w.WriteHeader(412)
						return
					}
					f.files[f.uploadName] = batchFile{id, testTag, f.uploadContent}
				}
				w.Header().Set("Upload-Offset", strconv.Itoa(len(f.uploadContent)))
				w.Header().Set("OC-FileId", id)
				w.WriteHeader(204)
			default:
				t.Error("unexpected mutation")
				w.WriteHeader(400)
			}
		default:
			if r.Method != "GET" || !strings.HasPrefix(r.URL.Path, "/dav/spaces/") {
				t.Error("unexpected request")
				w.WriteHeader(404)
				return
			}
			for _, file := range f.files {
				if r.URL.Path == "/dav/spaces/"+file.ID {
					if r.Header.Get("If-Match") != file.Tag {
						w.WriteHeader(412)
						return
					}
					w.Header().Set("Content-Type", "application/octet-stream")
					w.Header().Set("OC-FileId", file.ID)
					w.Header().Set("ETag", file.Tag)
					w.Header().Set("Content-Length", strconv.Itoa(len(file.Content)))
					fmt.Fprint(w, file.Content)
					return
				}
			}
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}
func (f *batchFixture) scan(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
	return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
}
func (f *batchFixture) add(name, id, content string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.files[name] = batchFile{testSpace + "!" + id, testTag, content}
}
func setupBatch(t *testing.T) (string, SyncProfile, *Journal, *batchFixture) {
	t.Helper()
	ctx := context.Background()
	dir, p := journalFixture(t)
	p.MaxBytes = 1024
	if e := os.Chmod(p.LocalRoot, 0700); e != nil {
		t.Fatal(e)
	}
	f := newBatchFixture(t)
	p.Origin = f.server.URL
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = f.scan
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	return dir, p, j, f
}
func admitMixed(t *testing.T, j *Journal, p SyncProfile, f *batchFixture) {
	t.Helper()
	f.add("a-download", "remote-a", "remote-data")
	writeFixture(t, filepath.Join(p.LocalRoot, "b-upload"), "local-data")
	if _, e := j.RecordPlan(context.Background(), testBearer); e != nil {
		t.Fatal(e)
	}
	q, e := j.QueuePlan(context.Background(), testBearer)
	if e != nil || len(q.Operations) != 2 || q.Operations[0].Action != "download-create" || q.Operations[1].Action != "upload-create" {
		t.Fatal("mixed batch admission", e)
	}
}
func TestOrderedMixedBatchAndSecondCycle(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := setupBatch(t)
	admitMixed(t, j, p, f)
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport); e == nil {
		t.Fatal("out of order upload admitted")
	}
	if _, e := j.AdvanceBaseline(ctx, testBearer); e == nil {
		t.Fatal("unfinished batch advanced")
	}
	first, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport)
	if e != nil || first.Operations[0].State != "verified" || first.Operations[1].State != "queued" {
		t.Fatal("first transfer", e)
	}
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = f.scan
	if q, e := j.ReadQueue(ctx); e != nil || !reflect.DeepEqual(first, q) {
		t.Fatal("prefix not recovered", e)
	}
	second, e := j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport)
	if e != nil || second.Operations[0].State != "verified" || second.Operations[1].State != "verified" {
		t.Fatal("second transfer", e)
	}
	if _, e = j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("verified transfer repeated")
	}
	if raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "a-download")); e != nil || string(raw) != "remote-data" {
		t.Fatal("download wrong", e)
	}
	f.mu.Lock()
	uploaded := f.files["b-upload"]
	posts := f.posts
	f.mu.Unlock()
	if uploaded.Content != "local-data" || posts != 1 {
		t.Fatal("upload wrong")
	}
	before, _, e := j.baseline(ctx)
	if e != nil {
		t.Fatal(e)
	}
	summary, e := j.AdvanceBaseline(ctx, testBearer)
	if e != nil || summary.Cycle != 1 || summary.VerifiedOperations != 2 || summary.BaselineBeforeSHA256 != digestBytes(before) {
		t.Fatal("advance", e)
	}
	record, e := j.ReadBatch(ctx, 1)
	if e != nil || !reflect.DeepEqual(record.Queue, second) || len(record.Plans) != 1 || digestBytes(record.BaselineAfter) != summary.BaselineAfterSHA256 {
		t.Fatal("archive", e)
	}
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = f.scan
	if history, e := j.BatchHistory(ctx); e != nil || len(history) != 1 || history[0] != summary {
		t.Fatal("archive restart", e)
	}
	if _, e = j.ReadQueue(ctx); e == nil {
		t.Fatal("active queue retained")
	}
	if status, e := j.Status(ctx); e != nil || status.Generation != 0 || !status.Baseline {
		t.Fatal("active cycle not reset", e)
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "c-upload"), "second-cycle")
	plan, e := j.RecordPlan(ctx, testBearer)
	if e != nil || plan.Generation != 1 || plan.Plan.ReviewCount != 0 {
		t.Fatal("second plan", e)
	}
	if _, e = j.QueuePlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e = j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e != nil {
		t.Fatal(e)
	}
	next, e := j.AdvanceBaseline(ctx, testBearer)
	if e != nil || next.Cycle != 2 || next.BaselineBeforeSHA256 != summary.BaselineAfterSHA256 {
		t.Fatal("second advance", e)
	}
	if history, e := j.BatchHistory(ctx); e != nil || len(history) != 2 || history[0] != summary || history[1] != next {
		t.Fatal("history chain", e)
	}
}
func TestBatchPriorReceiptIdentityFence(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := setupBatch(t)
	admitMixed(t, j, p, f)
	if _, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e != nil {
		t.Fatal(e)
	}
	// Replace the verified inode with identical bytes. A matching hash is
	// not sufficient to attribute the earlier publication to this inode.
	path := filepath.Join(p.LocalRoot, "a-download")
	tmp := filepath.Join(p.LocalRoot, "replacement")
	writeFixture(t, tmp, "remote-data")
	if e := os.Rename(tmp, path); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport); e == nil {
		t.Fatal("prior receipt substitution accepted")
	}
	f.mu.Lock()
	posts := f.posts
	f.mu.Unlock()
	if posts != 0 {
		t.Fatal("upload dispatched")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "verified" || q.Operations[1].State != "interrupted" {
		t.Fatal("restart did not preserve prefix/fence", e)
	}
	j.scan = f.scan
	if _, e = j.AdvanceBaseline(ctx, testBearer); e == nil {
		t.Fatal("interrupted batch advanced")
	}
	if _, e = j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport); e == nil {
		t.Fatal("interrupted attempt retried")
	}
}
func TestBatchAdvanceRefusesDriftAndRollsBackAtomically(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := setupBatch(t)
	admitMixed(t, j, p, f)
	if _, e := j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e != nil {
		t.Fatal(e)
	}
	q, e := j.runDevelopmentUpload(ctx, testBearer, 2, f.server.Client().Transport)
	if e != nil {
		t.Fatal(e)
	}
	base, hash, e := j.baseline(ctx)
	if e != nil {
		t.Fatal(e)
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "b-upload"), "changed")
	if _, e = j.AdvanceBaseline(ctx, testBearer); e == nil {
		t.Fatal("drift accepted")
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "b-upload"), "local-data")
	// Inject a failure after the archive insert, baseline replacement and
	// queue deletion, but before commit. All prior records must survive.
	if _, e = j.db.Exec("CREATE TRIGGER refuse_archive BEFORE DELETE ON plans BEGIN SELECT RAISE(ABORT,'fixture failure'); END"); e != nil {
		t.Fatal(e)
	}
	if _, e = j.AdvanceBaseline(ctx, testBearer); e == nil {
		t.Fatal("failed archive reported success")
	}
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = f.scan
	if history, e := j.BatchHistory(ctx); e != nil || len(history) != 0 {
		t.Fatal("partial archive survived", e)
	}
	if got, h, e := j.baseline(ctx); e != nil || h != hash || string(got) != string(base) {
		t.Fatal("baseline changed", e)
	}
	if got, e := j.ReadQueue(ctx); e != nil || !reflect.DeepEqual(got, q) {
		t.Fatal("queue lost", e)
	}
	if _, e = j.db.Exec("DROP TRIGGER refuse_archive"); e != nil {
		t.Fatal(e)
	}
	if _, e = j.AdvanceBaseline(ctx, testBearer); e != nil {
		t.Fatal("archive retry failed", e)
	}
}
func TestBatchCapacityAndCorruptHistory(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := setupBatch(t)
	for cycle := 1; cycle <= MaxCompletedBatches; cycle++ {
		writeFixture(t, filepath.Join(p.LocalRoot, fmt.Sprintf("file-%d", cycle)), "abc")
		if _, e := j.RecordPlan(ctx, testBearer); e != nil {
			t.Fatal(e)
		}
		if _, e := j.QueuePlan(ctx, testBearer); e != nil {
			t.Fatal(e)
		}
		if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e != nil {
			t.Fatal(e)
		}
		if summary, e := j.AdvanceBaseline(ctx, testBearer); e != nil || summary.Cycle != cycle {
			t.Fatal("cycle", e)
		}
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "overflow"), "abc")
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, testBearer); e == nil {
		t.Fatal("archive limit ignored")
	}
	if _, e := j.db.Exec("UPDATE completed_batches SET data=? WHERE cycle=1", []byte("{}")); e != nil {
		t.Fatal(e)
	}
	j.Close()
	if j, e := OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("corrupt archive admitted")
	}
}
