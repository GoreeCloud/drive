// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestUploadProgressAcknowledgedFinalRecovery(t *testing.T) {
	ctx := context.Background()
	dir, p, j, f := preparedUpload(t, []byte("abc"))
	if _, e := j.db.Exec("CREATE TRIGGER refuse_upload_cleanup BEFORE DELETE ON upload_progress BEGIN SELECT RAISE(ABORT,'fixture refusal'); END"); e != nil {
		t.Fatal(e)
	}
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("receipt failure reported success")
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	progress, e := j.UploadProgress(ctx)
	if e != nil || progress.Phase != "final-acknowledged" || progress.Acknowledged != 3 || progress.RemoteID != fixtureUploaded || progress.CapabilitySHA256 != digestBytes([]byte(fixtureCapability)) {
		t.Fatalf("progress %+v %v", progress, e)
	}
	raw, e := json.Marshal(progress)
	if e != nil || bytes.Contains(raw, []byte(fixtureCapability)) || bytes.Contains(raw, []byte(testBearer)) {
		t.Fatal("credential persisted")
	}
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		return scanProfileWithTransport(ctx, p, token, f.server.Client().Transport)
	}
	if _, e = j.ConfirmAcknowledgedUpload(ctx, testBearer, 1); e == nil {
		t.Fatal("failed cleanup recovered")
	}
	if _, e = j.db.Exec("DROP TRIGGER refuse_upload_cleanup"); e != nil {
		t.Fatal(e)
	}
	q, e := j.ConfirmAcknowledgedUpload(ctx, testBearer, 1)
	if e != nil || q.Operations[0].State != "verified" || q.Operations[0].UploadReceipt == nil || q.Operations[0].Observation != "" {
		t.Fatal("final acknowledgement not confirmed", e)
	}
	if progress, e = j.UploadProgress(ctx); e != nil || progress.Operation != 0 {
		t.Fatal("progress not retired", e)
	}
	if _, e = j.ConfirmAcknowledgedUpload(ctx, testBearer, 1); e == nil {
		t.Fatal("confirmation repeated")
	}
	if _, e = j.AdvanceBaseline(ctx, testBearer); e != nil {
		t.Fatal("baseline advance", e)
	}
	if data, e := os.ReadFile(filepath.Join(p.LocalRoot, "file.txt")); e != nil || string(data) != "abc" {
		t.Fatal("source changed", e)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.post != 1 || f.patch != 1 || f.head != 1 || !f.published {
		t.Fatal("recovery sent remote mutation")
	}
}
func TestUploadProgressAmbiguousMutationFenced(t *testing.T) {
	for _, scenario := range []struct {
		mode, phase     string
		offset, pending int64
	}{
		{"lost-post", "initiation-pending", 0, 0},
		{"nonzero-head", "session-issued", 0, 0},
		{"lost-patch", "patch-pending", 0, 3},
		{"lost-final", "patch-pending", 0, 3},
	} {
		t.Run(scenario.mode, func(t *testing.T) {
			ctx := context.Background()
			dir, _, j, f := preparedUpload(t, []byte("abc"))
			f.mu.Lock()
			f.mode = scenario.mode
			f.mu.Unlock()
			if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				t.Fatal("ambiguous mutation accepted")
			}
			j.Close()
			j, e := OpenJournal(ctx, dir)
			if e != nil {
				t.Fatal(e)
			}
			defer j.Close()
			p, e := j.UploadProgress(ctx)
			if e != nil || p.Phase != scenario.phase || p.Acknowledged != scenario.offset || p.PendingEnd != scenario.pending {
				t.Fatalf("progress %+v %v", p, e)
			}
			if _, e = j.ConfirmAcknowledgedUpload(ctx, testBearer, 1); e == nil {
				t.Fatal("uncertain write attributed")
			}
			if _, e = j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
				t.Fatal("uncertain write replayed")
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			if f.post != 1 || f.patch > 1 {
				t.Fatal("mutation repeated")
			}
		})
	}
}
func TestUploadProgressPrefixAndCorruption(t *testing.T) {
	ctx := context.Background()
	dir, _, j, f := preparedUpload(t, bytes.Repeat([]byte("a"), uploadChunk+3))
	f.mu.Lock()
	f.mode = "source-change"
	f.mu.Unlock()
	if _, e := j.runDevelopmentUpload(ctx, testBearer, 1, f.server.Client().Transport); e == nil {
		t.Fatal("changed source accepted")
	}
	p, e := j.UploadProgress(ctx)
	if e != nil || p.Phase != "acknowledged" || p.Acknowledged != uploadChunk || p.PendingEnd != uploadChunk || p.RemoteID != fixtureUploaded {
		t.Fatal("prefix evidence missing", e)
	}
	p.PendingEnd++
	raw, _ := json.Marshal(p)
	if _, e = j.db.Exec("UPDATE upload_progress SET data=?,digest=?", raw, digestBytes(raw)); e != nil {
		t.Fatal(e)
	}
	j.Close()
	if j, e = OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("semantically corrupt checkpoint admitted")
	}
}
