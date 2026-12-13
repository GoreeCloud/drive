// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"encoding/pem"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestResumeChild(t *testing.T) {
	dir := os.Getenv("GC_RESUME_FIXTURE_DIR")
	if dir == "" {
		return
	}
	j, e := OpenJournal(context.Background(), dir)
	if e != nil {
		os.Exit(41)
	}
	if _, e = j.RunResumableDownload(context.Background(), testBearer, 1); e == nil {
		os.Exit(42)
	}
	p, e := j.DownloadProgress(context.Background())
	if e != nil || p.Bytes != rangeChunk {
		os.Exit(43)
	}
	// No normal database close or application cleanup.
	os.Exit(0)
}
func TestResumableDownloadAcrossProcessRestart(t *testing.T) {
	ctx := context.Background()
	payload := strings.Repeat("a", rangeChunk) + "last bytes"
	dir, p, j, f := preparedDownload(t, payload)
	j.Close()
	f.mode.Store("range-fail")
	cert := filepath.Join(t.TempDir(), "ca.pem")
	if e := os.WriteFile(cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: f.server.Certificate().Raw}), 0600); e != nil {
		t.Fatal(e)
	}
	child := exec.Command(os.Args[0], "-test.run=^TestResumeChild$")
	child.Env = append(os.Environ(), "GC_RESUME_FIXTURE_DIR="+dir, "SSL_CERT_FILE="+cert, "SSL_CERT_DIR="+t.TempDir())
	if output, e := child.CombinedOutput(); e != nil {
		t.Fatalf("child failure %v: %s", e, output)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
	}
	progress, e := j.DownloadProgress(ctx)
	if e != nil || progress != (DownloadProgress{1, rangeChunk, int64(len(payload)), 1}) {
		t.Fatalf("progress %+v %v", progress, e)
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "queued" {
		t.Fatal("read-only staging claimed publication", e)
	}
	if _, e = os.Stat(filepath.Join(p.LocalRoot, "file.txt")); !os.IsNotExist(e) {
		t.Fatal("partial destination visible")
	}
	if _, e = j.runDevelopmentDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("ordinary download bypassed checkpoint")
	}
	f.mode.Store("")
	q, e = j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport)
	if e != nil || q.Operations[0].State != "verified" || q.Operations[0].Receipt == nil {
		t.Fatal("resume failed", e)
	}
	if f.rangeFirst.Load() != 1 || f.rangeLater.Load() != 2 {
		t.Fatal("previous range replayed", f.rangeFirst.Load(), f.rangeLater.Load())
	}
	raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt"))
	if e != nil || string(raw) != payload {
		t.Fatal("published content wrong", e)
	}
	if progress, e = j.DownloadProgress(ctx); e != nil || progress.Bytes != 0 {
		t.Fatal("receipt did not clear staging", e)
	}
	if _, e = j.AdvanceBaseline(ctx, testBearer); e != nil {
		t.Fatal("batch advance after resume", e)
	}
}
func TestResumableDownloadRejectsInvalidRangeResponses(t *testing.T) {
	for _, mode := range []string{"range-version", "range-redirect", "range-bad-offset", "range-bad-id", "range-bad-etag", "range-duplicate", "range-multipart", "range-encoding", "range-truncated", "range-ignored"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			_, p, j, f := preparedDownload(t, "abc")
			defer j.Close()
			f.mode.Store(mode)
			if _, e := j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				t.Fatal("invalid range admitted")
			}
			if progress, e := j.DownloadProgress(ctx); e != nil || progress.Bytes != 0 {
				t.Fatal("invalid range persisted", e)
			}
			if q, e := j.ReadQueue(ctx); e != nil || q.Operations[0].State != "queued" {
				t.Fatal("invalid range claimed", e)
			}
			if _, e := os.Stat(filepath.Join(p.LocalRoot, "file.txt")); !os.IsNotExist(e) {
				t.Fatal("unexpected file")
			}
		})
	}
}
func TestResumableDownloadWholeDigestAndCheckpointCorruption(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedDownload(t, "abc")
	f.mode.Store("range-wrong-content")
	if _, e := j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("wrong whole digest accepted")
	}
	if progress, e := j.DownloadProgress(ctx); e != nil || progress.Bytes != 3 {
		t.Fatal("diagnostic staging lost", e)
	}
	if _, e := os.Stat(filepath.Join(p.LocalRoot, "file.txt")); !os.IsNotExist(e) {
		t.Fatal("wrong content published")
	}
	if _, e := j.db.Exec("UPDATE download_chunks SET data=?", []byte("bad")); e != nil {
		t.Fatal(e)
	}
	j.Close()
	if reopened, e := OpenJournal(ctx, dir); e == nil {
		reopened.Close()
		t.Fatal("corrupt checkpoint admitted")
	}
}
func TestResumableDownloadReceiptCleanupAtomic(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedDownload(t, "abc")
	if _, e := j.db.Exec("CREATE TRIGGER refuse_chunk_cleanup BEFORE DELETE ON download_chunks BEGIN SELECT RAISE(ABORT,'fixture refusal'); END"); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("failed cleanup reported success")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "interrupted" || q.Operations[0].Receipt != nil {
		t.Fatal("uncertain publication not fenced", e)
	}
	if progress, e := j.DownloadProgress(ctx); e != nil || progress.Bytes != 3 {
		t.Fatal("checkpoint lost", e)
	}
	if raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || string(raw) != "abc" {
		t.Fatal("published file lost", e)
	}
	if _, e = j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("uncertain publication retried")
	}
}
func TestResumeRefusesChangedViewAndOldSchema(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedDownload(t, strings.Repeat("a", rangeChunk)+"z")
	f.mode.Store("range-fail")
	if _, e := j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("fixture failure not observed")
	}
	f.mode.Store("")
	if e := os.WriteFile(filepath.Join(p.LocalRoot, "file.txt"), []byte("winner"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runResumableDownload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("changed destination accepted")
	}
	if f.rangeLater.Load() != 1 {
		t.Fatal("range requested despite changed view")
	}
	if raw, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || string(raw) != "winner" {
		t.Fatal("competing file modified")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	// A schema-five journal has no supported resumable operation.
	j.version = 5
	if _, e = j.RunResumableDownload(ctx, testBearer, 1); e == nil {
		t.Fatal("old schema resumed")
	}
}
