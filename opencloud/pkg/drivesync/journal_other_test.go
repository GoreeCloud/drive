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
	if _, e := InitJournal(ctx, t.TempDir(), SyncProfile{}); !errors.Is(e, ErrJournal) {
		t.Fatal(e)
	}
	if j, e := OpenJournal(ctx, t.TempDir()); j != nil || !errors.Is(e, ErrJournal) {
		t.Fatal(e)
	}
}
