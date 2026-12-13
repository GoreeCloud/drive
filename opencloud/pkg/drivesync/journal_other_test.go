// SPDX-License-Identifier: Apache-2.0
//go:build !linux || !cgo

package drivesync

import (
	"context"
	"errors"
	"testing"
)

func TestJournalUnsupportedBuildFailsClosed(t *testing.T) {
	ctx := context.Background()
	j := &Journal{}
	if _, e := j.UploadProgress(ctx); !errors.Is(e, ErrUpload) {
		t.Fatal(e)
	}
	if _, e := j.ConfirmAcknowledgedUpload(ctx, "fixture", 1); !errors.Is(e, ErrUpload) {
		t.Fatal(e)
	}
	if _, e := j.DownloadProgress(ctx); !errors.Is(e, ErrResume) {
		t.Fatal(e)
	}
	if _, e := j.RunResumableDownload(ctx, "fixture", 1); !errors.Is(e, ErrResume) {
		t.Fatal(e)
	}
	if _, e := j.AdvanceBaseline(ctx, "fixture"); !errors.Is(e, ErrBatch) {
		t.Fatal(e)
	}
	if _, e := j.BatchHistory(ctx); !errors.Is(e, ErrBatch) {
		t.Fatal(e)
	}
	if _, e := j.ReadBatch(ctx, 1); !errors.Is(e, ErrBatch) {
		t.Fatal(e)
	}
	if _, e := j.RunDevelopmentUpload(ctx, "fixture", 1); !errors.Is(e, ErrUpload) {
		t.Fatal(e)
	}
	if _, e := j.RunDevelopmentDownload(ctx, "fixture", 1); !errors.Is(e, ErrTransfer) {
		t.Fatal(e)
	}
	if _, e := j.ReadQueue(ctx); !errors.Is(e, ErrQueue) {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, "fixture"); !errors.Is(e, ErrQueue) {
		t.Fatal(e)
	}
	if _, e := j.ReconcileQueue(ctx, "fixture"); !errors.Is(e, ErrQueue) {
		t.Fatal(e)
	}
	if _, e := InitJournal(ctx, t.TempDir(), SyncProfile{}); !errors.Is(e, ErrJournal) {
		t.Fatal(e)
	}
	if j, e := OpenJournal(ctx, t.TempDir()); j != nil || !errors.Is(e, ErrJournal) {
		t.Fatal(e)
	}
}
