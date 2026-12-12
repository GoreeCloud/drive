// SPDX-License-Identifier: Apache-2.0
package upload

import (
	"context"
	"io"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/rs/zerolog"
)

func TestUploadDeadlineBoundary(t *testing.T) {
	now := time.Unix(2000000000, 0)
	for _, tc := range []struct {
		meta    map[string]string
		expired bool
	}{
		{nil, false},
		{map[string]string{"expires": "2000000001"}, false},
		{map[string]string{"expires": "2000000000"}, true},
		{map[string]string{"expires": "1999999999"}, true},
		{map[string]string{"expires": ""}, true},
		{map[string]string{"expires": "null"}, true},
		{map[string]string{"expires": "0"}, true},
		{map[string]string{"expires": "+2000000001"}, true},
		{map[string]string{"expires": "2000000001.1"}, true},
		{map[string]string{"expires": "9223372036854775808"}, true},
	} {
		if sessionExpired(tc.meta, now) != tc.expired {
			t.Fatalf("deadline admission mismatch: %v", tc.meta)
		}
	}
	c := &coordinator{}
	if _, err := c.InitiateUpload(context.Background(), nil, 1, map[string]string{"expires": "1"}); err == nil {
		t.Fatal("expired initiation reached storage")
	}
}

func TestUploadPersistedExpiryAndMutationGuards(t *testing.T) {
	ctx := context.Background()
	logger := zerolog.Nop()
	store := NewFileStore(t.TempDir(), TokenOptions{}, &logger)
	c := &coordinator{store: store}
	s := store.New(ctx)
	s.SetSize(6)
	s.SetMetadata("if-none-match", "*")
	s.SetMetadata("expires", strconv.FormatInt(time.Now().Add(time.Minute).Unix(), 10))
	if err := s.TouchBin(); err != nil {
		t.Fatal(err)
	}
	if err := s.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	if n, err := s.WriteChunk(ctx, 0, strings.NewReader("abc")); err != nil || n != 3 {
		t.Fatal("valid chunk rejected")
	}
	s.SetMetadata("expires", "1")
	if err := s.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	loaded, err := store.Get(ctx, s.ID())
	if err != nil {
		t.Fatal(err)
	}
	if !sessionExpired(loaded.Metadata(), time.Now()) {
		t.Fatal("persisted expiry lost")
	}
	if _, err := c.GetUpload(ctx, s.ID()); err == nil || err.Error() != errExpired.Error() {
		t.Fatalf("expired TUS access: %v", err)
	}
	if n, err := loaded.WriteChunk(ctx, 3, strings.NewReader("def")); err == nil || n != 0 {
		t.Fatal("expired bytes accepted")
	}
	if _, err := c.Upload(ctx, Request{Ref: &provider.Reference{Path: s.ID()}, Body: io.NopCloser(strings.NewReader("abcdef")), Length: 6}, nil); err == nil {
		t.Fatal("expired simple PUT accepted")
	}
	if _, err := c.finishUpload(ctx, loaded); err == nil {
		t.Fatal("expired finish reached storage")
	} else if _, ok := err.(errtypes.PermissionDenied); !ok {
		t.Fatalf("wrong finish error: %T", err)
	}
	if bytes, err := os.ReadFile(s.BinPath()); err != nil || string(bytes) != "abc" {
		t.Fatal("expired bytes changed")
	}
	loaded.SetMetadata("expires", "invalid")
	if err := loaded.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := c.GetUpload(ctx, s.ID()); err == nil {
		t.Fatal("malformed persisted expiry admitted")
	}
	loaded.SetStatus(SessionStatusProcessing, "fixture")
	if err := loaded.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	up, err := c.GetUpload(ctx, s.ID())
	if err != nil {
		t.Fatal("processing read unavailable")
	}
	r, err := up.GetReader(ctx)
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(r)
	r.Close()
	if err != nil || string(b) != "abc" {
		t.Fatal("processing read changed")
	}
	if _, err := up.WriteChunk(ctx, 3, strings.NewReader("def")); err == nil {
		t.Fatal("processing mutation accepted")
	}
	if err := up.FinishUpload(ctx); err == nil {
		t.Fatal("processing finish repeated")
	}
	if err := c.AsTerminatableUpload(up).Terminate(ctx); err == nil {
		t.Fatal("processing cancellation accepted")
	}
	// A non-expired fully staged session is also not cancellable. No driver is
	// available: any accidental rollback or publication would panic.
	loaded.SetStatus(SessionStatusUploading, "")
	loaded.SetMetadata("expires", strconv.FormatInt(time.Now().Add(time.Minute).Unix(), 10))
	if err := loaded.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	if n, err := loaded.WriteChunk(ctx, 3, strings.NewReader("def")); err != nil || n != 3 {
		t.Fatal("full fixture staging failed")
	}
	up, err = c.GetUpload(ctx, s.ID())
	if err != nil {
		t.Fatal(err)
	}
	if err := c.AsTerminatableUpload(up).Terminate(ctx); err == nil || err.Error() != errNotUploading.Error() {
		t.Fatalf("full cancellation status: %v", err)
	}
	if b, err := os.ReadFile(s.BinPath()); err != nil || string(b) != "abcdef" {
		t.Fatal("full stage changed")
	}
}

func TestExclusiveCancellationReloadsStaleState(t *testing.T) {
	ctx := context.Background()
	logger := zerolog.Nop()
	store := NewFileStore(t.TempDir(), TokenOptions{}, &logger)
	c := &coordinator{store: store}
	s := store.New(ctx)
	s.SetSize(6)
	s.SetMetadata("if-none-match", "*")
	if err := s.TouchBin(); err != nil {
		t.Fatal(err)
	}
	if err := s.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	up, err := c.GetUpload(ctx, s.ID())
	if err != nil {
		t.Fatal(err)
	}
	// A stale adapter observes the old zero offset; cancellation must reload.
	if _, err := s.WriteChunk(ctx, 0, strings.NewReader("abcdef")); err != nil {
		t.Fatal(err)
	}
	if err := c.AsTerminatableUpload(up).Terminate(ctx); err == nil || err.Error() != errNotUploading.Error() {
		t.Fatalf("stale cancellation was not refused: %v", err)
	}
	if b, err := os.ReadFile(s.BinPath()); err != nil || string(b) != "abcdef" {
		t.Fatal("staged file changed")
	}
}
